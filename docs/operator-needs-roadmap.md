# Operator needs: audit and phased plan

Written 6 December 2026. This note records what cyber cafe operators in North India
need from CyberControl, what the code on `master` already does, and the plan to close
the gaps. `ROADMAP.md` keeps the short version; this file has the detail.

Priority: Phases 0, 1 and 2 come first. Phases 3 to 6 follow in order.

## Where operators lose time and money

These come from desk research on exam portals, news from recent peak seasons and the
tools cafes buy today.

- Every portal has its own photo, signature, thumb and declaration rules (size in KB,
  pixels, name and date strip). A file a few KB too big is rejected, often on the last day.
- One wrong field costs money. SSC charges 200 rupees for the first correction and 500 for
  the second, and allows only two.
- Names and dates of birth often differ between Aadhaar, marksheets and certificates.
  That mismatch is a common reason for rejected or stuck forms (scholarships especially).
- OTPs go to the customer's phone, and CAPTCHAs need a person.
- After submission nothing is recorded: application number, fee status, confirmation
  page and later dates (admit card, correction window, result) live in notebooks.
- Portals crash near the last date, so work has to pause and resume.

## What exists today (audit of `master`, 6 December 2026)

Status: Built, Partial or Missing.

### Intake

| Need | Status | Notes |
|---|---|---|
| Documents arrive on WhatsApp | Built | Baileys worker keeps images and PDFs, a disk outbox retries failed uploads, files go to the operator's Google Drive. |
| Walk-in without WhatsApp | Partial | The operator can add a person and upload, but a phone number is required. |
| Queue of waiting customers | Partial | The dashboard "Today" queue sorts by profile completeness, not arrival. No tokens. |
| Customer upload by QR or link | Missing | |

### Customer records

| Need | Status | Notes |
|---|---|---|
| Profiles, households per phone, per-person folders | Built | `profiles`, `drive_files.person_id`, File Manager, move and merge. |
| AI reading of documents | Built | `backend-documents` extraction with per-type field maps and a cache. |
| Search and duplicate merge | Built | Search is client-side; merge works within one phone. |
| Warning when documents disagree | Missing | No cross-document comparison of name, father's name or DOB. |

### Document tools

| Need | Status | Notes |
|---|---|---|
| Background removal, print sheets, PDF merge, split, compress, scan | Built | `packages/media-tools`. |
| Photo and signature presets per exam | Partial | Five presets in `bgPresets.ts`; the `ssc` one (100x120, 4-12 KB) is out of date. The `forms` table has photo and signature specs for about 15 forms. |
| Name and date on photo | Missing | |
| Thumb impression and handwritten declaration presets | Missing | |
| PVC (CR80) Aadhaar card print | Partial | A4 layout only. |

### Form filling

| Need | Status | Notes |
|---|---|---|
| Autofill from the profile | Built | Rule, fuzzy, AI and learned mappings; dates; cascading dropdowns; DOB split. |
| MCP agent browser tools | Built | 22 tools in `apps/extension-service/src/http/mcp-rpc.ts`. |
| Portal knowledge | Partial | One seeded portal (Bihar serviceonline) and one draft service template. |
| Put a stored document on a file input | Partial | Popup drag or click, and the `upload_file` tool. |
| Fit the file to the portal's KB and pixel rule | Missing | Uploads check `accept` only. |
| Right person's document | Partial | The popup shows only the opened person's files. `list_files` (MCP) returns every file on the phone. |
| Review before submit | Partial | Never auto-submits and verifies each field after filling. No plan preview and no low-confidence highlight, although the server computes confidence. |
| OTP and CAPTCHA | Partial | Fields are skipped. No "waiting for OTP" prompt and no resume. |
| Hindi transliteration | Partial | A per-field flag is stored; no engine found. |
| Resume an interrupted fill, portal-down detection | Partial / Missing | Socket reconnect only. |
| IRCTC | Partial | Generic agent plus instructions. |

### After submission and running the shop

