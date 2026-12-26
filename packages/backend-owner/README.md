# @cybercontrol/backend-owner



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-owner` (library)
- **Department:** backend
- **Depends on:** `packages/backend-address`, `packages/backend-core`, `packages/backend-documents`, `packages/backend-operations`
- **Used by:** `apps/backend`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

_Not written yet. Describe what this package owns, what it must not do, and how it talks to its neighbours. Update this file in the same change as the code._

- **Owner API only:** mounted on the separate owner listener behind `tailnetOnly` + `requireOwner`
  (`src/gate.ts`), never on the public app.
- **Forms catalog** (`src/forms.ts`): `PATCH /owner/forms/:id` accepts `photo_capture` (`'live'` or
  null only; anything else is a 400). It marks forms whose portal takes the photo live (SSC).
- **SQL takes values as parameters.** `PATCH /owner/ai-settings` merges the changed fields into
  `workspaces.settings.ai` with one statement and `$1::jsonb`. It used to splice the values into the
  SQL text, so a quote in a key or model name became SQL. Masked keys (`••••…`) mean "unchanged";
  non-string values are ignored. Tested in `src/ai-settings.test.ts`.
- **Document field lists** (`PUT /owner/document-extract-maps`): the seed-type lists sent are
  merged into each workspace's `settings.ai.documentExtractMaps`. It used to replace the whole
  object, which deleted every cafe's learned types.
- **Drive linked** in the workspace list is false when the sign-in was revoked by Google
  (`drive_revoked_at` in `workspace_secrets`, see backend-drive), not only when no token exists.
