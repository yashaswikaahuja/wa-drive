-- Hub operator tools over MCP (ADR-0015, docs/contracts/operator-mcp.md).
-- Owner switches per workspace (no row = defaults) and a metadata-only audit of every tool call.

CREATE TABLE IF NOT EXISTS operator_mcp_settings (
  workspace_id          UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  tools_enabled         BOOLEAN NOT NULL DEFAULT true,
  writes_enabled        BOOLEAN NOT NULL DEFAULT true,
  review_grants_enabled BOOLEAN NOT NULL DEFAULT false,
  updated_by            UUID,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- No arguments beyond the target id, no values, no images, no tokens. Kept 90 days.
CREATE TABLE IF NOT EXISTS operator_mcp_audit (
  id             BIGSERIAL PRIMARY KEY,
  workspace_id   UUID NOT NULL,
  user_id        UUID NOT NULL,
  mcp_client_id  TEXT NOT NULL,
  mcp_session_id TEXT NOT NULL,
  tool           TEXT NOT NULL,
  target_id      TEXT,
  outcome        TEXT NOT NULL,
  duration_ms    INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_operator_mcp_audit_ws_time ON operator_mcp_audit (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_operator_mcp_audit_time ON operator_mcp_audit (created_at);
