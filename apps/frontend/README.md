# cybercontrol-frontend



<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `cybercontrol-frontend` (app)
- **Department:** frontend
- **Depends on:** `packages/media-tools`, `packages/media-viewer`
- **Used by:** nothing in this repo
- **Scripts:** `dev`, `build`, `typecheck`, `test`
- **Source folders:** `src/features/`, `src/lib/`, `src/shared/`
<!-- generated:end -->

## Purpose and rules

Only parts documented so far:

- **Profile village field** (`src/features/customers/village-field/`): while the operator types a
  village, LGD villages, hamlets and towns (with PIN) are suggested (`GET /api/address/villages`),
  nearest to the cafe first, with an approximate distance ("~40 km") when the server sends one. Picking one offers
  sub-district, block, sub-division (Bihar), district and state from LGD, and post office and police station that other
  operators saved (`POST /api/address/resolve`), as ticked rows confirmed before saving. Values that
  differ from the profile are ticked and shown as replacing it; only learned values still in doubt
  start unticked. Test: `e2e/village-field.spec.ts`. Contract: `docs/contracts/address-api.md`.
- **Form Directory upload specs** (`src/features/forms/FormDirectory.tsx`): a form with `photo_capture: 'live'` (from `forms.photo_capture`; SSC captures the photo with the camera inside its own application) shows a "Photo: taken live in the form" card (`data-live-photo`) instead of a photo spec, and no "Prepare Photo" action. Otherwise "Prepare Photo" appears only when the form has a photo spec. Data: `apps/backend/migrations/028_forms_ssc_live_photo.sql`. Test: `e2e/form-directory-live-photo.spec.ts`.
- **Document conflicts** (`src/features/customers/DocumentConflicts.tsx`, on the customer page above
  Form readiness): lists fields where the person's documents disagree (name, father's name, mother's
  name, DOB) with the documents behind each value, from `GET /customers/persons/:id/conflicts`. Nothing
  shows when they agree. After an upload on the page it re-checks (5 s, then every 10 s) while the
  route's `pending` is above 0, for up to 15 minutes; a server without `pending` gets 4 checks. If
  extraction is still pending then, a "still being read" note (`data-doc-conflicts-reading`) says the
  new document is not compared yet. Uploads from the page send the person's
  `personId`, so the file is filed under that person and its values count for their conflicts.
  A failed lookup shows "Could not check…" (`data-doc-conflicts-unavailable`), or keeps the last
  list with a "may be out of date" note, so it never looks like the documents agree. Test hooks `data-doc-conflicts`, `data-conflict-field`. Test:
  `e2e/customer-document-conflicts.spec.ts`. Contract: `docs/contracts/person-document-conflicts.md`.
- **Address level labels** (`src/shared/profileSchema.ts`): `sub_district` is shown as
  "Circle (Anchal) / Tehsil" and `sub_division` as "Sub-Division (Anumandal)", because they are
  different levels (Neemchak Bathani sub-division holds Muhra circle). The keys are unchanged.
- **Connect Google Drive** (`src/features/settings/Settings.tsx`, admins only): the click opens an
  empty popup, asks the API for a signed consent URL (`POST /api/drive/auth-url`), then points the
  popup at Google. The page listens for `DRIVE_CONNECTED` from the API origin only and also polls
  `/drive/status`. While an older API without `/drive/auth-url` is still running (404), it falls
  back to the old `/api/drive/auth?workspace=` URL.
- **Socket.IO** (`WhatsApp.tsx`, `jobs/JobDetail.tsx`): connect with
  `auth: (cb) => cb({ token })`, read from the auth store on every reconnect. The API refuses
  sockets without a Hub login and only sends the cafe's own events. Do not put the token in
  `query`: URLs end up in proxy logs.
- **Receiving cards** (`WhatsApp.tsx`, `IncomingCard`): `whatsapp_file_status` shows a
  "Downloading…" card with a spinner in the customer's chat (and "Receiving N files…" in the chat
  list) as soon as the WhatsApp worker has the file, with WhatsApp's own preview (`thumb`)
  blurred under a spinner. The stored message keeps that blurred preview until its real
  thumbnail has loaded (`LazyThumbnail` `preview`, `PdfThumb` `onReady`). The card is keyed by `fileName`. It goes away
  when `new_whatsapp_file` or the inbox list brings that file, turns into "Could not receive"
  after 4 minutes, and is dropped after 15. Contract:
  [`docs/contracts/whatsapp-file-status.md`](../../docs/contracts/whatsapp-file-status.md).
- **Per-person folders** (`src/features/files/FileManager.tsx`, dialogs in
  `PersonFolderDialogs.tsx`): a customer phone with people (from `/customers/households`) opens on
  one folder per person plus "Unsorted" (files with no person); a phone without people shows its
  files as before. Up/Back go one level up. Inside a person: Rename and Merge into…; files move
  with right-click or the selection bar's "Move to…", and an upload inside a person folder is
  filed there. Keyboard shortcuts stay off at the person-folder level, where no file is on screen.
  Test: `e2e/file-manager-person-folders.spec.ts`. Contract:
  [`docs/contracts/person-folders.md`](../../docs/contracts/person-folders.md).
- **Member chips** (`WhatsApp.tsx`): a chat whose phone has people shows chips under the header:
  All, one per person and Unsorted, each with its file count. A chip filters the chat to that
  person's files. Selected files move to a person with the selection bar's **Move** (same dialog
  as the File Manager; `src/features/files/people.ts` loads people and calls the move route). A
  chat without people looks as before. Test: `e2e/whatsapp-member-chips.spec.ts`.
