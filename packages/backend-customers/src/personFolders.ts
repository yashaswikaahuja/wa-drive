/**
 * Per-person folders (File Manager): move files between people of one phone, rename a person,
 * merge two people. Files stay in Google Drive; only drive_files / profiles / extraction_cache
 * rows change. Every change for a phone holds the same advisory lock as
 * upsertProfileFromExtraction, so it cannot race the automatic filing.
 *
 * A person's extracted fields are found by extraction_cache.person_key, the normalised
 * display_label. Rename and merge re-key those rows so the profile keeps its fields.
 * Logs carry ids and masked phones only, never names.
 */
import type { Router } from 'express';
import { pool, authMiddleware, maskPhone } from '@cybercontrol/backend-core';
import { householdChanged, refreshPins } from '@cybercontrol/backend-documents';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_MOVE_FILES = 500;

/** Same normalisation as person_key (upsertProfileFromExtraction, GET /persons/:id). */
export function personKeyOf(name: string): string {
  return String(name || '').toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '').trim();
}

/** A person name typed by the operator: 2..120 characters with at least one letter. */
export function cleanPersonName(raw: unknown): string | null {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 120) return null;
  return personKeyOf(name) ? name : null;
}

/** Body of a move: unique file ids (strings, max 500) and a person id or null (Unsorted). */
export function parseMoveBody(body: any): { fileIds: string[]; personId: string | null } | { error: string } {
  const ids = Array.isArray(body?.fileIds) ? body.fileIds : [];
  const fileIds = [...new Set(ids.filter((x: unknown) => typeof x === 'string' && x.length > 0 && x.length <= 200))] as string[];
  if (!fileIds.length) return { error: 'fileIds required' };
  if (fileIds.length > MAX_MOVE_FILES) return { error: `At most ${MAX_MOVE_FILES} files at once` };
  const personId = body?.personId ?? null;
  if (personId !== null && (typeof personId !== 'string' || !UUID.test(personId))) return { error: 'personId must be a person id or null' };
  return { fileIds, personId };
}

