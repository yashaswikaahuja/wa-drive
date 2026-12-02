# @cybercontrol/backend-process



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-process` (library)
- **Department:** backend
- **Depends on:** `packages/backend-core`, `packages/backend-drive`, `packages/backend-documents`
- **Used by:** `apps/backend`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

Image and PDF tools under `/api/process` (all behind the Hub login): Aadhaar layout, passport
sheet, face align, remove.bg, document type, extraction, page corners.

- Nothing here keeps a customer image after the response. The old `GET /debug/last-image` held
  the last face-align image in process memory and returned it to any logged-in user, from any
  cafe; it was removed. To debug a crop, post the image to `/face-align?debug=true`.
- Drive files are read only through the caller's own workspace Drive.
- `POST /extract` first checks that `fileId` is a `drive_files` row of the caller's workspace
  (404 otherwise) and reads the extraction cache by file id **and** workspace. The cache holds
  Aadhaar/PAN fields; before, any logged-in user could read another cafe's by posting its file id.
  Tested in `src/extract-tenant.test.ts`.
