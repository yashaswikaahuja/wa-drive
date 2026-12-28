# @cybercontrol/backend-forms



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/backend-forms` (library)
- **Department:** backend
- **Depends on:** `packages/backend-core`, `packages/backend-documents`
- **Used by:** `apps/backend`
- **Entry points:** `.`
- **Scripts:** `build`, `test`
<!-- generated:end -->

## Purpose and rules

The form catalog API: `GET /api/forms/search`, `GET /api/forms/:id`, `GET /api/forms/confidence` and `GET /api/forms/readiness/:phone` over the `forms` table (catalog rows edited in the owner panel).

- Search and readiness return `photo_specs`, `signature_specs` and `photo_capture`. `photo_capture` is `'live'` when the portal takes the photo with the camera in its own form (SSC), so there is no photo to upload; otherwise null. It is its own column so editing a spec cannot drop it (`apps/backend/migrations/028_forms_ssc_live_photo.sql`).
- **Readiness reads each person's filed files:** `/forms/readiness/:phone` passes each person's id to
  `deriveProfile` (backend-documents), so readings of files filed under them count, under any key.
