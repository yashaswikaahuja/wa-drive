# @cc/mapper

CyberControl field mapper - fuzzy match, rule engine wiring, AI match (TypeScript)

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cc/mapper` (library)
- **Department:** extension
- **Depends on:** `packages/cc-mapper-core`
- **Used by:** `apps/extension`
- **Entry points:** `.`, `./field-aliases`, `./resolve-choice`, `./decide-conditional`, `./match-special-fields`, `./match-profile-fields`, `./fuzzy-post-passes`, `./fuzzy-match`, `./ai-match`, `./inject`
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

Only parts documented so far:

- **Address levels** (`src/field-aliases.ts`, `src/match-profile-fields.ts`). The profile keeps
  `sub_division` (anumandal, e.g. Neemchak Bathani), `sub_district` (LGD sub-district: the anchal or
  circle in Bihar, the tehsil or taluk elsewhere, e.g. Muhra) and `block` (prakhand, e.g. Mohra)
  apart. Anchal, Tehsil, Taluka and Sub District fields take `sub_district`; a profile without one
  falls back to `block` for Tehsil and Taluka. A label that names the block ("Block / Tehsil")
  takes `block`. Anchal is never filled with the sub-division. A field the extractor calls
  `circle` is the office to apply to and is never filled from the profile.
