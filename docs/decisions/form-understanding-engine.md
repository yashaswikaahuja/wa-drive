# Understand a form before filling it (roadmap Phase 2B)

Status: accepted (owner decisions of 9 December 2026 at the end). Not built.

## Problem

Today a fill takes one snapshot of the page and gives every field a key from its own label
(`guessCanonicalKey`, taught maps, AI for the rest). Then it types everything in one pass,
with at most one re-plan for new fields. It never works out how the form is meant to be filled.

The live test of 9 December 2026 (10 sites) showed where that breaks. The clearest case is
ECI Form 6 (new voter), where only State was really set:

| What the form needs | What happened |
|---|---|
| Sections A to L unlock one at a time: B opens when A is complete and Next is enabled. | Every field after Section A was disabled at fill time, so all of them were skipped. |
| Section A District and Present Address District are different fields that share `#districtCd`. | The disabled second copy deleted the planned value of the first. District never filled, so Section A never completed. |
| "b.Name" under "Name of any one of the relatives" is the father's name. | It got the key `name` (the applicant's own name). |
| The relation question (Father / Mother / ... / Third Gender) is not gender. | It got the key `gender` from one option's text. |
| "mm-yyyy" in the declaration means "resident since", and "proof of date of birth" is a document choice. | All of them got `dob`. The declaration box was given the date of birth. |
| Mobile is enabled only after its "Self" checkbox is ticked. | Mobile was skipped as disabled. |
| The CAPTCHA at the end belongs to Submit. | The pause watcher armed on it and would never fire while sections unlock. |

Other sites showed the same gap in smaller ways. Bihar ServicePlus sends an OTP the moment the
mobile number is typed. e-Shram's ESIC question got the key `state` from "Employees' State
Insurance". PAN's first and last name boxes got no key, because there is no first-name rule.

Some of these are plain bugs and are fixed first (item 2B.0). Fixing them does not teach the
fill the order, unlock rules, section meaning, formats or gate roles of a form.

## What exists today

Pieces exist, but nothing connects them and the live fill uses almost none of them:

- **`svc-knowledge`** has versioned records with scopes from one form up to global (`knowledge_records`).
  Its `portal_definition`, `fill_rule` and `validation_rule` kinds have no reader at fill time.
- **`svc-learning`** can promote a record from one form to a portal, and on to every workspace,
  after enough fills by different operators.
- **`svc-fill-planner`** has a dependency sorter (`resolveFillOrder`). Its slot for edges from
  knowledge is always passed `[]`.
- **ActionPlan v3** (`architecture/action-plan.schema.json`) has a click action (`activate`),
  post-checks and plan replacement (`supersedes_plan_id`). The live path does not use it.
- **`svc-runtime`** has form fingerprinting (`computeFormKey`) and multi-page tracking
  (`startWorkflow`, `page_complete`). Nothing calls them.
- **`architecture/navigation-understanding.yml` and `page-ir.yml`** describe section nodes and
  wizards as perception contracts. They are not built.
- **The extension** sends a flat list of fields, sorted by screen position. Sections are only
  `office` and `address`, picked by keyword. Disabled state, headings, buttons and Next state are
  not sent. Selectors are not checked for uniqueness.
- **Taught maps** live in one global document (`form_mappings` in `ext_kv_store`). Every
  workspace reads it, and any workspace's fill sync can change it. Only `manual` and `confirmed`
  entries are locked. A save replaces the whole document, so two saves at the same time can lose one.

## Decision

Add a **form model**: what the fill knows about one form before it types anything. It is built
once per form, stored on the server, reviewed, shared across cafes, and drives a fill that goes
section by section.

The extension stays eyes and hands. It perceives more and executes steps. Building and choosing
the model happens on the server.

### 1. The form model

It is stored as a new knowledge record kind, `form_model`, scoped `portal_form`. It is keyed by
hostname, URL path and a structural fingerprint (`computeFormKey`). `portal_definition` stays the
portal-wide record: site behaviours and cascade timing.

