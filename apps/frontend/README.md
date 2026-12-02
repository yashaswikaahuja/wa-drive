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
