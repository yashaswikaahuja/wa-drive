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
   relation (`identity`, `slice`, `first_n`, `last_n`, `date_part`, `date`, `name_part`,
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

## What the AI sees

Page title and host; for each box its label, type, section heading, options (25 at most), max
length, placeholder and locked state; the names of the profile keys with the shape of each value
("12 digits", "date", "2 words", "email"), never the value; keys that look like passwords, OTPs,
PINs or card data are left out. With `PIPELINE_VISION_MODEL` set, a screenshot of the visible
form is added. The screenshot is taken before this run types anything, but it shows whatever the
operator already typed, so vision is off unless that variable is set.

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