```yaml
form_model:
  form_key, hostname, url_pattern, title
  version, status: draft | active | retired
  source: rules | ai | operator
  sections:                    # in the order the form expects
    - id, heading, order
      unlock:                  # when this section can be filled
        kind: open | after_section | button_enabled | control_checked
        requires: [section ids]
        button: { text, locators }          # e.g. "Next"; pressed by the operator by default
        control: { field_ref, value }       # e.g. "Self" checkbox enables mobile
      fields:
        - field_ref:           # unique identity: section id + ordinal + locators
          role:                # profile key (father_name, dob, ...) or none / operator_only
          context: "Name of any one of the relatives"   # the heading the role came from
          format: { kind: date_split | date | month_year | digits | text, parts, pattern }
          depends_on: [field_ref]           # state -> district -> constituency
          fill: auto | operator | never
  gates:
    - field_ref, kind: otp | captcha | consent
      triggered_by: { field_ref } | { button }  # Bihar: OTP sent when mobile is typed
      blocks: section id | submit
  flow:
    submit: { text, locators }              # never pressed by the extension
    stop_before: submit
```

A field is identified by section, position and locators, not by one CSS selector. Two
`#districtCd` boxes in different sections are two fields.

### 2. Perception: what the extension sends (contract change)

The `fill_request` and `read_form` payloads gain:

- **A page tree:**
  - section containers: headings, `fieldset`/`legend`, cards, accordion and stepper panels, `aria-labelledby`
  - DOM order, kept next to the visual order
  - for each field: its section and nearby heading text
- **Control state:** enabled or disabled, read-only, required, inside an overlay or modal, and frame id.
- **Buttons:** with text, locators and enabled state (Next, Continue, Verify, Send OTP, Submit, Preview).
- **Unique field identity:** a selector that matches exactly one element (scoped by section or
  ordinal when the id or name repeats), plus `fieldId`.
- **Labels for unlabelled controls:** text in nearby sibling elements and visual proximity. This
  is what Passport Seva needs: React Native Web inputs have no id, name or label.

Values are never sent. The model needs structure only. Profile values stay where they are today.

### 3. Understanding: how a model is made

The server tries these in order and stops at the first that gives a model:

1. **An active saved model** for this form key.
2. **Rules on the page tree.** General patterns, not per-site code:
   - steppers: disabled sections plus a Next button
   - dates split into dd / mm / yyyy
   - "checkbox enables control"
   - a section heading that names a relative, which changes the role of "Name" and "Surname"
   - format words: "mm-yyyy", "proof of", "if any"
   - first name / surname keys
   - role checks by type: a Yes/No radio is never `state`; a relation question is never `gender`
3. **An AI pass over the whole form** for forms not seen before. Any configured provider may be
   used (the workspace key order in `ai-key-manager.ts`). It is given headings, labels, options
   and section order, never profile values. It produces a draft model. The existing AI mapper
   sees one field at a time with its section dropped, so it cannot do this today.
4. **An MCP client building the model in context.** MCP tools let an AI client read the page
   tree, load the current model and propose a draft (`read_page_tree`, `get_form_model`,
   `propose_form_model`). The client works with the live page in front of it, and its draft goes
   through the same review as any other. Profile values are never part of these tools.

A model from rules or AI starts as `draft`. In the popup, the operator sees a short summary before
the first fill, for example "12 sections. We fill: name, father's name, DOB, address. You do:
CAPTCHA, OTP, Submit." It can be corrected there. Operator corrections become a new version,
never an in-place edit.

### 4. Filling: section by section

The kernel runs a loop driven by the model:

1. Fill the fields of every section that is open now, in the model's order (dependencies first).
2. Stop at a gate. Use the existing pause (roadmap 2.3), waiting only on the gate that blocks the
   next section, never on the Submit CAPTCHA.
