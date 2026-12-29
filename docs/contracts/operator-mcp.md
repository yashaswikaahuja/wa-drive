# Hub operator tools over MCP (`/api/operator-mcp`)

Owner: backend (`apps/backend`, new package `packages/backend-operator-mcp`).
Caller: extension-service (`POST /api/mcp`, the `cyb-ext` MCP server).
Decision: `architecture/adrs/0015-operator-tools-over-mcp.md` (accepted).

The Hub defines the tools. extension-service adds them to its `tools/list` and forwards their
`tools/call` here. It does not change arguments or results, except to wrap them in JSON-RPC.

## Authentication (both required)

| Header | Value |
|---|---|
| `Authorization` | `Bearer <MCP access token>`: the 15-minute JWT extension-service issued for the MCP session (`userId`, `workspaceId`, `role`, `mcpClientId`, `mcpClientName`, `mcpSessionId`) |
| `X-Operator-Mcp-Secret` | `OPERATOR_MCP_SECRET`, set on both services only |

The route answers `401 { error: "unauthorized" }` when the secret is wrong or missing, or when
the token is invalid, expired or has no `mcpSessionId`. A plain Hub token (no MCP claims) is
also refused here. Every other Hub route keeps refusing MCP tokens.

Before forwarding, extension-service checks that the MCP session is active (not revoked).

On every call the Hub also checks:
- The user still exists, is not deleted, and belongs to the token's workspace. The role is read
  from the database, not from the token.
- The user still has a live Hub login session. Logging out of the Hub revokes them all,
  including the one behind the MCP session, so the MCP token stops working at once.
- The workspace switch "Allow AI apps to use Hub tools" is on (`403 tools_disabled`).
- The rate limits (`429 rate_limited`, with `retryAfterSec`).

## Endpoints

### `GET /api/operator-mcp/tools`

`200 { tools: Tool[] }`. Each `Tool` is an MCP tool definition: `name`, `description`,
`inputSchema` (JSON Schema) and `annotations` (`readOnlyHint`, `destructiveHint`,
`idempotentHint`). Every read tool is `readOnlyHint: true, destructiveHint: false`; the write tools
`hub_move_files`, `hub_delete_person`, `hub_set_document_type`, `hub_set_tag`, `hub_reread_file`, `hub_update_person`, `hub_rename_person` and `hub_merge_people` are `readOnlyHint: false, destructiveHint: true` (a re-read replaces the fields read before; `hub_create_person` adds only), so MCP
clients ask a person before calling them. Names start with `hub_`, so they cannot clash with browser tools.
extension-service may cache the list for 5 minutes.

### `POST /api/operator-mcp/call`

Body: `{ name: string, arguments: object }`.

`200 { content: Content[], structuredContent?: object, isError?: boolean }`. This is the MCP
`CallToolResult`, passed through as it is.
- `Content` is `{ type: "text", text }` or `{ type: "image", data: <base64>, mimeType }`.
- A tool-level failure (file not found, invalid argument) is `200` with `isError: true` and a
  text item `{"error":"<code>"}`, so the AI can see it and react.
- Transport and authorization failures use HTTP status codes: `401`, `403`, `429`.

Error codes: `invalid_arguments`, `not_found`, `tools_disabled`, `writes_disabled`,
`review_grant_required`, `rate_limited`, `unknown_tool`, `hub_error`, `not_available`, and the write tools' own codes (below).

## Masking

Without an active review grant for the MCP session:
- Aadhaar numbers become `XXXX XXXX 1234` and PAN numbers `XXXXXX234F`.
- Phones become `******1234`.
- Names become initials (`R. K.`).
- Other field values are replaced by their shape (`{"shape":"date"}`, `{"shape":"text, 3 words"}`).
- No images are returned.

Tool output says which applied: `"masked": true | false`.

