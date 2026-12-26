import { pool } from '@cybercontrol/backend-core';

/**
 * The two writes of setOperatorTag ($1 file id, $2 workspace; then $1 tag, $2 file id, $3
 * workspace). Exported so the DB tests can hold the same statements open in a transaction.
 */
export const OPERATOR_MARK_SQL = `UPDATE extraction_cache SET suggested = CASE
    WHEN jsonb_typeof(suggested->'document_type') = 'object'
      THEN jsonb_set(suggested, '{document_type,tagByOperator}', 'true'::jsonb)
    ELSE jsonb_set(suggested, '{document_type}', jsonb_build_object('value', suggested->'document_type', 'tagByOperator', true))
  END
  WHERE file_id = $1 AND workspace_id = $2 AND jsonb_typeof(suggested->'document_type') IN ('object', 'string')`;
export const OPERATOR_TAG_SQL = 'UPDATE drive_files SET tag = $1 WHERE id = $2 AND workspace_id = $3';

/**
 * The operator's manual tag (`PATCH /api/drive/files/:id/tag`). One transaction that locks the
 * file's row first (the re-run's `saveRerunResult` in backend-documents takes the same lock, so
 * the two cannot interleave), then marks the cached extraction `tagByOperator` and sets the tag.
 * Both are saved or neither: an error rolls back and is thrown. The mark keeps a re-run from
 * replacing the tag, even one equal to the tag the AI had written. An old cached result whose
 * `document_type` is a plain string is upgraded to `{ value, tagByOperator: true }` to carry it.
 * Returns false when the file is not in this workspace (nothing changed).
 */
export async function setOperatorTag(fileId: string, workspaceId: string, tag: string): Promise<boolean> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const found = await client.query(
      'SELECT 1 FROM drive_files WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [fileId, workspaceId],
    );
    if (!found.rowCount) { await client.query('ROLLBACK'); return false; }
    await client.query(OPERATOR_MARK_SQL, [fileId, workspaceId]);
    await client.query(OPERATOR_TAG_SQL, [tag, fileId, workspaceId]);
    await client.query('COMMIT');
    return true;
  } catch (e) {
    // A connection whose ROLLBACK failed is dropped, not handed back to the pool.
    broken = await client.query('ROLLBACK').then(() => false, () => true);
    throw e;
  } finally {
    client.release(broken);
  }
}

/** drive_files.tag is VARCHAR(64): Postgres counts characters, so count code points, not UTF-16 units. */
export const TAG_MAX_LENGTH = 64;
export const tagLength = (tag: string) => [...tag].length;
