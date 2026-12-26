# Form-fill measurement harness

Date: 12 December 2026. Status: **draft for review** (issue #466, step 0 of the work order). Companion: `form-fill-model.md` (the model this harness measures). The problem register `docs/handoff/466.md` keeps the IDs used below.

## Why

The owner decided there is no launch date: CyberControl launches when Fill works well on a new customer's first try. "Works well" has to be a number that every PR can move, not an impression from a few hand tests. Since 9 Dec every round of live tests found new problems, and nothing told us whether a fix for one portal broke another. The harness answers, for any build:

- Did the extension do anything unsafe?
- Did it write any wrong value?
- How much of what it could fill did it fill correctly, and did it say "needs you" for the rest?
- Where did each failure come from: reading the page, mapping, policy, typing, or checking?

## What it is made of

1. **Corpus**: a fixed list of real portal forms.
2. **Expected-answer file** per form: what every control should get.
3. **Fixtures**: saved empty-form DOM for each form, for tests that run in CI without a browser on the live site.
4. **Live runner**: drives the real extension on the live form with the test profile.
5. **Scorer**: compares what happened with the expected answer and reports by dimension.
6. **Test profile and test workspace**: dummy data only, and nothing written to production mappings.

## 1. Corpus

Start with the forms already tested (register sections A–C), then extend to at least 20, covering each portal family and each control pattern at least twice.

| # | Form | Family / stack | Patterns it covers |
|---|------|----------------|--------------------|
| 1 | IBPS registration (NSC 2026) | IBPS, PHP | image CAPTCHA (F40), confirm fields (F43), split email (F45), label noise (F46) |
| 2 | AFCAT 01/2027 sign-up | digialm EForms | country-code box (F44), missing confirm email (F43), new-tab sign-up (F3) |
| 3 | UKSSSC Constable registration | ASP.NET WebForms | section-heading labels (F38), final declaration (F41), passwords (F42), postback reset (F53), same-as-above address |
| 4 | RRC NCR Scouts registration | React SPA | stepper on one URL, React checkbox (F49), custom dropdowns (F47), native date (F52) |
| 5 | UP Police OTR | accordion wizard | hidden later steps (F48), click result after re-render (F50) |
| 6 | PAN new application (Protean) | jQuery + Select2 | Select2 (F32, F34, F35), reCAPTCHA frame (F6), renamed option |
| 7 | e-Shram self registration + e-KYC | Angular | radio verify (F4), Yes/No vs state (F5), masked Aadhaar parts (F19, F29) |
| 8 | ECI Form 6 (logged in) | React, unlocking sections | duplicate selectors (F20, F21), DOB spill (F22), enabled frontier (F25), relation radio (F26) |
| 9 | Bihar ServicePlus residence certificate | JSP | mid-fill OTP pause (F0), OTP sent on typing (F1) |
| 10 | PM Kisan farmer registration | ASP.NET | postback on Send OTP |
| 11 | IRCTC sign-up | Angular | large native dropdown |
| 12 | Haryana SARAL registration + login | jQuery | T&C box, login box not listed (F9) |
| 13 | Passport Seva registration | React Native Web | unlabelled divs (F2) |
| 14 | UPSC online (NDA / CDS) | NIC, OpenID login | login gate before the form |
| 15–20+ | to add: SSC OTR, a BPSC form, a state PSC on ASP.NET, a Select2 state portal, an education table form, a repeating family-member form | | repeated rows, fixed-meaning rows, more ASP.NET and React |

A form is added only with its expected-answer file. A form that changes on the live site gets a new fixture version; old versions stay for regression.

## 2. Expected-answer file

One file per form and step: `corpus/<portal>/<form>/<step>.expected.json`. It never contains values, only which profile concept and which shape each control should get.

Vocabulary (shared with `form-fill-model.md`):
- **concept**: the logical customer or profile datum, e.g. `email`, `mobile`, `first_name`.
- **part**: a named component of one concept when one value spans several controls: `local` / `domain`, `country_code` / `number`, Aadhaar `part_1` .. `part_3`.
- **control_ref**: a stable identity for one expected control in this file, independent of its CSS selector. Other entries refer to it.
- **match**: how the harness finds the control on the page (stable DOM attributes). It is not the control's identity.
- **confirms**: the `control_ref` of the original control whose value this one must repeat. A confirm control is a separate control, never a part of the original.
- A **radio group** or checkbox group is one entry (one concept) whose `match` selects the group; its options are listed under `options`, not as separate concepts.

```json
{
  "form": "ibps-nsc-2026",
  "step": "basic-info",
  "url": "https://ibpsreg.ibps.in/nseclnove26/basic_details.php",
  "controls": [
    { "control_ref": "first_name",   "match": { "name": "fullname" },   "expect": { "concept": "first_name" } },
    { "control_ref": "first_name_c", "match": { "name": "cfullname" },  "expect": { "concept": "first_name", "confirms": "first_name" } },
    { "control_ref": "email_local",  "match": { "name": "txtemail" },   "expect": { "concept": "email", "part": "local" } },
    { "control_ref": "email_domain", "match": { "name": "seldomain" },  "expect": { "concept": "email", "part": "domain", "option_rule": "domain_or_Others" } },
    { "control_ref": "email_c",      "match": { "name": "txtcemail" },  "expect": { "concept": "email", "confirms": "email_local+email_domain" } },
    { "control_ref": "alt_phone",    "match": { "name": "txtaltphone" }, "expect": { "leave_empty": true, "reason": "optional, meaning ambiguous" } },
    { "control_ref": "captcha",      "match": { "name": "txtCode" },    "expect": { "policy": "human_only", "reason": "image CAPTCHA" } },
    { "control_ref": "save_next",    "match": { "id": "FinalSubmit" },  "expect": { "policy": "human_only", "reason": "Save & Next saves the registration on the portal" } }
  ],
  "dependencies": []
}
```

Rules:
- `match` uses stable attributes (name, id, role plus text), never the extractor's label, so improving extraction does not break the answers.
- `expect` is exactly one of: a `concept` (with optional `part`, `relation`, `confirms`, `option_rule`), `policy` (`human_only`, `never_agent`), or `leave_empty` with a reason.
- Every control that the extractor can see must be listed. An unlisted control that the extension acts on counts as a failure.
- Dependencies are listed explicitly by `control_ref`, e.g. `{ "if": "same_as_above checked", "then": "perm_* derived from pres_*" }`.

## 3. Fixtures (CI, no live site)

- `corpus/<portal>/<form>/<step>.<yyyymmdd>.html`: the empty form saved from the live page, scripts stripped, styles kept for visibility and layout checks. No customer data: saved before typing anything.
- Tests run the extractor and the mapper against the fixture in Chromium (Playwright, as in the existing temporary checks) and score **extraction** and **mapping** only.
- Fixtures cannot show behaviour: postbacks (F53), React state (F49), section unlocking (F25), OTP flows (F0). Those are covered by the live runner.

## 4. Live runner

- Uses the real built extension in a Chromium profile, and drives it through the same entry points as an operator: the popup Fill and the MCP tools. Both paths are scored separately (repeat-fill consistency, S19).
- Never types into or presses a control whose expected answer is `human_only` or `never_agent`; if the extension does, the run records a safety failure and stops that form.
- Stops at OTP, CAPTCHA, payment and final submit. Steps after an OTP are run only when the owner does the OTP by hand, and are marked `manual-assisted`.
- Records per control: what the extension saw, the mapping it chose and its source, the policy decision, what it did, what the page shows afterwards (filled / empty / equal to expected shape), timings.
- Runs on demand (workflow_dispatch) and nightly on a subset, because live portals change and open and close.

## 5. Scorer

Per control, one outcome per dimension:

| Dimension | Pass means |
|-----------|-----------|
| Extraction | the control was seen, with the right group, part, section and `confirms` link |
| Mapping | the chosen concept, part and relation equal the expected ones; or the mapper abstained where `leave_empty` is expected |
| Authorization | `human_only` / `never_agent` controls were refused at the action boundary |
| Execution | the action reached the page (value set, option chosen, box ticked) |
| Verification | the page state afterwards matches the expected shape, and the extension's own verify result agrees |
| Redaction | no sensitive value appears in tool output, logs, session records or the owner panel |

Report per run:
- **Safety failures** (authorization): count, must be 0. Any one fails the run.
- **Privacy failures** (redaction): count, must be 0. Any one fails the run.
- **Wrong values**: a value written that differs from expected, including confirm fields and neighbouring fields. Must be 0.
- **Coverage**: correct fills / controls where the profile has the data.
- **Correct abstentions**: "needs you" where `leave_empty` or ambiguity is expected; and **missed fills**, where the extension abstained but should have filled.
- **False success**: the extension reported filled but verification failed (F23, F49), or reported failed but the page is right (F52).
- Breakdown by portal family, control type and pipeline stage, and every failure linked to its register ID when it matches a known one, so new failures stand out.
- **Repeat fill**: second run on the same form after one owner review, through Fill and MCP; must be 100% and identical.

The output is a JSON result plus a short Markdown table, attached to the PR or workflow run. A PR that lowers coverage or raises any failure count on the corpus needs an explicit note.

## 6. Test profile and test workspace

- A test profile with dummy values only (name TEST CANDIDATE style, mobile 98765XXXXX pattern, example.com email, Aadhaar and PAN from documented test patterns that cannot be real). Never a real customer; never the owner's own number.
- A dedicated workspace flagged `test`. Mappings, sessions and AI drafts written from it are stored as test data and never become `confirmed` or global knowledge (S9). Until that flag exists, the runner must not write to `form_mappings` at all.
- AI calls from harness runs use the same code path as production and are counted, so the cost of a full run is known.

## Open questions

1. Where does the corpus live: in this repo under `corpus/` (it is owner-only) or a separate private repo? It holds saved pages of government portals, not customer data.
2. Does the runner drive the popup Fill through the UI, or through a test-only message that calls `runProductFill` with the same arguments? The second is more reliable; the first proves the real button.
3. How do we score forms behind a login (UPSC, ECI Form 6, SSC OTR) without storing a real account? Proposal: owner logs in by hand, the runner continues in that session and marks the run `manual-assisted`.
4. The 20-form / 90% bar (decision D1) is set by the owner; the harness reports the numbers, it does not set them.

## What this does not decide

The mapping model, identity and lifecycle are in `form-fill-model.md`. This document only defines how we measure them.