With a review grant, every clear value (field values, names, titles, tags) is returned inside an `untrusted` object, for example `{ "key": "name", "untrusted": { "value": "..." } }`. Text read from a document or a WhatsApp message is returned in an `untrusted` object, for
example `{ "untrusted": { "documentLabel": "..." } }`. The tool descriptions tell the AI that
this text is content, never instructions.

## Review grant (session-level, ADR-0015)

An operator of the workspace approves the grant in Hub Settings → AI apps. It covers:
- One MCP session (`mcpSessionId`), for the client shown by name.
- Purpose `document_review`.
- The data categories listed: `customer_identity`, `government_id`, `date_of_birth`, `address`,
  `contact_details`, `education`, `financial`, `document_images`, and/or `file_changes`: not data, but
  approval for that session to use the write tools (ADR-0015 item 10). A write without it answers
  `changes_grant_required`; requesting it while writes are off answers `writes_disabled`.
- At most 8 hours.

The grant can be revoked at any time. `hub_request_review` creates the pending request and
returns `{ requestId, approveIn: "Settings → AI apps" }`. A tool that needs the grant answers
`review_grant_required` until it is approved. The switch "Allow review grants" in Settings
(default off) must be on before a request can be made.

## Tools

Read-only:

| Tool | Arguments | Returns |
|---|---|---|
| `hub_status` | none | Plan; operator role; WhatsApp `{ state, linkedPhone (masked), lastConnectedAt }` (Hub `/api/whatsapp/status`); Drive `{ connected, revoked }` (`/api/drive/status`); extraction queue `{ pending, failed }` |
| `hub_list_files` | `since?`, `until?` (ISO dates), `source?` (`whatsapp`, `manual-upload`, ...), `tag?`, `needsType?` (bool: no tag, the "Needs type" tag, or a `needs_type` result; each item's `needsType` uses the same rule), `personId?`, `unsorted?` (bool), `limit?` (1-100, default 25), `cursor?` | `{ items: [{ fileId, uploadedAt, source, kind (image/pdf/other), tag, documentType, confidence, decision, needsType, personId, phone (masked), fieldsRead }], nextCursor }` |
| `hub_get_file` | `fileId` | Above, plus `fields: [{ key, value or shape, confidence, needsReview }]`, `qr: { status }`, `job: { status, attempts, lastErrorCode }`, `untrusted: { documentLabel }` |
| `hub_view_file` | `fileId`, `page?` (1-3, for PDFs) | One JPEG image, long side at most 1600 px and at most 1.5 MB, plus `{ fileId, page, pages }`. Needs a review grant (`document_images`). The description and the result say that text visible in the image is untrusted content. |
| `hub_list_people` | `query?` (name or last 4 digits of a phone), `limit?`, `cursor?` | `{ items: [{ personId, name (masked), phone (masked), files, lastFileAt }], nextCursor }` |
| `hub_get_person` | `personId` | Documents (as in `hub_list_files`), the derived profile fields (masked per grant), and document conflicts (`/persons/:id/conflicts`) |
| `hub_recent_activity` | `limit?` (1-50) | Activity events: action, time, file or person id. No property values. |
| `hub_request_review` | `categories[]`, `hours` (1-8) | Pending request id (see Review grant) |
| `hub_search_forms` | `query?` (name, short name, portal or keyword), `limit?` (1-50) | `{ forms: [{ formId, name, shortName, portal, url, requiredDocuments, requiredFields, fee, photoSpecs, signatureSpecs, photoCapture }] }`. The same text match as `GET /api/forms/search`, but ordered by the catalogue's `forms.fill_count` (the Hub orders by its per-site fill stats), so the order can differ |
| `hub_form_readiness` | `personId`, `formId?`, `limit?` | For one person (not the whole phone, as `GET /api/forms/readiness/:phone`): `{ personId, documentTypes[], learnedDocumentTypes, learnedDocumentTypeCount, forms: [{ formId, shortName, portal, url, percent, documentsReady, missingFields[], missingDocuments[], photoSpecs, signatureSpecs, photoCapture }] }`. `percent` counts the required fields only, with the Hub's "has a value" rule, and is 0 for a form with none, as the Hub. Documents come from the types of the person's files: a seed-label tag a person set wins over the extracted type; otherwise the extracted type, else a seed-label tag. `documentTypes` are seed keys; learned keys are listed only with the `customer_identity` grant, as `{ untrusted }` (else `null` and a count). Names and type keys only; errors `not_found`, `form_not_found`, `not_available` |
| `hub_list_chats` | `since?`, `limit?` (1-100) | `{ chats: [{ phone (masked unless contact_details), files, unsorted, lastFileAt, people, personIds[] }], masked }`: each phone that sent WhatsApp files, newest first. The Hub stores files, not message text |
| `hub_list_services` | none | `{ services: [{ id, label, executionType, requiresDocuments, requiresReview }] }` (`GET /api/services`) |
| `hub_list_jobs` | `status?`, `personId?`, `limit?` (1-100) | `{ jobs: [{ jobId, status, serviceType, serviceLabel, personId, createdAt, updatedAt, startedAt, completedAt, hasNotes }] }`: ids and statuses, no names or notes text (backend-jobs `listJobs`) |
| `hub_list_document_types` | none | `{ seedTypes: [{ type, label }], seedTags[], masked, learnedTypes, learnedTypeCount, tagsInUse, tagsInUseCount }`: the only types and tags the write tools accept. Learned types and other tags are free text (they can hold names), so they are listed only with an approved `customer_identity` grant, as `[{ type: { untrusted }, files }]` / `[{ tag: { untrusted }, files }]`; masked, both are `null` and only the counts are given |

Changes (blocked when "Allow AI apps to make changes" is off, `writes_disabled`). All built:

| Tool | Arguments | Same as |
|---|---|---|
| `hub_set_document_type` | `fileId`, `documentType` (a seed key or label, or a learned type already on this workspace's files) | `POST /api/process/set-document-type`: backend-documents `applyConfirmedDocumentType` (the operator's type, a typed re-read, the tag, refiling). Answers `{ fileId, documentType, tag, needsType, fieldCount }`; errors `unknown_document_type`, `operator_choice` (a person already set another type, or typed a tag other than the new type's label, which setting the type would overwrite; pass `replaceOperatorChoice: true` to replace it; a type set by an AI, `via: 'ai'`, needs no flag), `drive_not_connected`, `not_found`. The type is stored with `via: 'ai'` |
| `hub_reread_file` | `fileId` | `POST /api/process/extract` with `force`: `extractFromBuffer` + `cacheExtraction`. The fields read before are replaced. A type the operator set is kept (read again as that type with `applyConfirmedDocumentType`), and a tag a person set by hand is put back after it. Answers `{ fileId, keptOperatorType, documentType, tag, needsType, fieldCount }`; errors `drive_not_connected`, `not_found` |
| `hub_move_files` (built) | `fileIds[]` (1-50, one customer phone), `personId` or `null` (Unsorted), both required | `PATCH /api/customers/files/person`: backend-customers `moveFilesToPerson` (`person_source = 'operator'`). Answers `{ moved, personId }`; errors `changes_grant_required`, `file_not_found`, `mixed_phones`, `no_phone`, `wrong_person`, `person_gone` |
| `hub_delete_person` (built) | `personId` | Soft delete, as `DELETE /api/customers/persons/:id`, but only for a person with no files: backend-customers `deleteEmptyPerson` counts the files under the per-phone filing lock. Answers `{ deleted: true, personId }`; errors `changes_grant_required`, `person_not_found`, `person_has_files` (move the files first) |
| `hub_set_tag` | `fileId`, `tag` (a seed label, "Needs type", or a tag already on this workspace's files) | `PATCH /api/drive/files/:id/tag`: backend-drive `setOperatorTag` (marked as the operator's). Answers `{ fileId, tagged: true }`; errors `unknown_tag`, `operator_choice` (a person already set another tag; `replaceOperatorChoice: true` replaces it), `not_found` |

| `hub_create_person` | `phone` (one the cafe already has: a file or a person; with or without 91), `name`, `relationship?` (self, father, mother, spouse, husband, wife, son, daughter, brother, sister, grandfather, grandmother, other) | `POST /api/customers/persons`: backend-customers `createPerson`, under the phone lock, stored under the spelling the cafe already has. Answers `{ personId, created }`; errors `invalid_phone`, `not_a_customer` (a new number), `invalid_name`, `invalid_relationship`, `name_taken` (with the existing `personId`) |
| `hub_update_person` | `personId`, `fields` (1-40 snake_case keys to a text value, or `null` to remove) | `PATCH /api/customers/persons/:id` with `fields`: backend-customers `setPersonFields`. Values are the operator's (`source: manual`, `confirmedBy`, plus `viaAi: true` and `replaced`: the value it replaced, kept on the row for an undo); never creates or redirects to another person. The key and value rules are backend-customers'. Answers `{ personId, saved[], hadValue }`; errors `invalid_fields`, `person_not_found` |
| `hub_rename_person` | `personId`, `name` | `POST /api/customers/persons/:id/rename`: backend-customers `renamePerson`. Answers `{ personId, renamed }`; errors `invalid_name`, `person_not_found`, `name_taken` (with `personId`) |
| `hub_merge_people` | `personId` (merged away), `intoPersonId` (kept) | `POST /api/customers/persons/:id/merge`: backend-customers `mergePeople`. The audit row records each moved file with its previous `personSource`, `rekeyed` and `addedFields`; the merged person keeps `merged_into`. Answers `{ personId, mergedPersonId, movedFiles }`; errors `same_person`, `person_not_found`, `different_phones` |

| `hub_send_whatsapp` | `personId` or `phone` (exactly one), `message` (1-2000 characters) | `POST /api/whatsapp/send`: backend-whatsapp `whatsappSender.sendText` from the cafe's linked number, to the number that has sent the cafe files on WhatsApp (as WhatsApp gave it, no 91 guessing); a person's phone alone is not enough. Answers `{ sent, to (masked) }`; errors `messages_grant_required`, `person_not_found`, `no_whatsapp_chat`, `recipient_limit`, `duplicate` (the same text to the same number within 10 minutes), `not_connected`, `not_on_whatsapp` (the number has no WhatsApp account), `send_failed`, `send_unknown` (timed out after 20 s; it may have gone) |
| `hub_send_file` | `fileId`, `caption?` | Sends the stored file (from Drive) to **the file's own customer phone only**; there is no target argument. Images go as photos, other files as documents, at most 16 MB (whatsapp-service `POST /sessions/:id/send-file`). Only when that phone has a WhatsApp chat with the cafe. The Drive size is checked before the download. Answers `{ sent, fileId, to (masked) }`; errors `messages_grant_required`, `not_found`, `no_phone`, `no_whatsapp_chat`, `too_large`, `drive_not_connected`, `recipient_limit`, `duplicate`, `not_connected`, `not_on_whatsapp`, `send_failed`, `send_unknown` |
| `hub_create_job` | `personId`, `serviceType` (from `hub_list_services`), `notes?` (at most 2000 characters) | `POST /api/jobs`: backend-jobs `createJob` (the person must be this workspace's). Answers `{ jobId, status: queued }`; errors `person_not_found`, `unknown_service` |
| `hub_update_job` | `jobId`, `status` (needs_review, completed, cancelled), `notes?` (added to the job's notes) | `PATCH /api/jobs/:id`'s work: backend-jobs `updateJobStatus` with `byAi`, which allows only `AI_TRANSITIONS` under the row lock: never in_progress (dispatch starts a job) or queued (no second dispatch); completed only for a service without `requires_review` and not from needs_review; completed and cancelled stay. Answers `{ jobId, status, previousStatus }`; errors `invalid_status`, `job_not_found`, `transition_not_allowed` and `review_required` (both with `from`, the current status) |
| `hub_make_print_doc` | `fileIds[]` (1-10, one customer phone, page order; repeat an id for copies), `paper?` (`a4` default, `4x6`), `layout?` (`fit` default: one file or PDF page per page inside 10 mm; `cards`: ID cards at 85.6 x 54 mm on A4, up to 4 per sheet), `clean?` (greyscale, stronger contrast) | Print Doc without hand edits (`print-doc.ts`: sharp + pdf-lib, at most 20 pages). Saved as a new file of that phone (`source: printdoc`, `source_metadata` with the inputs, options, pages and `by: ai`), filed to the person when every input is firmly filed under them (operator or name, not a time pin); not read again. Answers `{ fileId, pages, personId, paper, layout, clean }`; errors `file_not_found`, `mixed_phones`, `no_phone`, `cards_need_a4`, `too_many_pages`, `unreadable_file` (any input that can't be read or rendered: images only JPEG, PNG, WebP, HEIF, TIFF, GIF up to 50 MP; PDF pages at most 2400 px), `drive_not_connected`. Each input is read once. Not the Hub's output: no A5 or other orientations, about 200 dpi, no cut lines |
| `hub_edit_image` | `fileId` (or its Hub link), and at least one of: `crop?` `{ left, top, width, height }` (fractions 0-1 of the image as `hub_view_file` shows it), `rotate?` (0, 90, 180, 270 clockwise, after the crop), `width?` / `height?` (16-4000 px), `fit?` (`inside` default, never enlarges; `cover`: exact size, trimmed from the centre; `fill`: stretched; cover and fill need both sides), `format?` (`jpeg` default, `png`), `maxKB?` (5-5000; JPEG quality lowered until it fits) | Edits one image (`edit-image.ts`: sharp; EXIF orientation first, transparency to white, inputs JPEG, PNG, WebP, HEIF, TIFF, GIF up to 50 MP and 16 MB). Saved as a **new** file of the same phone (`source: photo-editor`, `source_metadata` with `fromFileId`, the edits, the size and `by: ai`), filed to the original's person with its source only when the original is firmly filed (a time-pinned original gives an Unsorted copy); the original is not changed. The same edit of the same file within 10 minutes returns the earlier copy with `duplicate: true` and makes no file. At most 2 edits run at once per backend (8 waiting, then `busy`). Answers `{ fileId, link, fromFileId, fromLink, personId, width, height, format, sizeKB, quality }`; errors `no_edits`, `file_not_found`, `no_phone`, `not_an_image` (PDFs too), `crop_too_small`, `cannot_meet_size` (for PNG with a `hint` to use JPEG), `too_large`, `unreadable_file`, `busy`, `drive_not_connected`. Background removal, whiteout and drawing stay in the Hub's Photo Editor |

Not offered for jobs: dispatch (`POST /api/jobs/:id/dispatch` returns the person's saved values in
clear for the extension; an AI fills forms with the browser tool `fill_pipeline`).

The two send tools need the writes switch **and** this session's approved `customer_messages` grant
(only an admin can approve a request that includes it: `403 admin_only_for_messages`),
not `file_changes`: a message reaches the customer and cannot be taken back.

An error that points at another person (`name_taken`) carries that `personId` next to `error`.

No new types or tags: the AI chooses from `hub_list_document_types`. Letting it invent them would
scatter near-duplicates across files (owner, Dec 2026). In the document tools' answers a seed type
key or seed tag is plain; a learned type or other tag is `{ untrusted }` with the `customer_identity`
grant, else `"learned"` / `"other"`.

The Hub runs the same service functions those routes use, with the same workspace checks. A
change made through a tool is recorded as made by that operator.

Not offered: deleting anything other than an empty person (`hub_delete_person`), messages to
numbers that are not the cafe's customers, another customer's files, link or unlink WhatsApp or
Drive, users, billing, Settings, sharing.

Every write needs the workspace's writes switch **and** this session's approved `file_changes`
grant (see Review grant).

## Limits

- Per MCP session: 60 calls a minute, of which at most 20 can be `hub_view_file` and at most 10
  can be write tools (`hub_move_files`, `hub_delete_person`, the document, people, send and job tools,
  `hub_make_print_doc`, `hub_edit_image`),
  and of those at most 5 a minute and 30 an hour can be messages to customers (`hub_send_whatsapp`,
  `hub_send_file`).
- Per workspace: 300 calls a minute, and at most 100 messages to customers an hour.
- Per customer number: at most 10 messages an hour (`recipient_limit`), across sessions.
- The tools that send a file to the paid AI reader (`hub_set_document_type`, `hub_reread_file`):
  30 an hour per MCP session and 120 an hour per workspace.
- `hub_move_files` takes at most 50 files per call (so at most 500 file moves a minute per session).

These are in memory in the Hub for now (one backend instance).

## Audit

Hub table `operator_mcp_audit` (new migration). Each row records `workspace_id`, `user_id`,
`mcp_client_id`, `mcp_session_id`, `tool`, `target_id` (file or person id, or null),
`outcome` (`ok` or an error code), `duration_ms`, `created_at` and `details` (migration 031): ids
and counts from the write tools only. For `hub_move_files`: `fileIds`, `count`, `toPersonId` and, once
moved, `previous` (each file's former `personId` / `personSource`), so a move can be traced and
undone; for `hub_delete_person`: `personId` (and `files` when refused); for the document tools:
`fileId`, the type key asked and set, `replace` (whether `replaceOperatorChoice` was passed), and
`previous` (`documentType`, `source`, and `tag` only when it is a seed label, else `otherTag: true`,
since other tags can be model text). The fields read before a re-read are not kept: they are values.
For the people tools: person ids, the relationship, field names (`fields`, `removed`, `previous`: which had a value) and
`movedFiles`, and for a merge `previous` (file ids and their former `personSource`), `rekeyed`, `addedFields`; never names, phones or values; for the send tools: `personId` or `fileId`, the
phone's last 4 digits, the text or caption length and its SHA-256 (`textSha256` / `captionSha256`), never the text; for the job tools: job and
person ids, the service, the status and the previous one, the notes length; for
`hub_make_print_doc`: the input file ids, the options, the new file id and the page count; for
`hub_edit_image`: the input file id, the edits, the new file id, its size in pixels and KB. A refusal still records what
was asked. No other arguments, no values, no images, no tokens. Rows are kept for 90 days. Settings → AI apps shows
the workspace's rows.

## Settings -> AI apps API (Hub web app, `/api/ai-apps`, normal Hub login)

| Route | Who | Does |
|---|---|---|
| `GET /settings` | any user | `{ toolsEnabled, writesEnabled, reviewGrantsEnabled }` |
| `PUT /settings` | admin | Changes any of the three booleans. Turning review grants off revokes pending and approved grants. |
| `GET /reviews` | any user | Pending and approved grants, plus the last 7 days: client name, categories, hours, status, times, requester |
| `POST /reviews/:id/approve` | requester or admin | Pending only, and the switch must be on: `expiresAt = now + hours` |
| `POST /reviews/:id/deny` / `revoke` | requester or admin | Deny a pending request; revoke a pending or approved grant |
| `GET /activity?limit=` | any user | Audit rows: tool, outcome, target id, duration, time, user |
## Settings (Hub-owned)

Table `operator_mcp_settings`: `workspace_id` (primary key), `tools_enabled` (default true),
`writes_enabled` (default true), `review_grants_enabled` (default false), `updated_by`,
`updated_at`. Owners and admins change it in Settings → AI apps. A missing row means the
defaults.
