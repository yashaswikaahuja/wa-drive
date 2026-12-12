# @cc/extractor

CyberControl form extractor - DOM scan, fingerprint, correction observer

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cc/extractor` (library)
- **Department:** extension
- **Depends on:** no other workspace packages
- **Used by:** `apps/extension`
- **Entry points:** `.`, `./form-context`, `./scan-standard-fields`, `./scan-mat-widgets`, `./scan-ng-dropdowns`, `./scan-custom-choice`, `./sort-fields-visual`, `./fingerprint-form`, `./correction-observer`, `./extract-form-fields`
- **Scripts:** `typecheck`, `test`, `build`
<!-- generated:end -->

## Purpose and rules

Page perception for the extension: scans inputs, dropdowns and custom widgets, labels them, fingerprints the form and watches operator corrections. Modules are IIFE scripts concatenated into `apps/extension/autofill/extractor-bundle.js` (order in `apps/extension/scripts/build-extractor-bundle.ts`). It reads the page; it does not plan or fill.

- Human gates (#466 F40 F41 F42): a box labelled "Security Code", "verification code" or "enter the word … in the image" (also कैप्चा, सुरक्षा कोड) is `humanGate: captcha`; a plain checkbox whose label declares, certifies, agrees, consents or says "I have verified …" is `humanGate: agree`; `agree` boxes and any box labelled Password / Confirm Password (even `type="text"`) are `fillMode: skip`. The extension never ticks a declaration for the customer; the executor's `CcActionGuard` enforces the same rule on the live element.
- Materialize selects (#466 F61 F62, Kerala HC): the read-only `input.select-dropdown` Materialize draws over a real `<select>` is not emitted (the `<select>` is the field). Section headings never come from an option list (`UL`/`OL`/`SELECT`/`OPTION`, or classes `select-dropdown`, `dropdown-content`, `select-wrapper`, `select2`, `chosen-`, `choices`, `caret`), so a select no longer gets "SelectFemaleMaleTransgender" as its section.
- `upload-rule.ts` (`CcUploadRule`): `parse(text, accept)` turns portal wording such as "JPG, 20 KB - 50 KB, 200 x 230 pixels", "Max 50 KB", "3.5 cm x 4.5 cm" or "अधिकतम 50 केबी" into `{ formats (with `image` for `accept="image/*"`), minKb, maxKb, widthPx, heightPx, widthCm, heightCm, hint }`; `read(el, label)` gathers the label, `aria-describedby`, `title` and up to five parent containers, and stops at a container holding a second file input. `scan-standard-fields` puts the result on `rules.upload` of every file input. Tests: `tests/upload-rule.test.ts`.
- `guessCanonicalKey` gives `dob` only to a box that can hold a date of birth: not a radio or checkbox, not a label with "proof", "document", "certificate" or "possess", and not a `mm-yyyy` box even when its name is `dob` (ECI Form 6, roadmap 2B.0, live test F22). Day / month / year dropdowns stay `dob`. Tests: `tests/scan-standard-fields.test.ts`.
- Page structure (roadmap 2B.1, `docs/decisions/form-understanding-engine.md`): every field carries `disabled` (the control is `:disabled` or `aria-disabled`), `heading` (the nearest section title before it: `h1`-`h6`, `legend`, `role="heading"`, card or panel headers, or a short painted or bold strip such as ECI Form 6's blue section bars; never a label or a block holding controls) and `domIndex` (page order, before `sort-fields-visual` reorders `index` by screen position). An id or name that more than one control shares (hidden inputs not counted) gets the positional `form-field-N` selector instead, so two `#districtCd` selects are two fields. These go to the server in `fill_request` and to MCP `read_form`. Structure only, never values.
- Section titles (roadmap 2B.1b): a painted strip counts as a heading up to 140 characters (ECI Form 6 Section J's title is 134), bold text alone only up to 100. `CcScanStandardFields.nearestHeading(el)` is exported so `CcClickControl` gives buttons the same section title as the fields.
- A Yes/No choice (options only yes/no/हाँ/नहीं) never gets an address key (`state`, `district`, `sub_division`, `block`, `village`, `ward`) or a later key: e-Shram's "Employees' State Insurance Corporation (ESIC)" radio was keyed `state` (live test F5). A real State radio or dropdown keeps `state`.
- Masked ID boxes (live test F19, e-Shram e-KYC): a `type=password` input with its own id or name whose id, name, aria-label, placeholder or label says Aadhaar, UID or VID (and nothing says password, PIN, login or security) is scanned as a `text` field with an empty `value`. Every other password input is still skipped (`isMaskedIdBox`).
- Select2 (live tests F34, F35, PAN Protean): the hidden native `select.select2-hidden-accessible` is visually present when the Select2 box after it is (`form-context.ts`), so it keeps its question, its options and `fillMode: fill`. `scan-ng-dropdowns` no longer captures the Select2 `role=combobox` box as a second field; that box is named by its current answer (`aria-labelledby` points at the rendered selection), which saved the chosen option as the field's label.