/** Run fn in a transaction holding the per-phone filing lock. */
async function withPhoneLock<T>(workspaceId: string, phone: string, fn: (q: (text: string, params?: any[]) => Promise<any>) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`profile:${workspaceId}:${phone}`]);
    const out = await fn((text, params) => client.query(text, params));
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function activePerson(workspaceId: string, id: string) {
  if (!UUID.test(id)) return null;
  const { rows } = await pool.query(
    `SELECT id, primary_contact_phone AS phone, name, display_label, data FROM profiles
     WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
    [id, workspaceId],
  );
  return rows[0] || null;
}

/** Where a file was filed before a move, so the move can be traced and undone. */
export interface PreviousFiling { fileId: string; personId: string | null; personSource: string | null }

export type MoveOutcome =
  | { ok: true; moved: number; previous: PreviousFiling[] }
  | { ok: false; code: 'file_not_found' | 'mixed_phones' | 'no_phone' | 'wrong_person' | 'person_gone' };

/**
 * Move files of ONE phone to a person of that phone, or to Unsorted (null), as an operator
 * decision (person_source 'operator', which automatic filing never changes). Used by
 * PATCH /files/person and the Hub tool hub_move_files (backend-operator-mcp). Afterwards the
 * phone's time pins are re-run, since hand-moved files are anchors.
 */
export async function moveFilesToPerson(ws: string, fileIds: string[], personId: string | null): Promise<MoveOutcome> {
  const { rows: files } = await pool.query(
    'SELECT id, customer_id FROM drive_files WHERE workspace_id = $1 AND id = ANY($2::text[])',
    [ws, fileIds],
  );
  if (files.length !== fileIds.length) return { ok: false, code: 'file_not_found' };
  const phones = new Set(files.map((f: any) => String(f.customer_id || '')));
  if (phones.size !== 1) return { ok: false, code: 'mixed_phones' };
  const phone = [...phones][0];
  if (!phone) return { ok: false, code: 'no_phone' };
  if (personId) {
    const person = await activePerson(ws, personId);
    if (!person || String(person.phone) !== phone) return { ok: false, code: 'wrong_person' };
  }
  let previous: PreviousFiling[] = [];
  const moved = await withPhoneLock(ws, phone, async (q) => {
    // Each file's filing as it is now, under the lock: what the move replaces.
    previous = (await q(
      'SELECT id, person_id, person_source FROM drive_files WHERE workspace_id = $1 AND id = ANY($2::text[]) ORDER BY id FOR UPDATE',
      [ws, fileIds],
    )).rows.map((r: any) => ({ fileId: String(r.id), personId: r.person_id ?? null, personSource: r.person_source ?? null }));
    // The target must still be an active person of this phone (a merge may have run since).
    const r = await q(
      `UPDATE drive_files SET person_id = $1, person_source = 'operator', person_checked_at = COALESCE(person_checked_at, now())
       WHERE workspace_id = $2 AND id = ANY($3::text[])
         AND ($1::uuid IS NULL OR EXISTS (
           SELECT 1 FROM profiles p WHERE p.id = $1 AND p.workspace_id = $2 AND p.deleted_at IS NULL
             AND p.primary_contact_phone = $4))`,
      [personId, ws, fileIds, phone],
    );
    return r.rowCount as number;
  });
  if (personId && moved === 0) return { ok: false, code: 'person_gone' };
  void refreshPins(ws, phone).catch((e: any) => console.warn(`[PersonFolders] pins ${maskPhone(phone)}: ${e.message}`));
  return { ok: true, moved, previous };
}

/** PATCH /files/person's answer for each refusal (unchanged by the refactor into moveFilesToPerson). */
export const MOVE_HTTP: Record<Exclude<MoveOutcome, { ok: true }>['code'], [number, string]> = {
  file_not_found: [404, 'File not found'],
  mixed_phones: [400, 'Files must belong to one customer phone'],
  no_phone: [400, 'These files have no customer phone'],
  wrong_person: [400, 'That person is not on this customer phone'],
  person_gone: [409, 'That person was merged or removed. Reload and try again.'],
};

export type DeleteOutcome = { ok: true } | { ok: false; code: 'person_not_found' | 'person_has_files'; files?: number };

/**
 * Soft-delete a person who has no files (the Hub tool hub_delete_person). The file count is
 * read under the per-phone filing lock, the same lock moves and automatic filing hold, so no
 * file can be filed to the person between the check and the delete. A person with files is
 * refused: move them first. Same soft delete as DELETE /persons/:id.
 */
export async function deleteEmptyPerson(ws: string, personId: string): Promise<DeleteOutcome> {
  const person = await activePerson(ws, personId);
  if (!person) return { ok: false, code: 'person_not_found' };
  const phone = String(person.phone || '');
  const out = await withPhoneLock(ws, phone, async (q): Promise<DeleteOutcome> => {
    const n = Number((await q(
      'SELECT count(*)::int AS n FROM drive_files WHERE workspace_id = $1 AND person_id = $2', [ws, personId],
    )).rows[0]?.n || 0);
    if (n > 0) return { ok: false, code: 'person_has_files', files: n };
    const gone = await q(
      'UPDATE profiles SET deleted_at = now() WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL', [personId, ws],
    );
    return gone.rowCount ? { ok: true } : { ok: false, code: 'person_not_found' };
  });
  if (out.ok) void householdChanged(ws, phone, [personId]);
  return out;
}

export function registerPersonFolderRoutes(router: Router): void {
  // PATCH /api/customers/files/person  { fileIds: string[], personId: uuid | null }
  // Moves files of ONE phone to a person of that phone, or to Unsorted (null). Recorded as an
  // operator decision (person_source 'operator'), which automatic filing never changes.
  router.patch('/files/person', authMiddleware, async (req: any, res) => {
    const ws = req.user.workspaceId;
    const parsed = parseMoveBody(req.body);
    if ('error' in parsed) return res.status(400).json({ error: parsed.error });
    try {
      const out = await moveFilesToPerson(ws, parsed.fileIds, parsed.personId);
      if (!out.ok) {
        const [status, error] = MOVE_HTTP[out.code];
        return res.status(status).json({ error });
      }
      res.json({ ok: true, moved: out.moved });
    } catch (e: any) {
      console.error('[PersonFolders] move failed:', e.message);
      res.status(500).json({ error: 'Move failed' });
    }
  });

  // POST /api/customers/persons/:id/rename  { name }
  // Renames the folder (display_label) and re-keys the person's extracted fields.
  router.post('/persons/:id/rename', authMiddleware, async (req: any, res) => {
    const ws = req.user.workspaceId;
    const name = cleanPersonName(req.body?.name);
    if (!name) return res.status(400).json({ error: 'Name must be 2 to 120 characters' });
    try {
      const person = await activePerson(ws, req.params.id);
      if (!person) return res.status(404).json({ error: 'Person not found' });
      const phone = String(person.phone || '');
      const newKey = personKeyOf(name);
      const result = await withPhoneLock(ws, phone, async (q) => {
        // Re-read under the lock: a merge or another rename may have run since.
        const { rows: people } = await q(
          `SELECT id, name, display_label FROM profiles
           WHERE workspace_id = $1 AND primary_contact_phone = $2 AND deleted_at IS NULL`,
          [ws, phone],
        );
        const me = people.find((p: any) => p.id === person.id);
        if (!me) return { gone: true, conflict: null };
        const oldKey = personKeyOf(me.display_label || me.name);
        if (newKey !== oldKey) {
          const other = people.find((p: any) => p.id !== person.id && personKeyOf(p.display_label || p.name) === newKey);
          if (other) return { gone: false, conflict: other.id as string };
          await q(
            'UPDATE extraction_cache SET person_key = $1 WHERE workspace_id = $2 AND phone = $3 AND person_key = $4',
            [newKey, ws, phone, oldKey],
          );
        }
        await q(
          'UPDATE profiles SET display_label = $1, updated_by = $2, updated_at = now() WHERE id = $3 AND workspace_id = $4',
          [name, req.user.userId, person.id, ws],
        );
        return { gone: false, conflict: null };
      });
      if (result.gone) return res.status(404).json({ error: 'Person not found' });
      if (result.conflict) {
        return res.status(409).json({ error: 'Another person on this phone already has that name. Merge them instead.', personId: result.conflict });
      }
      res.json({ ok: true, id: person.id, name });
    } catch (e: any) {
      console.error('[PersonFolders] rename failed:', e.message);
      res.status(500).json({ error: 'Rename failed' });
    }
  });

  // POST /api/customers/persons/:id/merge  { intoId }
  // Moves every file and extraction of :id into intoId (same phone), keeps intoId's saved
  // values and adds the ones only :id had, then deletes :id (soft).
  router.post('/persons/:id/merge', authMiddleware, async (req: any, res) => {
    const ws = req.user.workspaceId;
    const intoId = String(req.body?.intoId || '');
    if (intoId === req.params.id) return res.status(400).json({ error: 'Pick a different person' });
    try {
      const [from, into] = await Promise.all([activePerson(ws, req.params.id), activePerson(ws, intoId)]);
      if (!from || !into) return res.status(404).json({ error: 'Person not found' });
      const phone = String(from.phone || '');
      if (String(into.phone || '') !== phone) return res.status(400).json({ error: 'Both people must be on the same customer phone' });
      const moved = await withPhoneLock(ws, phone, async (q) => {
        // Re-read under the lock: a rename or merge may have run since (keys and saved values).
        const { rows: still } = await q(
          `SELECT id, name, display_label, data FROM profiles
           WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND deleted_at IS NULL`,
          [[from.id, into.id], ws],
        );
        const cur = new Map(still.map((p: any) => [p.id, p]));
        const f = cur.get(from.id) as any;
        const t = cur.get(into.id) as any;
        if (!f || !t) return null;
        const fromKey = personKeyOf(f.display_label || f.name);
        const intoKey = personKeyOf(t.display_label || t.name);
        // Moved files are an operator decision now, so the pin refresh below keeps them here.
        // Name links stay 'name' (re-pinning never touches those either).
        const r = await q(
          `UPDATE drive_files SET person_id = $1,
                  person_source = CASE WHEN person_source = 'name' THEN 'name' ELSE 'operator' END
           WHERE workspace_id = $2 AND person_id = $3`,
          [into.id, ws, from.id],
        );
        if (fromKey !== intoKey) {
          await q(
            'UPDATE extraction_cache SET person_key = $1 WHERE workspace_id = $2 AND phone = $3 AND person_key = $4',
            [intoKey, ws, phone, fromKey],
          );
        }
        // Saved (operator) values: the kept person wins; values only the merged one had are added.
        await q(
          `UPDATE profiles SET data = COALESCE($1::jsonb, '{}'::jsonb) || COALESCE(data, '{}'::jsonb),
                  updated_by = $2, updated_at = now()
           WHERE id = $3 AND workspace_id = $4`,
          [JSON.stringify(f.data || {}), req.user.userId, into.id, ws],
        );
        await q('UPDATE profiles SET deleted_at = now(), merged_into = $3 WHERE id = $1 AND workspace_id = $2', [from.id, ws, into.id]);
        return r.rowCount as number;
      });
      if (moved === null) return res.status(404).json({ error: 'Person not found' });
      res.json({ ok: true, id: into.id, movedFiles: moved });
      console.log(`[PersonFolders] merged a person into ${into.id} (${maskPhone(phone)}), ${moved} file(s)`);
      void refreshPins(ws, phone).catch((e: any) => console.warn(`[PersonFolders] pins ${maskPhone(phone)}: ${e.message}`));
    } catch (e: any) {
      console.error('[PersonFolders] merge failed:', e.message);
      res.status(500).json({ error: 'Merge failed' });
    }
  });
}

/**
 * Upload into a person's folder: link the new file to that person when it is on the same phone.
 * Silently does nothing otherwise (the upload itself already succeeded).
 */
export async function linkUploadToPerson(workspaceId: string, phone: string, fileId: string, personId: unknown): Promise<void> {
  if (typeof personId !== 'string' || !UUID.test(personId)) return;
  try {
    await withPhoneLock(workspaceId, phone, (q) => q(
      `UPDATE drive_files SET person_id = $1, person_source = 'operator'
       WHERE id = $2 AND workspace_id = $3 AND EXISTS (
         SELECT 1 FROM profiles p WHERE p.id = $1 AND p.workspace_id = $3 AND p.deleted_at IS NULL
           AND p.primary_contact_phone = drive_files.customer_id)`,
      [personId, fileId, workspaceId],
    ));
  } catch (e: any) {
    console.warn(`[PersonFolders] upload link ${maskPhone(phone)}: ${e.message}`);
  }
}