3. Wait for the next section to unlock. **The extension may press Next by itself** (owner
   decision, 9 December 2026), with these limits:
   - The model marks the button `advance_only`: it only moves between sections of the same form.
     The operator sees this in the popup summary the first time the model is used.
   - Only buttons whose text means "next" or "continue" (Next, Continue, आगे, अगला) qualify. Any
     button that saves, previews, verifies, sends a code or submits never does.
   - After the press, if the page navigates, shows a validation error, or the next section does
     not unlock within 10 seconds, the loop stops and tells the operator what is on screen.
   - The model can set `advance: operator` for a form whose Next also saves to the portal. Then
     the extension waits for the operator to press it, the same way it waits for an OTP.

   Then it re-perceives and goes back to step 1.
4. Stop before Submit. The fill never presses Submit, Send OTP, Verify, Save, Preview, payment
   or anything that saves to the portal.

Fields already holding a value are not overwritten (as in the 2.3 continuation). The loop has a
round limit and a time limit, and the popup shows which section it is on.

Gates with a trigger change the order. On Bihar, the model puts the mobile number last in its
section, or the popup warns first, so the OTP SMS is not sent before the operator is ready.

### 5. Sharing and safety

- New knowledge is stored per form (a `form_model` record per form key), not in the global
  `form_mappings` document.
- A draft is used only in the workspace that made it. It becomes `active` and shared through the
  existing `svc-learning` promotion: successful fills with no corrections by at least two different
  workspaces. It can also be confirmed by the people who review taught maps today (the mappings
  admin page and the owner panel). Who reviews may be widened later.
- Every model has a version history. The owner can retire any version, which also works as a kill
  switch for that form.
- When no model exists or a model fails, the fill falls back to today's one-pass path.

### 6. Existing taught maps

- They stay as the fallback. They are not converted in bulk: they have no sections, unlock rules
  or formats, and a bulk conversion would change forms that fill correctly today.
- A form is converted when it first gets a model. Its taught maps become the model's field roles,
  marked `source: taught`. From then on the model wins for that form.
- The global document is split into one row per form key, and each entry records the workspace
  that wrote it. This removes the lost-update risk of whole-document saves, and it lets a bad
  entry from one cafe be traced and undone.

## Reference tests ("done" for the engine)

**ECI Form 6, new voter** (logged in, test profile):
- State, District and Assembly Constituency are set in order.
- The extension presses Next, and each section fills: first name and surname, gender, the
  relation choice and the relative's name as the father's name, mobile after "Self" is ticked,
  date of birth into the split boxes, and the present address.
- The declaration "mm-yyyy" box and the proof-of-DOB choices are left for the operator.
- The CAPTCHA and Submit are untouched, and no field is filled twice.

**Bihar ServicePlus, Residence Certificate:**
- The fill stops before the mobile number, or warns that typing it sends an OTP.
- It pauses at the OTP overlay. After Validate, the rest fills, leaving the bottom CAPTCHA.
- The second address block (office) is filled from its own section, not from the first.

## Addendum (11 December 2026): the AI maps the whole form, from the page structure and the screen

### Why

