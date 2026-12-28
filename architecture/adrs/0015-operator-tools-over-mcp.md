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
9. **No destructive tools,** with one narrow exception (amended 2026-12-27, below): no sending
   WhatsApp messages, no linking or unlinking WhatsApp or Drive, no users, billing or Settings,
   and no delete except `hub_delete_person` for a person **with no files** (soft delete, as the
   Hub's own delete). Write tools are limited to everyday operator work: set a document type,
   re-run extraction, move files to a person, tag a file, and remove the empty person left
   behind by a move.
10. **Owner switches (Hub Settings, "AI apps").** "Allow AI apps to use Hub tools" (default on),
    "Allow AI apps to make changes" (default on), "Allow review grants" (default off). Every
    plan and every operator role gets the tools for now; restricting by plan or role is one
    setting later. **A write also needs a person's approval for that AI session** (amended
    2026-12-27): an approved `file_changes` grant, requested with `hub_request_review` and
    approved in Settings -> AI apps like a review grant (so it also needs "Allow review
    grants"), at most 8 hours, revocable. Write tools are `destructiveHint` and have their own
    rate limit (10 calls a minute per session).
11. **Metadata-only audit.** Each call records workspace, user, MCP client and session, tool,
    target id (file or person), outcome code, duration and time. No values, images or tokens.
    Kept 90 days. Shown in Settings as "AI activity". Write tools also record ids and counts in
    `details` (amended 2026-12-27): for a move the file ids, the count, the target person and
    each file's previous `person_id` / `person_source`, so a move can be traced and undone.

## Review grant and ADR-0014 (decided 2026-12-26: session-level)

ADR-0014 item 3 binds a consent grant to one data subject. Reviewing hundreds of files one
customer at a time would make document review unusable. The owner chose the session-level
grant of item 7: one MCP session, purpose `document_review`, the listed data categories, at
most 8 hours, approved by an operator of that workspace, revocable and recorded. This amends
ADR-0014 item 3 for the `document_review` purpose only; every other ADR-0014 rule applies
unchanged (server-checked, fail closed, metadata-only audit). Rejected: per-customer approval
for clear values and images (strict, but too slow for checking files in bulk).
## Write tools: delete and approval (amended 2026-12-27)

The first write tools are `hub_move_files` and `hub_delete_person`. The owner asked for a way to
fix a person wrongly created from a misread name (two applicants' files under one person named
"[object Object]"): move each file to its person, then remove the empty person. Moving alone
leaves an empty person in the Hub's person list, so item 9 now allows deleting a person **only
when they have no files**. The file count is read under the per-phone filing lock, the soft
delete is the Hub's own, and no data is lost: a person with files is refused.

These are the first writes an AI can make on customer data, and an AI reads untrusted text
(item 8), so a write needs a person's approval for that AI session (`file_changes`, item 10),
not only the owner switch. This is the explicit opt-in: with the switch on (its default) and no
approval, nothing changes. Rejected: changing the switch's default to off for every workspace
(the approval already gives a per-session opt-in, and the switch stays a way to turn writes off
for good); a per-call approval (too slow for moving a customer's files in one go).

Document tools (Dec 2026): `hub_set_document_type`, `hub_set_tag` and `hub_reread_file` use the same
gate. They accept only a seed type or tag, or one already on the cafe's files, so an AI never adds a
new type or tag; new ones stay the operator's (and later the owner's) decision. A type or tag a person
already chose is replaced only when the call says so (`replaceOperatorChoice`, audited), and a type
an AI sets is stored with `via: 'ai'` so accuracy data keeps AI choices apart from a person's.
Learned types and custom tags are free text that can hold names, so they are masked like other
values without the `customer_identity` grant. Old `file_changes` grants (at most 8 hours) also cover
these tools once deployed; accepted, since a grant already allows moving and deleting.
`replaceOperatorChoice` is an argument the AI passes itself, so it stops a careless call, not a
steered one; the audit records it. Also accepted: without `customer_identity` a session can learn
whether a guessed tag exists (`unknown_tag` or success); the write limit bounds the guessing, and
hiding it would make `hub_set_tag` unusable without the grant.

People tools (Dec 2026): `hub_create_person`, `hub_update_person`, `hub_rename_person` and
`hub_merge_people`, the same gate again. Creating refuses a second person with the same name on a
phone, and values saved by an AI are marked `viaAi`. Deleting a person who has files, or a whole
phone, stays out (item 9).

WhatsApp messages (Dec 2026): `hub_send_whatsapp` and `hub_send_file` send from the cafe's number.
A message cannot be taken back, so they need their own approval, `customer_messages`, not
`file_changes`, and their own limit (5 a minute, 30 an hour per session). A text goes only to a
phone that is already the cafe's customer, and a stored file only to the phone it belongs to, so an
AI steered by a document cannot send one customer's papers to another number.

After the #576 review: a text goes only to a number that has sent the cafe files on WhatsApp (a
chat exists), at the number WhatsApp gave, so creating a person can't make a new target; only an
admin can approve `customer_messages`; caps of 10 an hour per customer and 100 an hour per
workspace; a 20 s timeout answered as `send_unknown` and a 10-minute duplicate guard, so a retry
can't send twice; the audit keeps the SHA-256 of the text, not the text (the sent text stays in
the cafe's own WhatsApp chat).

