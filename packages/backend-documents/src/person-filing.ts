/**
 * Per-person folders: link each received file (drive_files row) to a person (profiles row) of the
 * same phone. Files stay in Google Drive; only drive_files.person_id / person_source change.
 *
 *   name         the document's own extracted name matched (or created) the person
 *   nearby       no name on the file: the only person whose named document arrived within 30 min
 *   only_person  no name on the file: the phone has exactly one person
 *   operator     moved by hand: never changed here
 *
 * A name always wins over nearby/only_person. NULL person_id is "Unsorted" (the UI asks the
 * operator, e.g. a ration card week when several family members' documents arrive together).
 * Logs carry file ids and masked phones only, never names.
 */
import { pool, maskPhone } from '@cybercontrol/backend-core';
import { syncReadingKeys } from './reading-keys.js';

export type PersonSource = 'name' | 'nearby' | 'only_person' | 'operator';

/** A file without a name is pinned to a named document received this close in time. */
export const NEARBY_WINDOW_MS = 30 * 60_000;
/** Backfill: files looked at per minute (database only, no AI calls). */
export const BACKFILL_BATCH = 25;
/** Backfill: a file is tried this many times, then left Unsorted for the operator. */
export const BACKFILL_MAX_ATTEMPTS = 5;

export interface PhoneFile {
  id: string;
  at: number;
  personId: string | null;
  source: PersonSource | null;
}
export interface PinChange {
  id: string;
  personId: string | null;
  source: 'nearby' | 'only_person' | null;
}

/**
 * Pure: which unnamed files of one phone move, given that phone's active person ids.
 * Files linked by name or by the operator are anchors and never change here.
 */
export function planPins(files: PhoneFile[], activePersonIds: string[], windowMs = NEARBY_WINDOW_MS): PinChange[] {
  const active = new Set(activePersonIds);
  const anchors = files.filter(
    (f) => (f.source === 'name' || f.source === 'operator') && f.personId && active.has(f.personId),
  );
  const out: PinChange[] = [];
  for (const f of files) {
    if (f.source === 'name' || f.source === 'operator') continue;
    let want: PinChange;
    if (active.size === 1) {
      want = { id: f.id, personId: activePersonIds[0], source: 'only_person' };
    } else {
      const near = new Set(
        anchors.filter((a) => Math.abs(a.at - f.at) <= windowMs).map((a) => a.personId as string),
      );
      want = near.size === 1
        ? { id: f.id, personId: [...near][0], source: 'nearby' }
        : { id: f.id, personId: null, source: null };
    }
    if (want.personId !== f.personId || want.source !== f.source) out.push(want);
  }
  return out;
}

export interface MergedPerson { id: string; label: string; mergedInto: string | null }

/**
 * Pure: a name that matches a person merged away (File Manager merge) resolves to the active
 * person it was merged into, following chains (A into B into C). Null when nothing matches or
 * the chain does not end at an active person.
 */
export function resolveMergedPerson(
  name: string,
  merged: MergedPerson[],
  activeIds: Set<string>,
  matches: (a: string, b: string) => boolean,
): string | null {
  const byId = new Map(merged.map((m) => [m.id, m]));
  for (const m of merged) {
    if (!m.mergedInto || !matches(m.label, name)) continue;
    let next: string | null = m.mergedInto;
    for (let hop = 0; next && hop < 10; hop++) {
      if (activeIds.has(next)) return next;
      next = byId.get(next)?.mergedInto ?? null;
    }
  }
  return null;
}

/** Pure: the extracted holder name of a document that may name a person, else ''. */
export function personNameOf(suggested: any): string {
  if (!suggested || suggested.needs_type) return '';
  const type = String(suggested.document_type?.value ?? suggested.document_type ?? '');
  if (type === 'photo' || type === 'signature') return '';
  const f = suggested.name;
  const name = String((f && typeof f === 'object' ? f.value : f) || '').trim();
  return name.length >= 2 ? name : '';
}

/** Re-run the nearby / only_person rules for one phone. */
export async function refreshPins(workspaceId: string, phone: string): Promise<number> {
  const [{ rows: people }, { rows: files }] = await Promise.all([
    pool.query(
      'SELECT id FROM profiles WHERE workspace_id = $1 AND primary_contact_phone = $2 AND deleted_at IS NULL',
      [workspaceId, phone],
    ),
    pool.query(
      `SELECT id, uploaded_at, person_id, person_source FROM drive_files
       WHERE workspace_id = $1 AND customer_id = $2`,
      [workspaceId, phone],
    ),
  ]);
  const changes = planPins(
    files.map((r: any) => ({
      id: r.id,
      at: new Date(r.uploaded_at || 0).getTime(),
      personId: r.person_id,
      source: r.person_source,
    })),
    people.map((p: any) => p.id),
  );
  for (const c of changes) {
    // The source check keeps a concurrent operator move or name link.
    await pool.query(
      `UPDATE drive_files SET person_id = $1, person_source = $2
       WHERE id = $3 AND workspace_id = $4 AND (person_source IS NULL OR person_source IN ('nearby', 'only_person'))`,
      [c.personId, c.source, c.id, workspaceId],
    );
  }
  return changes.length;
}

/**
 * A phone's people changed (person added or deleted by the operator): re-run the pins, so files
 * pinned to "the only person" go back to Unsorted when a second person appears. On delete, the
 * deleted people's files are unlinked first. Never throws; the caller has already answered.
 */
