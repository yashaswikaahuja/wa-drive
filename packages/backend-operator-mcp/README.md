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
- **Tools** (`src/tools.ts`): `hub_status`, `hub_list_files`, `hub_get_file`, `hub_list_people`,
  `hub_get_person`, `hub_recent_activity` (read-only), `hub_request_review` and `hub_view_file`. Every query filters by the caller's
  workspace. Tool failures are `200` with `isError: true` and `{"error":"<code>"}`
  (`invalid_arguments`, `not_found`, `unknown_tool`, `hub_error`).
- **Write tools** `hub_move_files` (1-50 files of one phone to a person of it, or `personId: null`
  for Unsorted; `personId` is required, never defaulted) and `hub_delete_person` (only a person
  with no files). Each write needs the workspace's writes switch (`writes_disabled`) **and** this
  AI session's approved `file_changes` grant (`changes_grant_required`): requested with
  `hub_request_review`, approved by a person in Settings -> AI apps like a review grant, never a
  data category (`sessionGrant` in `src/grants.ts` keeps it out of `reveal`). Both are
  `destructiveHint`, limited to 10 calls a minute per session (`SESSION_WRITE_PER_MIN`), and
  audited with ids and counts in `details` (move: file ids, count, target, each file's previous
  filing; a refusal records what was asked; migration 031, and rows are still written before it).
  The work is backend-customers' `moveFilesToPerson` / `deleteEmptyPerson`,
  passed in by the app (`operatorMcpRoutes({ moveFiles, deletePerson })` in apps/backend), so this
  package does not depend on backend-customers; without them the tools answer `not_available`.
  Test: `src/write-tools.test.ts`.
- **Document tools** (`src/doc-tools.ts`): `hub_list_document_types` (read) and the writes
  `hub_set_document_type`, `hub_set_tag`, `hub_reread_file`, behind the same gate, write limit and
  audit as the move. They accept only a seed type or a learned type already on the workspace's
  files, and a seed tag or a tag already in use: an AI never invents a type or tag. The work is
  backend-documents' `applyConfirmedDocumentType` / `extractFromBuffer` + `cacheExtraction` and
  backend-drive's `setOperatorTag` (`documentServices` in `src/index.ts`, passed as `services`);
  a re-read keeps an operator-set type. Shared pieces of all tools (context, errors, argument
  checks, `writesAllowed`) are in `src/kit.ts`; the injected work's types in `src/services.ts`.
  Test: `src/doc-tools.test.ts`.