The owner's point after the e-Shram e-KYC test: a person looks at a form and sees at once what
each box wants. The profile holds the Aadhaar as one 12-digit value; e-Shram asks for it in three
4-digit boxes. A rule in the extension (#459, `split-parts`) now splits a number over boxes whose
max lengths add up, but rules like that do not carry to the next portal. The understanding has to
come from an AI that sees the form the way the operator does, once per form, and be saved.

What the owner panel's Mappings page showed on 11 December 2026:

- Each field already has a **source** (profile key) and a **relation** (`identity`, `first_n`,
  `last_n`, `date_part`, `name_part`, `email_local`, `per_application`, `unknown`), editable under
  Edit; choice fields have Rules (match field, constant, condition, skip).
- The AI mapper (`svc-ai-mapper`) picks only the profile key, one field at a time, from the label.
  It never sets a relation and never sees the screen. e-KYC "Aadhaar Number (Part 1)" and
  "(Part 2)" are `aadhaar_number` with relation `unknown`; Part 3 is not mapped.
- There is no relation for "a piece of a value", so the right answer cannot be stored today.
- Test fills write straight into the one global mapping every cafe uses ("5 fills" on the PAN
  form include test runs). Wrong labels learned in a test were saved: the PAN application-type
  dropdown is stored under its chosen answer ("New PAN - Form No. 93 (Indian Citizen)"), twice
  (custom wrapper and real select); the language dropdown is stored as "Select PAN Application
  Type"; Category is stored as skip and hidden.
- The same form appears more than once in the list (PAN, e-KYC, Self Registration).

### Decisions proposed

1. **Inputs to the AI pass (section 3, step 3).** The page tree from perception v2 (sections,
   headings, labels, options, enabled state, buttons, DOM order) **plus screenshots of the empty
   form**, one per section or screen. Screenshots are taken before anything is filled, so they show
   no customer data. Profile values are never sent; only the list of profile keys the workspace
   can fill.
2. **Output: a role and a relation for every box.** For each field: profile key (or `operator`,
   `skip`, `constant`), relation, and the group it belongs to. New relation
   `{ kind: 'slice', start, length }` on the digits or characters of the value with spaces and
   dashes removed ("Aadhaar, characters 5 to 8"). A group records that boxes belong together
   ("these three boxes are one Aadhaar number"), so the planner can check the parts add up.
3. **The fill follows the model.** The server applies the relation and sends each box its own
   value. The extension does not split or guess. Its only rule stays: a value longer than the
   box's max length is never typed and is reported `too_long`. The `split-parts` rule from #459 is
   removed once the server sends `slice` values.
4. **Labels are the question, never the answer.** A control is saved once, under its question
   text, with its options. A custom dropdown and the native select behind it are one control.
5. **Drafts, not live edits.** An AI result, and anything learned from a fill, is a `draft` used
   only in its own workspace until it is confirmed in the owner panel or by clean fills in two
   workspaces (section 5). Test fills never change the shared mapping.
6. **The owner panel shows and corrects it.** Each field row shows the relation including
   `slice(5–8)`; the form view shows the AI's screenshot next to the field list so the reviewer
   sees what the AI saw. Confirming promotes the draft. Duplicate forms are merged into one row per
   form key (section 6).
7. **Cost.** One AI pass per new form (or per new version of a form), not per fill. The saved
   model serves every later fill in every cafe.

### Open questions for the owner

- **When:** before the 1 January store launch, or the first work after it? The extension part
  (send screenshots of the empty form with the page tree) is small; most of the work is on the
  server and ships without a store review.
- **The `split-parts` rule:** keep it in the extension until the server sends `slice` values, or
  remove it now (e-Shram's Aadhaar boxes are then left to the operator)?
- **Existing wrong rows:** fix or delete the wrong PAN rows in the owner panel now, or leave them
  until the draft step exists?

## Rejected

- **Hand-written adapters per site only.** They don't scale past the first few portals. A hand
  model is still allowed as a seed, using the same `form_model` format.
- **AI on every fill.** Slower, costs money per fill, gives different answers each time, and sends
  page structure out every time. AI runs once per new form, and the result is saved and reviewed.
- **An agent that clicks through the form by itself, Submit included.** Too easy to submit or save
  wrong data on a government portal. Only `advance_only` Next buttons are pressed (section 4).
- **More label regexes in the one-pass fill.** Form 6 shows the limit: the label alone does not
  say which person or section a field belongs to.

## Owner decisions (9 December 2026)

1. **Next:** the extension may press Next by itself, within the limits in section 4.
2. **Review:** shared models are reviewed by the people who review taught maps today. This may be
   widened later.
3. **AI:** any configured provider may see page structure (labels, options, headings; no customer
   data). Model building will also be offered as MCP tools, so an AI client builds models in the
   context of the live page.
4. **Seeds:** every form operators use, starting with the two reference forms, the other forms in
   the live test, and the Phase 6.1 list.
5. **Existing taught maps:** kept as the fallback and converted per form when that form gets a
   model; the global document is split into one row per form (section 6).

## Work order

The roadmap has the items (Phase 2B): 2B.0 bug fixes, then perception, model store, rule builder,
section loop, AI drafts, sharing and seeds. Each item is one PR with its contract change in
`docs/contracts/`.
