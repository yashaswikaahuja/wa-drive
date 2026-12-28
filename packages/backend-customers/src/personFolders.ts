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
import { householdChanged, refreshPins, syncReadingKeys } from '@cybercontrol/backend-documents';
import { learnFromProfile } from '@cybercontrol/backend-address';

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
    // The moved files' readings now belong to the target person (keys follow the filing).
    if (personId) await syncReadingKeys(q, ws, { fileIds });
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

export type RenameOutcome =
  | { ok: true; id: string; name: string }
  | { ok: false; code: 'invalid_name' | 'person_not_found' }
  | { ok: false; code: 'name_taken'; personId: string };

/**
 * Rename a person (display_label) and re-key their extracted fields, under the phone lock. Used by
 * POST /persons/:id/rename and the Hub tool hub_rename_person. Another person on the phone with
 * the same name key is refused (name_taken): merge them instead.
 */
export async function renamePerson(ws: string, personId: string, rawName: unknown, userId: string): Promise<RenameOutcome> {
  const name = cleanPersonName(rawName);
  if (!name) return { ok: false, code: 'invalid_name' };
  const person = await activePerson(ws, personId);
  if (!person) return { ok: false, code: 'person_not_found' };
  const phone = String(person.phone || '');
  const newKey = personKeyOf(name);
  return withPhoneLock(ws, phone, async (q): Promise<RenameOutcome> => {
    // Re-read under the lock: a merge or another rename may have run since.
    const { rows: people } = await q(
      `SELECT id, name, display_label FROM profiles
       WHERE workspace_id = $1 AND primary_contact_phone = $2 AND deleted_at IS NULL`,
      [ws, phone],
    );
    const me = people.find((p: any) => p.id === person.id);
    if (!me) return { ok: false, code: 'person_not_found' };
    const oldKey = personKeyOf(me.display_label || me.name);
    if (newKey !== oldKey) {
      const other = people.find((p: any) => p.id !== person.id && personKeyOf(p.display_label || p.name) === newKey);
      if (other) return { ok: false, code: 'name_taken', personId: other.id as string };
      await q(
        'UPDATE extraction_cache SET person_key = $1 WHERE workspace_id = $2 AND phone = $3 AND person_key = $4',
        [newKey, ws, phone, oldKey],
      );
    }
    await q(
      'UPDATE profiles SET display_label = $1, updated_by = $2, updated_at = now() WHERE id = $3 AND workspace_id = $4',
      [name, userId, person.id, ws],
    );
    // Readings of files filed under them that the old-key re-key above missed.
    await syncReadingKeys(q, ws, { personIds: [person.id as string] });
    return { ok: true, id: person.id as string, name };
  });
}

/** POST /persons/:id/rename's answers (unchanged by the refactor into renamePerson). */
export const RENAME_HTTP: Record<Exclude<RenameOutcome, { ok: true }>['code'], [number, string]> = {
  invalid_name: [400, 'Name must be 2 to 120 characters'],
  person_not_found: [404, 'Person not found'],
  name_taken: [409, 'Another person on this phone already has that name. Merge them instead.'],
};

/** What a merge changed, so it can be traced and undone: ids, filing sources and field names only. */
export interface MergeRecord {
  /** Each moved file and its person_source before the merge (all were filed under the merged person). */
  previous: Array<{ fileId: string; personSource: string | null }>;
  /** Whether the merged person's readings were re-keyed to the kept person (their names differed). */
  rekeyed: boolean;
  /** Saved values only the merged person had, added to the kept person (field names). */
  addedFields: string[];
}

export type MergeOutcome =
  | ({ ok: true; id: string; movedFiles: number } & MergeRecord)
  | { ok: false; code: 'same_person' | 'person_not_found' | 'different_phones' };

/**
 * Merge person fromId into intoId (same phone): every file and extraction moves, intoId's saved
 * values win and values only fromId had are added, then fromId is soft-deleted (merged_into).
 * Used by POST /persons/:id/merge and the Hub tool hub_merge_people.
 */
