/**
 * A reading (extraction_cache row) is found by its phone and person key (deriveProfile, conflicts,
 * the extension's fill planner). The filing (drive_files.person_id) is the operator's truth, but
 * the keys did not follow it: a moved file, a renamed person, a document read after the operator
 * filed it elsewhere, or an old reading without a key stayed under the wrong person or none
 * (about half of one cafe's filed files, Dec 2026).
 *
 * syncReadingKeys writes the filed person's phone and key onto the readings of firmly filed files
 * (person_source 'operator' or 'name'). Files only pinned by time ('nearby', 'only_person') keep
 * their keys: a pin is a guess that is undone when a phone gets a second person.
 * Migration 034 applied the same rule to existing rows once (old values kept in a backup table).
 */
type Query = (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>;

/** Firm filings (an operator move or a name match). Time pins are guesses; deriveProfile uses the same list. */
export const FIRM_FILING_SOURCES_SQL = "('operator', 'name')";

/** The Hub's person key (personKeyOf / extraction norm) in SQL: lower case, a-z and Devanagari only. */
export const PERSON_KEY_SQL = (alias: string) =>
  `regexp_replace(lower(coalesce(${alias}.display_label, ${alias}.name, '')), '[^a-z\\u0900-\\u097F]', '', 'g')`;

/** The update; $1 workspace, $2 file ids, $3 person ids (either may be empty). */
export const SYNC_READING_KEYS_SQL = `UPDATE extraction_cache c
   SET phone = p.primary_contact_phone, person_key = ${PERSON_KEY_SQL('p')}
  FROM drive_files f JOIN profiles p ON p.id = f.person_id AND p.workspace_id = f.workspace_id
 WHERE c.file_id = f.id AND c.workspace_id = f.workspace_id AND f.workspace_id = $1
   AND f.person_source IN ${FIRM_FILING_SOURCES_SQL} AND p.deleted_at IS NULL
   AND (f.id = ANY($2::text[]) OR f.person_id = ANY($3::uuid[]))
   AND (c.phone IS DISTINCT FROM p.primary_contact_phone OR c.person_key IS DISTINCT FROM ${PERSON_KEY_SQL('p')})
RETURNING c.file_id`;

/**
 * Put the filed person's phone and key on the readings of these files and/or of every file filed
 * under these people. Pass the caller's transaction (q) when it holds the phone lock. Returns how
 * many readings changed.
 */
export async function syncReadingKeys(
  q: Query, workspaceId: string, scope: { fileIds?: string[]; personIds?: string[] },
): Promise<number> {
  const fileIds = (scope.fileIds || []).filter(Boolean).map(String);
  const personIds = (scope.personIds || []).filter(Boolean).map(String);
  if (!workspaceId || (!fileIds.length && !personIds.length)) return 0;
  const r = await q(SYNC_READING_KEYS_SQL, [workspaceId, fileIds, personIds]);
  return r.rows.length;
}
