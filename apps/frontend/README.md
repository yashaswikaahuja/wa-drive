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

- **Settings -> AI apps in the Hub** (`src/features/settings/AiAppsCard.tsx`, ADR-0015): the three workspace switches for the Hub tools AI apps use through the CyberControl MCP server (admins change them), review requests to approve, deny or end (the requester or an admin), and recent AI activity. A request with `file_changes` reads "asks to make changes: set document types and tags, read files again, move files, add, edit, rename and merge people, delete an empty person, add jobs and change their status, make Print Doc PDFs" (`requestText`): it is approval to write, not data. A request with `customer_messages` reads "asks to message customers on WhatsApp: send texts to the cafe's customers and send each customer their own files" (also not data). API `/api/ai-apps` (`docs/contracts/operator-mcp.md`). Refreshes every 15 s while open; shows "Not available yet" when the server has no such API.
- **No framing by other sites** (`vercel.json`, `nginx.conf`): every page is sent with `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`. Another site can't embed the Hub, so it can't embed Settings, where the AI-app approvals are; the extension's browser tools also refuse Settings (`packages/cc-wss`, #567).

Only parts documented so far:

- **Field text** (`src/shared/fieldText.ts`): `fieldText(field)` gives an extracted field's text
  (or a plain string or number), else ''. Use it for any value sent as a person's name: the
  WhatsApp review sent the whole name field when its value was empty, and the server stored the
  person as "[object Object]" (Dec 2026).

- **Shared UI styles** (`src/shared/ui.css`, loaded once in `main.tsx` after `globals.css`): the one
  set of controls every page uses: `hub-card`, `hub-muted`, `hub-ink`, `hub-accent`, `hub-eyebrow`,
  `hub-link`, `hub-skel`, `hub-btn` (`sm`, `lg`, `icon`, `block`, `primary`, `wa`, `danger` = red
  text, `destructive` = filled red, `soft`, `ghost`), `hub-input`, `hub-label`, `hub-error`,
  `hub-seg` (`block`), `hub-chip` (`aria-pressed` or `aria-selected`), `hub-status` (`ok`, `off`,
  `wait`, `muted`, `dot`), `hub-switch`, and `hub-overlay` (`sheet` = bottom sheet on phones) with
  `hub-dialog` (`wide`). Tokens on `:root`: `--accent-ink` (marigold text with 4.5:1 on white),
  `--ok-ink`, `--danger-ink`. Page stylesheets (`customers.css`, `today.css`, `forms.css`, `wa.css`,
  `files.css`, `settings.css`) keep only their own layout; add a new control here, not in a page file.

- **Photo & Print routes** (`src/App.tsx`): Photo Editor (`/app/photos/portal`), Print Doc
  (`/app/photos/printdoc`, the document tool), Print Sheet and Aadhaar. PDF Tools and Scan to PDF were removed
  (Dec 2026, Jan 2027): `/app/photos/pdf`, `/app/photos/pdf/*`, `/app/photos/scan` and `/app/photos/pdf-scan` redirect to Print Doc with the same query
  (e2e `pdf-tools-removed.spec.ts`), and the demo (`/demo/tools`) no longer lists it.
- **Shell** (`src/shared/Layout.tsx`, styles `src/shared/shell.css`): a menu with words: Today,
  WhatsApp (`/app/whatsapp`), Customers, Forms, Photo & Print (`/app/photos`), Files, Settings, and
  Operators for admins. From 768 px an icon strip on the left that opens over the page while the
  pointer is on it (or keyboard focus is inside) and closes when it leaves; "Keep open" pins it open
  and pushes the page over (`localStorage['cc-sidebar-pinned']`, the `aside` carries
  `data-sidebar="rail|hover|pinned"` and `aria-expanded`). Extension status and log out sit at the
  bottom. On phones a slim top strip
  (brand and extension status) and a bottom menu with Today, WhatsApp, Customers, Photo & Print and
  More (a sheet with the rest, extension status and log out). Deep phone screens hide the bottom menu
  so the page owns the bottom edge: an open customer (`/app/customers/:id`), any `/app/photos/*`
  tool, and an open WhatsApp chat (the page calls `setHubDeep` from `src/shared/hubNav.ts`, which
  sets `html[data-hub-deep]`). While the bottom menu shows, `--hub-nav-h` holds its height so fixed
  page buttons (Customers "New") sit above it. The WhatsApp unread badge reads `cc-wa-unread`;
  `setWaUnread` writes it and tells the shell to refresh.