export async function mergePeople(ws: string, fromId: string, intoId: string, userId: string): Promise<MergeOutcome> {
  if (intoId === fromId) return { ok: false, code: 'same_person' };
  const [from, into] = await Promise.all([activePerson(ws, fromId), activePerson(ws, intoId)]);
  if (!from || !into) return { ok: false, code: 'person_not_found' };
  const phone = String(from.phone || '');
  if (String(into.phone || '') !== phone) return { ok: false, code: 'different_phones' };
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
      `WITH old AS (SELECT id, person_source FROM drive_files WHERE workspace_id = $2 AND person_id = $3 FOR UPDATE)
       UPDATE drive_files d SET person_id = $1,
              person_source = CASE WHEN d.person_source = 'name' THEN 'name' ELSE 'operator' END
         FROM old WHERE d.id = old.id AND d.workspace_id = $2
       RETURNING d.id, old.person_source`,
      [into.id, ws, from.id],
    );
    const fromData = f.data || {};
    const intoData = t.data || {};
    const addedFields = Object.keys(fromData).filter((k) => intoData[k] == null && fromData[k] != null);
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
      [JSON.stringify(f.data || {}), userId, into.id, ws],
    );
    await q('UPDATE profiles SET deleted_at = now(), merged_into = $3 WHERE id = $1 AND workspace_id = $2', [from.id, ws, into.id]);
    await syncReadingKeys(q, ws, { personIds: [into.id as string] });
    const record: MergeRecord = {
      previous: r.rows.map((x: any) => ({ fileId: String(x.id), personSource: x.person_source ?? null })),
      rekeyed: fromKey !== intoKey,
      addedFields,
    };
    return record;
  });
  if (moved === null) return { ok: false, code: 'person_not_found' };
  console.log(`[PersonFolders] merged a person into ${into.id} (${maskPhone(phone)}), ${moved.previous.length} file(s)`);
  void refreshPins(ws, phone).catch((e: any) => console.warn(`[PersonFolders] pins ${maskPhone(phone)}: ${e.message}`));
  return { ok: true, id: into.id as string, movedFiles: moved.previous.length, ...moved };
}

/** POST /persons/:id/merge's answers (unchanged by the refactor into mergePeople). */
export const MERGE_HTTP: Record<Exclude<MergeOutcome, { ok: true }>['code'], [number, string]> = {
  same_person: [400, 'Pick a different person'],
  person_not_found: [404, 'Person not found'],
  different_phones: [400, 'Both people must be on the same customer phone'],
};

/** Relationships the Hub offers (CustomerDetail); anything else is refused by the tools. */
export const RELATIONSHIPS = ['self', 'father', 'mother', 'spouse', 'husband', 'wife', 'son', 'daughter', 'brother', 'sister', 'grandfather', 'grandmother', 'other'] as const;

/** A customer phone as the Hub stores it: digits only, 10-13 of them (91 prefix allowed). */
export function cleanPhone(raw: unknown): string | null {
  const d = String(raw ?? '').replace(/\D/g, '');
  return d.length >= 10 && d.length <= 13 ? d : null;
}

/** A phone's spellings as the Hub may store it: the digits, and with or without India's 91. */
export function phoneForms(raw: unknown): string[] {
  const d = cleanPhone(raw);
  if (!d) return [];
  if (d.length === 10) return [d, '91' + d];
  if (d.length === 12 && d.startsWith('91')) return [d, d.slice(2)];
  return [d];
}

/**
 * The phone as this workspace already stores it (a WhatsApp file's customer_id first, then a
 * person's phone), in whichever spelling matches. Null when no file or person has it: the phone
 * is not one of the cafe's customers.
 */
