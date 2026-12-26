-- Review grants for the Hub operator tools (ADR-0015 item 7, session-level, owner decision
-- 2026-12-26). One row per request from an MCP session; an operator of the workspace approves
-- or denies it in Settings -> AI apps. Approved rows expire after at most 8 hours.

CREATE TABLE IF NOT EXISTS operator_mcp_review_grants (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  requested_by    UUID NOT NULL,
  mcp_client_id   TEXT NOT NULL,
  mcp_client_name TEXT NOT NULL,
  mcp_session_id  TEXT NOT NULL,
  purpose         TEXT NOT NULL DEFAULT 'document_review',
  categories      TEXT[] NOT NULL,
  hours           SMALLINT NOT NULL CHECK (hours BETWEEN 1 AND 8),
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'revoked', 'expired')),
  requested_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by      UUID,
  decided_at      TIMESTAMPTZ,
  expires_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_operator_mcp_grants_session ON operator_mcp_review_grants (workspace_id, mcp_session_id, status);
CREATE INDEX IF NOT EXISTS idx_operator_mcp_grants_ws_time ON operator_mcp_review_grants (workspace_id, requested_at DESC);
