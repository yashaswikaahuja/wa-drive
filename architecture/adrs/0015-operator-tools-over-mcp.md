# ADR-0015: Hub operator tools over the existing MCP server

- Status: Accepted
- Date: 2026-12-26
- Relates: ADR-0014 (privacy and consent enforcement), ADR-0012 (module boundaries),
  `docs/mcp-browser.md`, contract `docs/contracts/operator-mcp.md`

## Context

Cafe operators already connect AI apps to CyberControl through one MCP server: `POST /api/mcp`
in `apps/extension-service` (`cybercontrol-browser`, configured as `cyb-ext`). It signs the
operator in with the Hub login (OAuth with PKCE, 15-minute access tokens bound to an MCP client
and session) and drives the operator's Chrome through the extension.

Operators also want the AI to do Hub work: see why a file is "Needs type", check WhatsApp and
Drive, look at a document, set its type, re-run extraction, file it under a person. The owner
also wants to use the same access to find bugs as a real operator would see them. None of that
needs the browser, and all of it is backend data and rules.

Constraints:

- The Hub rejects MCP tokens on its REST API (`mcp_token_not_allowed_for_rest_api`,
  `packages/backend-core/src/auth.ts`). That must stay true for every existing route.
- Departments do not import each other's code; they meet at written contracts.
- ADR-0014: MCP authentication is not consent; sensitive reads need a narrow, server-checked
  grant; audit is metadata only; fail closed.

## Decision

1. **One MCP address.** The new tools are added to the existing `cyb-ext` server. Cafes connect
   once and sign in once. No second MCP server.
2. **The Hub owns the tools.** A new backend route, `/api/operator-mcp`, holds tool definitions,
   argument checks, data rules, masking, rate limits and audit. `extension-service` only merges
   the Hub's tool list into `tools/list` and forwards `tools/call` for those tools. Contract:
   `docs/contracts/operator-mcp.md`.
3. **Two credentials on every forwarded call.** The operator's MCP access token (who, which
   workspace, which MCP client and session) and a service secret shared only by
   `extension-service` and the Hub (`OPERATOR_MCP_SECRET`). The Hub accepts MCP tokens on
   `/api/operator-mcp` only, and only with the secret; a stolen MCP token alone cannot call it
   from outside. Every other Hub route keeps rejecting MCP tokens.
4. **Fresh checks in the Hub on every call.** Workspace from the token only; the user is
   re-read (not deleted, still in that workspace, current role); the workspace switches are
   re-read; the call is rate limited and audited. `extension-service` checks that the MCP
   session is still active before forwarding (it owns the session table).
5. **Browser not required.** Hub tools work when Chrome or the extension is closed.
6. **Masked by default.** Without a review grant (below), results carry no customer values:
   ID numbers and phones as last four digits, names as initials, other fields as their shape
   ("date", "12 digits", "text, 3 words"), and no images.
7. **Review grant for clear values and images.** An operator approves, in the Hub, a grant for
   one MCP session: purpose `document_review`, the data categories listed, recipient = that MCP
   client, at most 8 hours, revocable, recorded. While it is active, results carry clear values
   and `view_file` returns images. The grant is scoped to the operator's own workspace.
   This is a session-level grant, not one per customer (owner decision, below).
8. **Document text is untrusted.** Text read from documents and WhatsApp messages is returned in
   fields marked untrusted, and the tool descriptions tell the AI to treat it as content, never
   as instructions.
9. **No destructive tools.** No delete, no sending WhatsApp messages, no linking or unlinking
   WhatsApp or Drive, no users, billing or Settings. Write tools are limited to everyday,
   reversible operator work: set a document type, re-run extraction, move a file to a person,
   tag a file.
10. **Owner switches (Hub Settings, "AI apps").** "Allow AI apps to use Hub tools" (default on),
    "Allow AI apps to make changes" (default on), "Allow review grants" (default off). Every
    plan and every operator role gets the tools for now; restricting by plan or role is one
    setting later.
11. **Metadata-only audit.** Each call records workspace, user, MCP client and session, tool,
    target id (file or person), outcome code, duration and time. No values, images or tokens.
    Kept 90 days. Shown in Settings as "AI activity".

## Review grant and ADR-0014 (decided 2026-12-26: session-level)

ADR-0014 item 3 binds a consent grant to one data subject. Reviewing hundreds of files one
customer at a time would make document review unusable. The owner chose the session-level
grant of item 7: one MCP session, purpose `document_review`, the listed data categories, at
most 8 hours, approved by an operator of that workspace, revocable and recorded. This amends
ADR-0014 item 3 for the `document_review` purpose only; every other ADR-0014 rule applies
unchanged (server-checked, fail closed, metadata-only audit). Rejected: per-customer approval
for clear values and images (strict, but too slow for checking files in bulk).
## Consequences

- Hub logic stays in the backend department; `extension-service` gains a small forwarding layer
  and a contract dependency, not Hub code.
- A new shared secret must be set on both services before the tools appear.
- Session revocation reaches the Hub within the 15-minute access-token lifetime, or at once
  through `extension-service`'s session check.
- The rate limiter is in memory in the Hub (one backend instance today); a second instance
  would need a shared store.
- New Hub tables (settings, grants, audit) arrive as new migrations.