export async function storedCustomerPhone(ws: string, raw: unknown): Promise<string | null> {
  const forms = phoneForms(raw);
  if (!forms.length) return null;
  const { rows } = await pool.query(
    `SELECT p FROM (
       SELECT customer_id AS p, 0 AS rank FROM drive_files WHERE workspace_id = $1 AND customer_id = ANY($2::text[])
       UNION ALL
       SELECT primary_contact_phone, 1 FROM profiles WHERE workspace_id = $1 AND deleted_at IS NULL AND primary_contact_phone = ANY($2::text[])
     ) x ORDER BY rank LIMIT 1`,
    [ws, forms],
  );
  return rows[0]?.p ?? null;
}

export type CreateOutcome =
  | { ok: true; id: string }
  | { ok: false; code: 'invalid_phone' | 'invalid_name' | 'invalid_relationship' | 'not_a_customer' }
  | { ok: false; code: 'name_taken'; personId: string };

/**
 * Create a person on a phone, as "Add person" in the Hub (POST /persons), for the Hub tool
 * hub_create_person. Checked under the phone lock: a person with the same name key on the phone
 * is refused (name_taken, with their id), so an AI never makes a duplicate.
 * The phone must already be the workspace's (a file or a person has it, in either spelling with
 * or without 91), and the person is stored under that same spelling, so they join the same
 * household and lock. A new number is not_a_customer: an AI can't add a phone (and so can't make
 * a number it may message).
 */
export async function createPerson(ws: string, rawPhone: unknown, rawName: unknown, rawRelationship: unknown, userId: string): Promise<CreateOutcome> {
  if (!cleanPhone(rawPhone)) return { ok: false, code: 'invalid_phone' };
  const name = cleanPersonName(rawName);
  if (!name) return { ok: false, code: 'invalid_name' };
  const relationship = rawRelationship == null ? 'self' : String(rawRelationship);
  if (!(RELATIONSHIPS as readonly string[]).includes(relationship)) return { ok: false, code: 'invalid_relationship' };
  const phone = await storedCustomerPhone(ws, rawPhone);
  if (!phone) return { ok: false, code: 'not_a_customer' };
  const key = personKeyOf(name);
  const out = await withPhoneLock(ws, phone, async (q): Promise<CreateOutcome> => {
    const { rows: people } = await q(
      'SELECT id, name, display_label FROM profiles WHERE workspace_id = $1 AND primary_contact_phone = $2 AND deleted_at IS NULL',
      [ws, phone],
    );
    const same = people.find((p: any) => personKeyOf(p.display_label || p.name) === key);
    if (same) return { ok: false, code: 'name_taken', personId: same.id as string };
    const { rows } = await q(
      `INSERT INTO profiles (workspace_id, primary_contact_phone, name, display_label, relationship, data, created_by)
       VALUES ($1, $2, $3, $3, $4, '{}'::jsonb, $5) RETURNING id`,
      [ws, phone, name, relationship, userId],
    );
    return { ok: true, id: rows[0].id as string };
  });
  if (out.ok) void householdChanged(ws, phone);
  return out;
}

/** Profile field keys an AI may set: snake_case, like the extracted ones (name, father_name, dob). */
export const FIELD_KEY = /^[a-z][a-z0-9_]{1,63}$/;
export const MAX_FIELDS = 40;
export const MAX_FIELD_LENGTH = 500;

export type FieldsOutcome =
  | { ok: true; id: string; saved: string[]; previous: Record<string, boolean> }
  | { ok: false; code: 'invalid_fields' | 'person_not_found' };

/**
 * Save values on a person's profile as the operator does on the person page (PATCH /persons/:id
 * with fields): each value is stored as the operator's (source 'manual', confirmedBy), which wins
 * over values read from documents. Unlike that route it never creates or redirects to another
 * person. A null value removes a saved value. previous says which keys had a saved value before.
 * byAi marks the values as saved through an AI tool (viaAi), still as the operator's, and keeps the
 * value it replaced on the new entry (`replaced`: value, source, time), so the change can be undone
 * from the person's own row (the audit holds no values). Address learning runs as after
 * PATCH /persons/:id.
 */