export async function householdChanged(workspaceId: string, phone: string, deletedPersonIds: string[] = []): Promise<void> {
  if (!/^\d{7,13}$/.test(String(phone || ''))) return;
  try {
    if (deletedPersonIds.length) {
      // Their own (named or hand-moved) documents stay Unsorted: marked as an operator decision so
      // the pins never hand them to another person. Files only pinned by time can be re-pinned.
      await pool.query(
        `UPDATE drive_files
         SET person_id = NULL,
             person_source = CASE WHEN person_source IN ('name', 'operator') THEN 'operator' ELSE NULL END
         WHERE workspace_id = $1 AND person_id = ANY($2::uuid[])`,
        [workspaceId, deletedPersonIds],
      );
    }
    await refreshPins(workspaceId, phone);
  } catch (e: any) {
    console.warn(`[PersonFiling] household refresh for ${maskPhone(phone)} failed: ${e.message}`);
  }
}

/**
 * Link a file to a person by its document's name (not over an operator move). Only to a person
 * that still exists: a merge that ran after the lookup must not get its source re-used.
 */
async function linkByName(workspaceId: string, fileId: string, personId: string): Promise<void> {
  await pool.query(
    `UPDATE drive_files SET person_id = $1, person_source = 'name'
     WHERE id = $2 AND workspace_id = $3 AND person_source IS DISTINCT FROM 'operator'
       AND EXISTS (SELECT 1 FROM profiles p WHERE p.id = $1 AND p.workspace_id = $3 AND p.deleted_at IS NULL)`,
    [personId, fileId, workspaceId],
  );
  await syncReadingKeys((t, p) => pool.query(t, p), workspaceId, { fileIds: [fileId] });
}

/**
 * File one received document after extraction (or without one). `findOrCreatePerson` is the
 * existing name matching (upsertProfileFromExtraction); it returns the profile id.
 */
export async function fileDocument(opts: {
  workspaceId: string;
  phone: string | null | undefined;
  fileId: string;
  suggested: any;
  findOrCreatePerson: (name: string) => Promise<string | null>;
  skipPins?: boolean;
}): Promise<void> {
  const { workspaceId, fileId } = opts;
  const phone = String(opts.phone || '');
  // An unresolved phone (WhatsApp LID) stays unchecked: once /link-lid sets the real number, the
  // backfill files it. A failed name lookup stays unchecked too, so the next pass retries it.
  if (!/^\d{7,13}$/.test(phone)) return;
  try {
    const name = personNameOf(opts.suggested);
    if (name) {
      const personId = await opts.findOrCreatePerson(name);
      if (!personId) return;
      await linkByName(workspaceId, fileId, personId);
    }
    if (!opts.skipPins) await refreshPins(workspaceId, phone);
    await pool.query(
      'UPDATE drive_files SET person_checked_at = now() WHERE id = $1 AND workspace_id = $2',
      [fileId, workspaceId],
    );
  } catch (e: any) {
    console.warn(`[PersonFiling] ${fileId} (${maskPhone(phone)}) failed: ${e.message}`);
  }
}

/**
 * Slow backfill for files received before per-person folders: BACKFILL_BATCH files per call,
 * from cached extractions only (no AI). Newest first, so recent customers are sorted first.
 */
export async function backfillPersonLinks(
  findOrCreatePerson: (workspaceId: string, phone: string, name: string, fileId: string) => Promise<string | null>,
): Promise<number> {
  let rows: any[] = [];
  try {
    // Each pick counts as a try; rows that keep failing sink behind the rest and stop at the limit.
    ({ rows } = await pool.query(
      `UPDATE drive_files d SET person_filing_attempts = d.person_filing_attempts + 1
       FROM (
         SELECT id FROM drive_files
         WHERE person_checked_at IS NULL AND workspace_id IS NOT NULL
           AND customer_id ~ '^[0-9]{7,13}$' AND person_filing_attempts < $2
         ORDER BY person_filing_attempts, uploaded_at DESC NULLS LAST
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       ) pick
       LEFT JOIN extraction_cache e ON e.file_id = pick.id
       WHERE d.id = pick.id
       RETURNING d.id, d.workspace_id, d.customer_id,
         CASE WHEN e.workspace_id = d.workspace_id THEN e.suggested END AS suggested`,
      [BACKFILL_BATCH, BACKFILL_MAX_ATTEMPTS],
    ));
  } catch (e: any) {
    // Before migration 026 the columns are missing; anything else is worth a log line.
    if (!/person_(checked_at|filing_attempts)/.test(String(e?.message))) {
      console.warn(`[PersonFiling] backfill query failed: ${e.message}`);
    }
    return 0;
  }
  const phones = new Map<string, { workspaceId: string; phone: string }>();
  for (const r of rows) {
    await fileDocument({
      workspaceId: r.workspace_id,
      phone: r.customer_id,
      fileId: r.id,
      suggested: r.suggested,
      findOrCreatePerson: (name) => findOrCreatePerson(r.workspace_id, r.customer_id, name, r.id),
      skipPins: true,
    });
    if (/^\d{7,13}$/.test(String(r.customer_id || ''))) {
      phones.set(`${r.workspace_id}|${r.customer_id}`, { workspaceId: r.workspace_id, phone: r.customer_id });
    }
  }
  for (const p of phones.values()) {
    try { await refreshPins(p.workspaceId, p.phone); } catch (e: any) {
      console.warn(`[PersonFiling] pins for ${maskPhone(p.phone)} failed: ${e.message}`);
    }
  }
  if (rows.length) console.log(`[PersonFiling] backfill: ${rows.length} file(s) checked, ${phones.size} phone(s)`);
  return rows.length;
}