| Need | Status | Notes |
|---|---|---|
| Confirmation page, application number | Missing | Only the fill-session log is kept. |
| Application record and reminders | Missing | `jobs` has status, notes and metadata only. |
| Vacancy feed and eligibility | Missing | Static catalog of about 15 forms with required fields and a readiness check. |
| Jobs per service | Built | Four service types, job screens. |
| Staff logins and roles | Built | `admin` and `operator` only. |
| Billing, receipts, UPI QR, udhaar, daily cash | Missing | |
| Receipts or files from the operator's number | Partial | `POST /api/whatsapp/send` sends text only. |
| Company number (WhatsApp Cloud API) | Missing | |
| Hindi interface | Missing | |
| Operator statistics | Missing | |

## The plan

Each numbered item is one pull request. Each PR updates the README of every package it
changes, and contract changes go in `docs/contracts/`.

### Phase 0: Quick safety fixes

| # | Work | Packages | Done when |
|---|---|---|---|
| 0.1 | MCP `list_files` returns only the chosen person's files (by `personId`), not every file on the phone. | `cc-wss`, `extension-service` (tool text), `apps/extension` | Two people on one phone: the agent sees only the selected person's documents. |
| 0.2 | Current SSC upload specs in the `forms` table (photo is captured live, 10-20 KB signature), with source and check date. The Photo Editor itself is not touched: it is being redesigned from scratch. | a `forms` migration in `apps/backend` | Form Directory and readiness show the current SSC rule. |

### Phase 1: Uploads that pass first time

| # | Work | Packages |
|---|---|---|
| 1.1 | Read each file input's rule from the page (accept, nearby text such as "JPG, 20-50 KB, 3.5 x 4.5 cm") or from the form's specs, and return it with `read_form`. | `cc-extractor`, `extension-service` |
| 1.2 | Fit at upload: the server resizes or compresses the image or PDF to the rule and the extension places that copy. | `backend-drive` (new fit option), `cc-wss`, `docs/contracts` |
| 1.3 | Name and date strip, signature clean-up, thumb and declaration presets. Moved into the Photo Editor redesign (owner), not built here. | `media-tools` (redesign) |

### Phase 2: Safer filling

| # | Work | Packages |
|---|---|---|
| 2.1 | Warn when a person's documents disagree on name, father's name or DOB. Show it on the customer page and in the popup. | `backend-documents`, frontend customers, `apps/extension` |
| 2.2 | Before submit: highlight low-confidence fields on the page and list them in the popup. | `svc-fill-planner`, `cc-executor`, `apps/extension` |
| 2.3 | Pause for OTP or CAPTCHA: the popup shows "waiting for OTP" and filling continues after the operator enters it. | `cc-orchestrator`, `apps/extension`, WSS contract |

### Phase 2B: Form understanding

Design: `docs/decisions/form-understanding-engine.md`. Each fill first knows the form's sections,
unlock rules, field meaning in context, formats and gates, then fills section by section.