export async function setPersonFields(ws: string, personId: string, fields: unknown, userId: string, byAi = false): Promise<FieldsOutcome> {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return { ok: false, code: 'invalid_fields' };
  const entries = Object.entries(fields as Record<string, unknown>);
  if (!entries.length || entries.length > MAX_FIELDS) return { ok: false, code: 'invalid_fields' };
  for (const [k, v] of entries) {
    if (!FIELD_KEY.test(k)) return { ok: false, code: 'invalid_fields' };
    if (v !== null && (typeof v !== 'string' || !v.trim() || v.length > MAX_FIELD_LENGTH)) return { ok: false, code: 'invalid_fields' };
  }
  const person = await activePerson(ws, personId);
  if (!person) return { ok: false, code: 'person_not_found' };
  const phone = String(person.phone || '');
  return withPhoneLock(ws, phone, async (q) => {
    const { rows } = await q(
      'SELECT data FROM profiles WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL FOR UPDATE', [personId, ws],
    );
    if (!rows.length) return { ok: false as const, code: 'person_not_found' as const };
    const before: Record<string, any> = rows[0].data || {};
    const data: Record<string, any> = { ...before };
    const previous: Record<string, boolean> = {};
    const now = new Date().toISOString();
    for (const [k, v] of entries) {
      const old = data[k];
      previous[k] = old != null;
      if (v === null) { delete data[k]; continue; }
      const replaced = byAi && old != null
        ? { replaced: { value: old && typeof old === 'object' ? old.value ?? null : old, source: old?.source ?? null, at: now } }
        : {};
      data[k] = { value: (v as string).trim(), source: 'manual', documentId: null, confidence: 1, confirmedBy: userId, confirmedAt: now, ...(byAi ? { viaAi: true } : {}), ...replaced };
    }
    await q(
      'UPDATE profiles SET data = $1::jsonb, updated_by = $2, updated_at = now() WHERE id = $3 AND workspace_id = $4',
      [JSON.stringify(data), userId, personId, ws],
    );
    return { ok: true as const, id: personId, saved: entries.map(([k]) => k), previous, before, after: data };
  }).then((out): FieldsOutcome => {
    if (!out.ok) return out;
    // Address engine layer 3, as PATCH /persons/:id: never blocks the save.
    void learnFromProfile(pool, { workspaceId: ws, profileId: personId, before: out.before, after: out.after })
      .catch((e: any) => console.warn('[PersonFolders] address learning skipped:', e?.code || e?.message));
    return { ok: true, id: out.id, saved: out.saved, previous: out.previous };
  });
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
  // Renames the folder (display_label) and re-keys the person's extracted fields (renamePerson).
  router.post('/persons/:id/rename', authMiddleware, async (req: any, res) => {
    try {
      const out = await renamePerson(req.user.workspaceId, req.params.id, req.body?.name, req.user.userId);
      if (!out.ok) {
        const [status, error] = RENAME_HTTP[out.code];
        return res.status(status).json(out.code === 'name_taken' ? { error, personId: out.personId } : { error });
      }
      res.json({ ok: true, id: out.id, name: out.name });
    } catch (e: any) {
      console.error('[PersonFolders] rename failed:', e.message);
      res.status(500).json({ error: 'Rename failed' });
    }
  });

  // POST /api/customers/persons/:id/merge  { intoId }
  // Moves every file and extraction of :id into intoId (same phone), keeps intoId's saved
  // values and adds the ones only :id had, then deletes :id (soft). mergePeople.
  router.post('/persons/:id/merge', authMiddleware, async (req: any, res) => {
    try {
      const out = await mergePeople(req.user.workspaceId, req.params.id, String(req.body?.intoId || ''), req.user.userId);
      if (!out.ok) {
        const [status, error] = MERGE_HTTP[out.code];
        return res.status(status).json({ error });
      }
      res.json({ ok: true, id: out.id, movedFiles: out.movedFiles });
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
    ).then(() => syncReadingKeys(q, workspaceId, { fileIds: [fileId] })));
  } catch (e: any) {
    console.warn(`[PersonFolders] upload link ${maskPhone(phone)}: ${e.message}`);
  }
}
