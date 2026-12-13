# Form-filling pipeline on the server

Date: 11 December 2026. Status: accepted by the owner ("create the pipeline of browser handling").

## Why

Every live test of the one-pass Fill found new mistakes, and each fix was one more rule for one
more portal. The owner asked for a system that does not get stuck. What did not get stuck in the
live tests was an AI client using the extension's tools: read the page, decide each box, fill,
read back, try again, ask the operator. The pipeline is that loop on the server.

The extension stays eyes and hands (read_form, fill_form, snapshot, ...). The loop, the AI and
the memory live in `apps/extension-service`, so they improve without a Chrome Web Store review.

## The loop (`apps/extension-service/src/pipeline/run.ts`)

1. **Look.** `read_form` on the tab. Input boxes only; buttons are not used.
2. **Plan.** For each box, in order: a **confirmed** saved step of this workspace for this form;
   else the AI, which also gets the box's earlier unconfirmed proposal as `previous` (a hint,
   #466 S33); else a rule from the extractor's `canonicalKey`. Every AI step names a `concept`,
   and an `ask` says whether the profile lacks the data (`no_profile_concept`) or the evidence
   is not enough (`ambiguous`). A `constant` is allowed only for form-derived concepts
   (`applicant_type`, `entity_type`, `applying_for`, `application_mode`) on a box whose label is
   not about the person; anything else becomes `ask` (default deny, #466 S28). Dropdowns about
   the customer take the profile key with `identity` and the server matches the option (S29,
   S36). A native `type="date"` box always gets `YYYY-MM-DD` (F64). A plan step is a profile key plus a
   relation (`identity`, `slice`, `first_n`, `last_n`, `date_part`, `date`, `name_part`, `email_part`,
   `constant`), or `ask`, or `skip`.
3. **Value.** The server applies the relation to the stored profile (`relations.ts`). Profile
   values never go to the AI.
4. **Guard.** Never filled: CAPTCHA, OTP, uploads, submit controls, search and password boxes,
   locked boxes. Declarations become questions. A value longer than the box's max length is not
   typed. A choice value must match one of the box's options.
5. **Fill.** One `fill_form` with the planned boxes.
6. **Check.** Each box's record from the fill (`filled` / `chosen` = landed).
7. **Repair.** Boxes that did not land, and planned boxes the guard refused, go back to the AI
   once with the reason ("value longer than the box", "value_mismatch"). Changed values are
   filled again.
8. **Ask.** Everything still open becomes a question with the box's label, section and reason.
9. **Save.** AI steps that landed are saved for this workspace and form in
   `form_pipeline_plans` (migration 006) as unconfirmed proposals (`confirmed: false`, source
   `ai`). A run never confirms its own steps; only a human confirmation (owner decision D2, not
   built yet) sets `confirmed`. Skips are not saved (S34). A confirmed step that fails is marked
   for re-planning.
   Nothing is written to the shared `form_mappings` document.

It never clicks, never submits, never types OTP or CAPTCHA.

## What the AI sees (#466 S3-S6: complete context)

Built by `src/pipeline/form-context.ts`. Every request has two parts.

**`form`** lists every box on the page in order, with its number, label, section and type. A box the AI is not asked about now carries what was decided, for example `confirmed: father_name`, `skip: CAPTCHA` or `declaration: the customer ticks it`. So the AI always reads the whole form, including boxes that were settled without it.

**`boxes`** lists the boxes to decide now, each with all the evidence the extractor found:
- the main label, plus `alsoCalled` (nearby text, the Hindi label, aria label, placeholder);
- the control's `id` and `name`, such as `txtFatherName`;
- the section and `required`;
- `rules` (max length, digits, pattern);
- the extractor's own `canonicalKey` as `extractorGuess`;
- `dependsOn`;
- the earlier unconfirmed proposal as `previous`;
- the options.

The request also carries:
- **Page:** the title, host and path, the ordered `sections` with how many boxes each holds, and `navigation` (visible step links and buttons, such as "Basic Information … Payment" and "Save & Next").
- **Profile keys:** the names of the profile keys with the shape of each value ("12 digits", "date", "2 words", "email"), never the value. Keys that look like passwords, OTPs, PINs or card data are left out.
- **Screenshot:** only with `PIPELINE_VISION_MODEL` set, a screenshot of the visible form. It is taken before this run types anything, but it shows whatever the operator already typed, so vision is off unless that variable is set.

Nothing is cut silently:
- **Options.** Lists of up to 60 options go in full. A longer list (districts) goes as its count, the first 20 and last 5 options, and a note that the filler matches the profile value itself.
- **Batches.** Forms with more than 40 boxes to decide are split into batches by section. Every batch carries the full `form` list.
- **Output budget.** It is sized per batch (`300 + 90 × boxes`, 1024 to 8000 tokens), and the AI call has a 60 s timeout (`AI_TIMEOUT_MS`).
- **Missing answers.** Every box in `boxes` must come back with a step. Boxes the AI skipped are asked once more. A box still missing after that becomes `ask` with `askKind: not_assessed`, so the operator sees it.
- **Coverage report.** The result carries `context`: `boxesOnPage`, `assessed`, `batches`, `aiCalls`, `retried`, `notAssessed` and `longOptionLists`.
AI keys are the workspace's keys (`getKeyForWorkspace`); text calls go through
`callAIForWorkspace` and its quota.

## Form identity

`formKeyOf`: host, path and hash of the page (no query), plus the most common section heading,
so two steps on one address (e-Shram self registration and e-KYC) are different forms. Steps are
keyed by section + label + type + ordinal, not by selector, so a saved plan survives selector and
field-list changes.

## Results

Masked values only (`XXXXXXXX0106`, `T***`). Each box: label, section, result (`filled`,
`failed`, `asked`, `skipped`), profile key, relation, reason, source (`saved`, `ai`, `rules`),
and `review` for AI choices that follow from the form rather than the profile.

## Entry points

- `POST /api/pipeline/run { profileId, tabId? }` (operator JWT).
- MCP tool `fill_pipeline { profileId, tabId? }`.
- Contract: `docs/contracts/fill-pipeline.md`.

## Not yet

- Pressing Next between sections, waiting for the next section, and continuing after OTP.
- The operator side panel for questions (the result lists them today).
- Promoting a workspace plan to other workspaces after review (design note
  `form-understanding-engine.md`, sections 5 and 6).
- Cropped screenshots for one failed box in the repair step.

## Entry points (#466 D5, 13 Dec)

- **Popup Fill.** Extension 5.93.23 and later call `/api/browser-task/pipeline/run`. The older in-page plan (`sequential-kernel-fill.ts`) is the fallback, and it can be forced with `chrome.storage.local.ccFillEngine = 'legacy'`.
- **MCP `fill_pipeline`.** It calls the pipeline directly.
- **MCP `fill` and the OTP continuation.** These run inside a service-worker browser task, so they keep the in-page fill. Calling the pipeline from inside a running task would wait on itself.