Accepted risk: the approval is a standing grant for the session (1 to 8 hours), not per message,
and it is not tied to the text. A prompt-injected document could make the AI send a message to
an existing customer inside those caps. Rejected for now: per-message approval or an outbox the
operator releases (it needs a Hub screen and slows the cafe's main use, asking a customer for a
missing document). Revisit before launch or when messages go beyond existing chats. WhatsApp's
24-hour window is not enforced (the linked number is a normal account); the caps bound the
volume that could get the number banned.

Jobs (Dec 2026): `hub_create_job` and `hub_update_job` use the `file_changes` gate; listing is
read-only. Dispatch stays out: its answer carries the person's saved values in clear for the
extension, and an AI fills forms through `fill_pipeline` instead. After the #577 review an AI
may only mark a job for review, complete one whose service needs no review, or cancel one; it
cannot start or re-queue a job (that would allow a second dispatch). Jobs share the `file_changes`
grant with the other changes: accepted, since a job is bookkeeping and a second grant kind would
add an approval step for little gain.

Print Doc (Dec 2026): `hub_make_print_doc` composes one customer's files into a PDF on the server
(fit on A4 or 4x6, or ID cards at real size on A4, optional clean filter) and saves it as a new
file of that customer, behind the `file_changes` gate. It never mixes two phones. Hand edits
(whiteout, text, drawing, cropping) stay in the Hub screen; printing needs the cafe's printer.

Any operator, not only an admin, can approve their own AI session's `file_changes` request (the
same rule as review grants: the requester or an admin). This is on purpose: most cafes have one
operator, who is also the person running the AI app. A `file_changes` request and a data request
from the same session don't replace each other; a new request replaces only a pending one of
its own kind.

The approval is a click in Settings -> AI apps, so an AI driving the operator's Chrome must not
reach that page: the extension's browser tools refuse the Hub Settings page, in the tab or in a
frame, and the Hub refuses to be framed by other sites (#567, extension 5.93.33). Operators on
an older extension keep the gap until Chrome updates it. Not done yet: a step-up (a WhatsApp or
SMS code to the owner) on approving `file_changes`, which would hold even if a browser check is
missed.

## Consequences

- Hub logic stays in the backend department; `extension-service` gains a small forwarding layer
  and a contract dependency, not Hub code.
- A new shared secret must be set on both services before the tools appear.
- Session revocation reaches the Hub within the 15-minute access-token lifetime, or at once
  through `extension-service`'s session check.
- The rate limiter is in memory in the Hub (one backend instance today); a second instance
  would need a shared store.
- New Hub tables (settings, grants, audit) arrive as new migrations.