| # | Work | Packages | Done when |
|---|---|---|---|
| 2B.0 | Bug fixes found in the live test: a disabled field no longer deletes another field's planned value when they share a selector; the `dob` key needs a date-like field (not a radio, dropdown, "proof of" or "mm-yyyy" box); a `fill_form` radio that is selected on screen is not reported as failed; a click that opens a new tab reports its tab id. | `cc-orchestrator`, `cc-extractor`, `cc-drivers`, `cc-wss` | ECI Form 6 Section A district fills; no DOB in the declaration box. |
| 2B.1 | Perception v2: page tree (sections, headings, DOM order), enabled state, buttons with enabled state, unique field identity, labels for unlabelled controls. | `cc-extractor`, `cc-wss`, `docs/contracts` | Form 6 is reported as sections A to L with their Next buttons; Passport Seva returns its 5 inputs with labels. |
| 2B.2 | `form_model` knowledge record, stored per form key, with versions and a draft / active / retired status. Split the global `form_mappings` document into one row per form key, with the writing workspace on each entry. | `svc-knowledge`, `extension-service`, `docs/contracts` | A model can be saved, loaded by form key, versioned and retired; two cafes saving at once lose nothing. |
| 2B.3 | Rule-based model builder on the page tree: steppers, split dates, checkbox-enables-control, relative headings, format words, first name / surname, role checks by field type. | `svc-fill-planner` (or a new `svc-form-model`) | Form 6 and Bihar Residence get a correct draft model without AI. |
| 2B.4 | Section-by-section fill loop driven by the model: fill open sections, pause at the gate that blocks the next one, press an `advance_only` Next (or wait for the operator when the model says so), stop before Submit. | `cc-orchestrator`, `extension-service`, `apps/extension` | Both reference tests in the design note pass live. |
| 2B.5 | AI draft model for unknown forms, from the whole page tree plus screenshots of the empty form (addendum of 11 December 2026), with any configured provider (no customer data). It gives every box a profile key, a relation (including `slice` for one piece of a value, such as Aadhaar digits 5 to 8) and its group. Popup summary the operator confirms or corrects; the owner panel shows the screenshot next to the field list. MCP tools `read_page_tree`, `get_form_model`, `propose_form_model` so an AI client builds models in context. | `svc-ai-mapper`, `extension-service` (MCP), `apps/extension` | A form with no saved model gets a draft the operator can confirm in one step; an MCP client can propose one for a live page. |
| 2B.6 | Sharing: promote a draft to active across workspaces after clean fills by two workspaces, or confirmation by the people who review taught maps today; review and retire. | `svc-learning`, `extension-service`, `owner-panel` | A model confirmed in one cafe is used by another; retiring it stops its use everywhere. |
| 2B.7 | Models for every form operators use: the two reference forms, the other live-test forms, then the Phase 6.1 list and onward. Taught maps of each form are converted when it gets its model. | `svc-knowledge` seed | Each form passes its own live check. |

### Phase 3: Application tracking

| # | Work |
|---|---|
| 3.1 | Design note and contract for an `applications` table: person, exam, application number, fee status, who paid, key dates, confirmation file. |
| 3.2 | After submit: detect the confirmation page, save it as a PDF to the person's Drive folder tagged "Confirmation", read the application number. |
| 3.3 | Applications screen in the Hub, per person and per shop. |
| 3.4 | Operator task list: admit cards due, correction windows closing, fees pending over 48 hours, refunds to pass back. |

### Phase 4: Billing

| # | Work |
|---|---|
| 4.1 | Rate card per service, with the government fee separate from the service charge. |
| 4.2 | Bill on each job: receipt (PDF or thermal) and a UPI QR for the operator's own UPI id. |
| 4.3 | Udhaar list and daily cash summary. |
| 4.4 | "Send receipt" from the operator's own number (file sending in `wa-service`). |

### Phase 5: Company number and reminders

| # | Work |
|---|---|
| 5.1 | Official WhatsApp Cloud API for the company number: templates, delivery status, send log. |
| 5.2 | Customer opt-in by a link in the receipt; consent saved. |
| 5.3 | Tracking reminders as utility messages from Phase 3 dates, queued within WhatsApp's daily limit. |
| 5.4 | Replies to the company number go back to the same operator. |

### Phase 6: Wider reach

| # | Work |
|---|---|
| 6.1 | Portal templates for the forms operators fill most: SSC, UP scholarship, UP e-District, RRB, NTA. |
| 6.2 | Walk-in quick entry without a phone, and a QR code customers scan to upload. |
| 6.3 | Hindi interface for the Hub and the popup. |
| 6.4 | Vacancy feed with eligibility matching, human-verified from official notices. |
| 6.5 | Operator statistics: jobs per day, earnings, top services. |

### Before launch (deferred by decision)

Encrypt Drive tokens, WhatsApp keys and identity numbers; turn off AI provider training;
fix the AGPL `@imgly/background-removal` licence issue and add a repo licence; keep logs
in India; privacy notice and operator data processing agreement; enforce the MCP
`snapshot` privacy gate (today screenshot pixels reach the MCP client without operator
approval or redaction; ADR-0006 requires approval, redaction, and refusal when redaction
can't be guaranteed).

## Dependencies

- 1.2 needs the rule from 1.1.
- 2B.2 to 2B.5 need the page tree from 2B.1; 2B.4 needs a model from 2B.3 or a seed; 2B.6 needs 2B.2. 2B.0 can ship at any time.
- 3.2 to 3.4 need 3.1.
- Phase 5 needs Phase 3 dates and the receipt link from 4.4.
- Phases 0, 1 and 2 can start now.
