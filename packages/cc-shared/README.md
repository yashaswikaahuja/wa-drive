# @cc/shared

CyberControl shared utilities - DOM utils, LLM client, option match, network idle

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cc/shared` (library)
- **Department:** extension
- **Depends on:** no other workspace packages
- **Used by:** `apps/extension`
- **Entry points:** `.`, `./dom-utils`, `./label-utils`, `./llm-client`, `./option-match`, `./network-idle`, `./select-apply`, `./semantic-aliases`, `./legacy-fill-gate`
- **Scripts:** `typecheck`, `test`, `build`
<!-- generated:end -->

## Purpose and rules

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._
- `getLabel` container rule (live test F32, PAN Protean): when the nearest container (`.row`, `.form-group`, `mat-form-field`, ...) holds more than one control, its first label is not taken. The closest label before the control is used instead, if no other control sits between them and its `for` does not point elsewhere; otherwise the later rules (parent label, preceding sibling, ...) run. Before, PAN's language select got the application-type question from a `div.row` with 16 controls.