- **People tools** (`src/people-tools.ts`): `hub_create_person`, `hub_update_person` (values as the
  operator's, `null` removes), `hub_rename_person`, `hub_merge_people`; same gate, limit and audit
  (ids and field names only). The work is backend-customers' `createPerson`, `setPersonFields`,
  `renamePerson`, `mergePeople`, passed by apps/backend as `services`. A refusal that points at
  another person (`name_taken`) returns that `personId` (`ToolError.extra`). Deleting a person with
  files or a whole phone is not offered. Test: `src/people-tools.test.ts`.
- **Forms tools** (`src/forms-tools.ts`, read-only): `hub_search_forms` (the catalogue, as
  `GET /api/forms/search`) and `hub_form_readiness` (per person: missing profile fields from
  `deriveProfile`, via `services.profileFieldKeys`, and missing required documents from the types
  of the person's files; a tag counts only when it is a seed label). Test: `src/forms-tools.test.ts`.
- **WhatsApp tools** (`src/whatsapp-tools.ts`): `hub_list_chats` (read: phones that sent files,
  masked) and the sends `hub_send_whatsapp` (to a person, or to a phone that is already the
  cafe's customer) and `hub_send_file` (only to the file's own phone; no target argument). Sends
  need the writes switch and the session's `customer_messages` grant (`MESSAGES` in `grants.ts`,
  not data and not `file_changes`), count as writes and have their own limit of 5 a minute and 30
  an hour (`MESSAGE_TOOLS` in `limits.ts`). A pending request replaces only a pending one of the
  same kind (data / changes / messages). The sending is backend-whatsapp's `whatsappSender`,
  passed by apps/backend; the file bytes come from Drive (`fileForSend`). Audit: ids, the phone's
  last 4 digits and lengths, never the text. Test: `src/whatsapp-tools.test.ts`.
- **Jobs tools** (`src/jobs-tools.ts`): `hub_list_services`, `hub_list_jobs` (read; ids and
  statuses, no names or notes) and the writes `hub_create_job`, `hub_update_job` (file_changes
  gate, write limit; audit keeps the previous status and the notes length). The work is
  backend-jobs' `listServices`, `listJobs`, `createJob`, `updateJobStatus`, passed by apps/backend.
  Dispatch is not a tool (its answer carries the person's saved values in clear).
  Test: `src/jobs-tools.test.ts`.
- **Print Doc** (`src/print-doc.ts`, `src/print-tools.ts`): `hub_make_print_doc` puts 1-10 files of
  one customer phone on paper as one PDF, without hand edits: `fit` (one file or PDF page per A4
  or 4x6 page, 10 mm margin) or `cards` (ID cards at 85.6 x 54 mm on A4, up to 4 per sheet), with
  an optional `clean` (greyscale, normalised contrast). `composePrintPdf` uses sharp and pdf-lib
  (added at the version backend-drive uses); PDF inputs are rendered with backend-documents'
  `renderPdfPages`; at most 20 pages. The result is saved to Drive as a `printdoc` file of that
  phone (`saveGeneratedFile`, as `POST /api/customers/upload` with `person_source = 'operator'`
  when every input is one person's) and is not read again. Whiteout, text, drawing and hand
  cropping stay in the Hub's Print Doc (packages/media-tools, unchanged). Write gate and limit.
  Tests: `src/print-doc.test.ts` (real sharp + pdf-lib), `src/print-tools.test.ts`.
- **Needs a type** (`needsTypeOf`, `NEEDS_TYPE_SQL`): the Hub's rule (frontend `hasStoredDocType`):
  no tag (blank included), the "Needs type" tag, or a result marked `needs_type`. It drives both a
  file's `needsType` and the `hub_list_files` `needsType` filter. Items used to report only
  `needs_type`, so the filter returned untagged files (learned types) marked `needsType: false`.
  Test: `src/needs-type.test.ts`.
- **Masked results** (`src/mask.ts`): Aadhaar `XXXX XXXX 1234`, PAN `XXXXXX234F`, phones
  `******1234`, names as initials, every other value as its shape (`date`, `6 digits`,
  `text, 3 words`). Model-written text (learned type keys, titles, learned-title tags) is not
  returned: `documentType: "learned"`, `tag: "learned"`. Stored job errors become short codes
  (`pdf_password`, `vision_unavailable`, ...).
- **Review grants** (`src/grants.ts`, table `operator_mcp_review_grants`, migration
  `030_operator_mcp_review_grants.sql`; ADR-0015 item 7, session-level): `hub_request_review`
  { categories, hours 1-8 } creates a pending request for the MCP session (only when the workspace
  switch `reviewGrantsEnabled` is on; a newer request replaces a pending one of the same kind: one asking for `file_changes` replaces only another such request, a data request only a data request; test `src/grants.test.ts`). The requester or a
  workspace admin approves it in the Hub. While it is approved, unexpired and the switch is on, a
  field is clear when its category (`categoryOf`, the `read_profile` buckets) is granted, and every
  clear value is wrapped as `{ untrusted: ... }` (document text is content, never instructions); names
  need `customer_identity`, phones `contact_details`; model- and operator-written text
  (learned type, title, tag) is returned in `untrusted`; `masked` is false only when every value
  category is granted. Turning the switch off revokes pending and approved grants.
- **`hub_view_file`** { fileId, page 1-3 }: needs `document_images`. The file must be the
  workspace's; it is downloaded from Drive (PDF pages rendered with `renderPdfPages` from
  backend-documents, 110 dpi) and returned as one JPEG (`src/image.ts`: EXIF rotated, long side at
  most 1600 px, at most 1.5 MB, never enlarged).
- **Settings -> AI apps API** (`src/admin.ts`, mounted by apps/backend at `/api/ai-apps`, normal
  Hub login, MCP tokens refused): `GET`/`PUT /settings` (PUT admin only, role from the database; writes only the submitted switches in one statement),
  `GET /reviews`, `POST /reviews/:id/approve|deny|revoke` (requester or admin; approve needs the
  switch and a pending row), `GET /activity`.
- **Audit** (`src/store.ts`, table `operator_mcp_audit`, migration `029_operator_mcp.sql`): one row
  per call with workspace, user, MCP client and session, tool, target file or person id, outcome
  and duration. No argument values. Rows older than 90 days are deleted daily.

Tests: `src/routes.test.ts` (credentials, user and switch checks, masking, workspace scoping,
argument checks, audit, grants, view_file), `src/admin.test.ts` (Settings API, categories, view JPEG)
and `src/mask-limits.test.ts`.
