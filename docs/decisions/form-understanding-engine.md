# Understand a form before filling it (roadmap Phase 2B)

Status: proposed, not built. Owner decision needed on the open questions at the end.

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
3. **An AI pass over the whole form** for forms not seen before. It is given headings, labels,
   options and section order, never profile values. It produces a draft model. The existing AI
   mapper sees one field at a time with its section dropped, so it cannot do this today.

A model from rules or AI starts as `draft`. In the popup, the operator sees a short summary before
the first fill, for example "12 sections. We fill: name, father's name, DOB, address. You do:
CAPTCHA, OTP, Submit." It can be corrected there. Operator corrections become a new version,
never an in-place edit.

### 4. Filling: section by section

The kernel runs a loop driven by the model:

1. Fill the fields of every section that is open now, in the model's order (dependencies first).
2. Stop at a gate. Use the existing pause (roadmap 2.3), waiting only on the gate that blocks the
   next section, never on the Submit CAPTCHA.
3. Wait for the next section to unlock. By default **the operator presses Next**; the extension
   watches for the section to become enabled, the same way it watches for an OTP to be entered.
   Then it re-perceives and goes back to step 1.
4. Stop before Submit. The fill never presses Submit, Send OTP, Verify, payment or anything that
   saves to the portal.

Fields already holding a value are not overwritten (as in the 2.3 continuation). The loop has a
round limit and a time limit, and the popup shows which section it is on.

Gates with a trigger change the order. On Bihar, the model puts the mobile number last in its
section, or the popup warns first, so the OTP SMS is not sent before the operator is ready.

### 5. Sharing and safety

- New knowledge is stored per form (a `form_model` record per form key), not in the global
  `form_mappings` document.
- A draft is used only in the workspace that made it. It becomes `active` and shared through the
  existing `svc-learning` promotion: successful fills with no corrections by at least two different
  workspaces. A model can also be confirmed in the owner panel.
- Every model has a version history. The owner can retire any version, which also works as a kill
  switch for that form.
- When no model exists or a model fails, the fill falls back to today's one-pass path.

## Reference tests ("done" for the engine)

**ECI Form 6, new voter** (logged in, test profile):
- State, District and Assembly Constituency are set in order.
- After the operator presses Next, each section fills: first name and surname, gender, the
  relation choice and the relative's name as the father's name, mobile after "Self" is ticked,
  date of birth into the split boxes, and the present address.
- The declaration "mm-yyyy" box and the proof-of-DOB choices are left for the operator.
- The CAPTCHA and Submit are untouched, and no field is filled twice.

**Bihar ServicePlus, Residence Certificate:**
- The fill stops before the mobile number, or warns that typing it sends an OTP.
- It pauses at the OTP overlay. After Validate, the rest fills, leaving the bottom CAPTCHA.
- The second address block (office) is filled from its own section, not from the first.

## Rejected

- **Hand-written adapters per site only.** They don't scale past the first few portals. A hand
  model is still allowed as a seed, using the same `form_model` format.
- **AI on every fill.** Slower, costs money per fill, gives different answers each time, and sends
  page structure out every time. AI runs once per new form, and the result is saved and reviewed.
- **An agent that clicks through the form by itself, Next and Submit included.** Too easy to
  submit or save wrong data on a government portal. The operator presses Next by default (open
  question 1).
- **More label regexes in the one-pass fill.** Form 6 shows the limit: the label alone does not
  say which person or section a field belongs to.

## Open questions

1. May the extension press Next by itself when the model marks it as moving between sections
   only, with nothing saved to the portal? Default in this note: no, the operator presses it.
2. Who reviews shared models: the owner panel only, or trusted operators too?
3. Which AI provider may see page structure (labels and options, no customer data)? The workspace
   key order in `ai-key-manager.ts` applies today.
4. Which forms to seed first after Form 6 and Bihar Residence? Suggested: the Phase 6.1 list.
5. What happens to existing taught maps in `form_mappings`: convert them into draft models, or
   keep them as the fallback until each form has a model?

## Work order

The roadmap has the items (Phase 2B): 2B.0 bug fixes, then perception, model store, rule builder,
section loop, AI drafts, sharing and seeds. Each item is one PR with its contract change in
`docs/contracts/`.
