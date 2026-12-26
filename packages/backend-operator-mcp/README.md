# @cybercontrol/backend-operator-mcp

## Purpose and rules

Hub tools for the `cyb-ext` MCP server (ADR-0015, contract `docs/contracts/operator-mcp.md`).
Mounted by `apps/backend` at `/api/operator-mcp`. Only extension-service calls it: it lists
`GET /tools` in its `tools/list` and forwards `POST /call` for `hub_*` tools.

- **Two credentials** (`src/auth.ts`): `X-Operator-Mcp-Secret` must equal `OPERATOR_MCP_SECRET`
  (unset = every call refused), and the bearer must be an MCP access token (signed with
  `JWT_SECRET`, with `mcpClientId` and `mcpSessionId`). Plain Hub login tokens and purpose tokens
  are refused here; every other Hub route keeps refusing MCP tokens (`backend-core` `authMiddleware`).
- **Fresh checks per call**: the user is re-read (active, not deleted, in the token's workspace;
  role from the database) and must still have a live Hub login session (`auth_sessions`: Hub
  logout revokes them all, the MCP session's own included, so a still-valid MCP token stops at
  once), then the workspace switches (`operator_mcp_settings`, no row =
  defaults: tools on, writes on, review grants off; `tools_enabled = false` answers
  `403 tools_disabled`).
- **Rate limits** (`src/limits.ts`, in memory): 60 calls a minute per MCP session (20 of them
  `hub_view_file`), 300 per workspace. A call is counted only when every limit passes, so one
  session over its limit cannot use up the workspace quota. Over the limit: `429 { error: "rate_limited", retryAfterSec }`.
- **Tools** (`src/tools.ts`, read-only for now): `hub_status`, `hub_list_files`, `hub_get_file`,
  `hub_list_people`, `hub_get_person`, `hub_recent_activity`. Every query filters by the caller's
  workspace. Tool failures are `200` with `isError: true` and `{"error":"<code>"}`
  (`invalid_arguments`, `not_found`, `unknown_tool`, `hub_error`).
- **Masked results** (`src/mask.ts`): Aadhaar `XXXX XXXX 1234`, PAN `XXXXXX234F`, phones
  `******1234`, names as initials, every other value as its shape (`date`, `6 digits`,
  `text, 3 words`). Model-written text (learned type keys, titles, learned-title tags) is not
  returned: `documentType: "learned"`, `tag: "learned"`. Stored job errors become short codes
  (`pdf_password`, `vision_unavailable`, ...). Clear values and images wait for review grants.
- **Audit** (`src/store.ts`, table `operator_mcp_audit`, migration `029_operator_mcp.sql`): one row
  per call with workspace, user, MCP client and session, tool, target file or person id, outcome
  and duration. No argument values. Rows older than 90 days are deleted daily.

Tests: `src/routes.test.ts` (credentials, user and switch checks, masking, workspace scoping,
argument checks, audit) and `src/mask-limits.test.ts`.
