-- Hub write tools over MCP (ADR-0015 item 11, as amended for hub_move_files / hub_delete_person):
-- ids and counts a call adds to its audit row, so a move can be traced and undone. For a move:
-- the file ids, the count, the target person and each file's previous person_id / person_source.
-- Never values, names, images or tokens. Kept 90 days with the row.
ALTER TABLE operator_mcp_audit ADD COLUMN IF NOT EXISTS details JSONB;