- **WhatsApp** (`src/features/whatsapp/WhatsApp.tsx`, styles `wa.css`): the receive desk at
  `/app/whatsapp`. Inbox on the left (from 768 px; on phones the inbox and the open chat are separate
  screens with Back). Chats whose WhatsApp name has no word (an emoji, ".", or the phone itself) are
  titled by their phone number, with the emoji kept in the subtitle (`readableName`). Each row is a
  button with a pin toggle. The open chat has "Ask for documents" (sends the fixed Hindi/English
  request), "Profile", and a menu with Select ID documents, Save as a customer, and on phones Search
  files. Under the header one next step: "N files need a type" with **Set types**, which opens the
  type picker on the oldest untyped file and then the next one by itself until none are left; when
  every file has a type it offers Select ID documents. File cards show Open, Set type / Tag, Print
  (photos go to Print Doc, PDFs print directly) and a menu with Photo Editor, Download and Delete.
  Selecting (double-click, long-press or the tick) shows a bar with Tag first or Build Profile, Move
  (when the phone has people) and Clear. Build Profile asks whose documents they are (searchable
  people list or a new person), reads them, and shows "Check the details" before saving.

- **Files** (`src/features/files/FileManager.tsx`, styles `files.css`): `/app/files`, a folder per
  customer phone (and per person when the phone has people, plus Unsorted), Recent, and Unassigned.
  Desktop has a folder pane and a breadcrumb; phones open the folders from the header menu. Every
  file tile and list row has a tick (select several to Download, Move to… or Delete) and a "⋯"
  button with the same actions as a right-click: Open, Show in folder (Recent), Download, Copy link, Open in
  Photo Editor, Open in Print Doc, Move to…, Select, Delete. Ctrl/Shift+click, long-press on phones,
  arrow keys, Enter, Ctrl+A and Delete still work. Sources read "WhatsApp" / "Uploaded" (`sourceLabel`).
  Deep links: `?phone=` opens that customer's folder, `?view=recent` opens Recent.
  A file's shared link is `/app/files?file=<file id>`. It opens the file's folder and the file, or says
  the file is not there (deleted, or another cafe's). "Copy link" in the file menu copies it. The AI's
  hub_* tools return the same link and accept it as a fileId, so the operator and the AI point at a
  file the same way (e2e `file-link.spec.ts`).

- **Settings** (`src/features/settings/Settings.tsx`, styles `settings.css`): Connections first
  (WhatsApp linked or not, from `/whatsapp/status`; the Chrome extension, from
  `extensionBridge.onStatus`; Google Drive with Connect for admins. When `/drive/status` answers
  `revoked: true` (Google refused the saved sign-in), Drive shows "Not connected" and says new
  WhatsApp files are waiting until Drive is connected again), then Account (password create or
  change with a one-time code), Contact verification, Appearance (Light / Dark / Same as device),
  About (server and workspace for support), and the AI privacy gate: an on/off switch (admins) for
  letting MCP agents ask for customer profiles, with active grants and Revoke. On phones a row's
  status and buttons sit under its text; the password dialog renders in a portal (a bottom sheet on
  phones).

- **Operators** (`src/features/admin/Operators.tsx`, admins only, `/admin/operators`): uses the
  Settings styles (`settings.css`). Members list (you first, then active, then suspended) with role
  and Suspended pills, counts, and a short note on what each role can do. Row menu: Make admin /
  operator, Suspend / Reactivate, Reset password (a dialog with a masked field, not
  `window.prompt`), Remove (confirm). The menu is a sheet above the bottom menu on phones.

- **Prototype `/demo`** (`src/features/demo/`, behind the Hub login, outside `Layout`): a
  clickable mock of the redesigned Hub on made-up data (phones `90000 000NN`, masked ID numbers,
  WhatsApp names like "papa" with emoji or "." as cafes really see them). No API calls; a zustand
  store (`store.ts`, seed in `data.ts`, derived values in `model.ts`) resets on reload. Menu with
  words: Today, WhatsApp, Customers, Forms, Photo & Print, Files, Settings (side menu from 768 px;
  on phones a bottom bar with Today, WhatsApp, Customers, Photo & Print and More). Top bar: one
  search (Ctrl+K or "/") over people, WhatsApp names, phone digits, forms and tools, plus WhatsApp
  and extension status.
  - Today: counts (new files, senders not named, files to sort, ready to fill), walk-in jobs that
    need no customer (photo, print, Aadhaar, new customer), new chats, ready people.
  - WhatsApp (`wa/`): chats named after the saved person, else the WhatsApp name, else the number;
    filters All / New / Not named / To sort. A chat shows one next step: "Name this sender",
    "Sort files" (`SortDialog`: one file at a time, pick type and person, the next opens by
    itself) or read details. Person chips (All, each person, Unsorted) and a grid of files.
  - Files grid (`shared/DocGrid.tsx`): select many, then Type, File to, Read details (asks whose
    details they are when files are unsorted, then the review dialog), Print; the viewer adds
    Photo Editor, Download, Delete.
  - Customers (`customers/`): people grouped by phone, family chips, "Documents disagree",
    "Before filling a form" (missing details, closest forms), documents, details. `FillDialog`
    shows what is missing, then simulates the real flow: the portal opens, the person is picked in
    the extension side panel, the panel fills, the operator types OTP / CAPTCHA and submits.
  - Photo & Print lists the existing tools (their inside is not redesigned); Files is phone, then
    person and Unsorted folders, then files.
  - Styles: `demo.css` (`ui-*`), meant to replace `cx-` / `td-` / `fd-` once agreed. Dialogs render
    outside `.ui-app`, so its colour variables live on `:root`; width rules use `ui-hide-*` /
    `ui-only-*` because Tailwind's `hidden` loses to the `display` of `ui-*` classes.
- **Today page** (`src/features/dashboard/`, route `/app`): a search (forms from `/forms/search`,
  customers from the queue by name or phone digits; Esc clears), the setup steps until they are all
  done (`SetupChecklist.tsx`), then two lists from `/dashboard/queue`: "Needs action" (first 8) and
  "Ready to fill" (first 6, then "All customers"), each with "Show N more". They sit side by side
  from 1024 px. A whole row is the button; on phones (below 640 px) its pill shrinks to an arrow.
  A customer who sent documents opens in their WhatsApp chat, one without documents on their
  profile; "Ready to fill" opens the profile. Names stored as `{ value }` or "[object Object]" show
  their value, else the phone (`model.ts`). A failed queue load shows "Try again" instead of
  "Nothing waiting". The search focuses itself only with a mouse, so phones do not open the
  keyboard over the lists. Styles: `today.css` on the `--pt-*` tokens. No new server contract.
  Test: `e2e/mobile-overflow.spec.ts`.
- **Customers page** (`src/features/customers/`, route `/app/customers/:phone?`, `?person=<id>` picks
  the person): one route for the list and the open customer, so the list keeps its search while
  switching. From 1024 px the list (sticky, its own scroll) and the profile sit side by side; below
  that they are separate screens with a Back button. Files:
  - `Customers.tsx` page and layout; `list/` (one row per person, search by name or phone digits,
    sort Recent/A–Z, arrow keys; `NewCustomerDialog` checks a 10-digit mobile and, when the phone is
    already on file, adds the person to that family with its stored phone format).
  - `detail/`: header (phone with copy, WhatsApp, Files, and a More menu with share, import, rename,
    remove person, delete phone), people tabs (WAI-ARIA tabs), document conflicts, then one
    "Before filling a form" card (`BeforeForms.tsx`: empty required fields, values flagged for review,
    and the top 3 forms from form readiness; a chip opens just that field), documents, details.
  - Details show only filled fields, in a grid (label above value). "Show N empty" opens a section's
    empty fields; sections with no value are buttons under "Add more details", next to "Other field"
    for a key the schema lacks (`detail/profileModel.ts` on `shared/profileSchema.ts`, which also
    places keys documents added). A value is a button: edit in place, Enter or leaving the box saves,
    Esc cancels. Copy icons show on hover (always on touch screens); the toast names the field, never
    the value. Manual edits send `createIfMissing: false`, so editing the name never moves the save
    to another family member; values read from a document keep the server's name matching.
  - Documents show the open person's files, files on the phone not filed to anyone, or all of the
    phone (`personId` from `/drive/files/ws`; the groups appear only when the phone has files that
    are not this person's). The last file list is shown at once and fetched again
    on every open, so files that arrived on WhatsApp appear. A tile opens
    `@cybercontrol/media-viewer`; "Read details" runs `/process/extract` and opens the review dialog.
    What was read belongs to the person whose tab was open; switching tabs closes that review.
  - Stale data: a late answer for a person no longer on screen is dropped, so one person's values
    never show (or save) under another's tab. A household is resolved by the person in the URL first,
    then the exact phone digits, because `98…` and `9198…` are separate phones on the server.
  - Dialogs return focus to the button that opened them (the More button for menu items) and start
    in their first text box.
  - Phones and touch screens: text boxes at 16 px (iOS does not zoom); tap targets about 40 px; field edits show Save and Cancel buttons (the Enter/Esc hint only
    shows with a mouse); dialogs sit near the top, above the keyboard; documents two per row. The
    people tabs scroll to the open person, and "Self" is not repeated on tabs or list rows: only the
    first person on a phone shows "+N family", the others show a relationship other than self.
  - Phone layout (below 1024 px, `detail/PhoneBars.tsx`): the list keeps its search pinned at the top
    and has a round "New" button at the bottom right. An open customer gets a sticky app bar (Back,
    the name once the name card scrolls away, More), section tabs Details / Documents (count) / To do
    (missing + to-check count), and a bottom bar with WhatsApp, Files and Upload (camera or gallery).
    A "To do" chip switches to Details and opens that field. Document conflicts stay mounted on other
    tabs so their re-checks after an upload keep running. Desktop keeps the one-page layout.
  - Width: the page grid's single phone column is `minmax(0, 1fr)`; an `auto` column grew to the
    longest name and pushed the list past the right edge. `shared/Layout.tsx` lets `/app/customers`
    use up to 100 rem (other pages keep 72 rem). On desktop, with no customer in the URL, the most
    recent one opens, so the right side is never an empty card. From 1440 px "Before filling a form"
    and "Documents" sit side by side. Names stored as `{ value }` or as the text "[object Object]"
    (an old import bug) are shown and searched by their real value (`nameText` in `model/types.ts`).
  - `shared/LocationBanner.tsx` on phones (below 768 px) is one line, "Add your shop location", until
    tapped.
  - Dialogs (`ui/Dialog.tsx`) are Radix Dialog; `ConfirmDialog` replaces `window.confirm` and keeps
    the dialog open with the error when a delete fails. Styles: `customers.css` on the `--pt-*`
    tokens; `--cx-accent-ink` is the marigold text colour with 4.5:1 on white cards.
  - Data: `model/customersApi.ts` holds every call (all existing routes; no new server contract).
  Tests: `e2e/customer-document-conflicts.spec.ts`, `e2e/village-field.spec.ts`,
  `e2e/mobile-overflow.spec.ts`.
- **Profile village field** (`src/features/customers/village-field/`): while the operator types a
  village, LGD villages, hamlets and towns (with PIN) are suggested (`GET /api/address/villages`),
  nearest to the cafe first, with an approximate distance ("~40 km") when the server sends one. Picking one offers
  sub-district, block, sub-division (Bihar), district and state from LGD, and post office and police station that other
  operators saved (`POST /api/address/resolve`), as ticked rows confirmed before saving. Values that
  differ from the profile are ticked and shown as replacing it; only learned values still in doubt
  start unticked. Test: `e2e/village-field.spec.ts`. Contract: `docs/contracts/address-api.md`.
- **Find Form page** (`src/features/forms/`, route `/app/forms`, `?q=` prefills the search and is
  kept in the URL): a search (Esc clears), portal chips built from the results (All, SSC, Railway…),
  then the forms. From 1024 px the list and the open form sit side by side and the first result
  opens; below that the details open under the tapped row (`aria-expanded`) and the search and
  chips stay pinned. A row shows the form, its full name and fee range, and a tick when CyberControl
  has filled it. `FormDetails.tsx`: Open form (new tab), Prepare Photo, how often it was filled,
  documents to bring, photo and signature sizes, and fees as a table ("sc_st" shows as "SC / ST").
  A failed search shows "Try again". Data: `GET /forms/search` (unchanged). Styles: `forms.css`.
- **Form Directory upload specs** (`src/features/forms/FormDetails.tsx`): a form with `photo_capture: 'live'` (from `forms.photo_capture`; SSC captures the photo with the camera inside its own application) shows a "Photo: taken live in the form" card (`data-live-photo`) instead of a photo spec, and no "Prepare Photo" action. Otherwise "Prepare Photo" appears only when the form has a photo spec. Data: `apps/backend/migrations/028_forms_ssc_live_photo.sql`. Test: `e2e/form-directory-live-photo.spec.ts`.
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

- **AI apps: messages need an admin** (Settings, `AiAppsCard`): approving a request that includes
  `customer_messages` answers 403 `admin_only_for_messages` for a non-admin, shown as "Only an admin
  can allow messages to customers".
