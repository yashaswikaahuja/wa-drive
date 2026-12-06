# Per-person folders are a database link, not Drive folders

Date: 2026-12-06. Packages: `packages/backend-documents`, `apps/backend` (migration 026), `packages/wa-service`.

## Decision

A customer's phone often sends documents for several family members. Each received file is linked
to one person (a `profiles` row of that phone) by `drive_files.person_id`. The File Manager shows
one folder per person, named with the person's name; the chat keeps its timeline and gets member
chips. The files themselves stay where they are in Google Drive.

- The person is found by the document's name, compared as a whole name within the phone only. The
  same person sent from two phones gets a folder under each phone.
- Files without a name (passport photo, signature, Aadhaar back) go with the person whose named
  document arrived within 30 minutes. If two people's documents arrived in that time (ration card,
  Ayushman card), the file stays unsorted and the operator confirms.
- A manual move (`person_source = 'operator'`) is never changed automatically.

## Why

The server is a database, not file storage: files are kept only in the cafe's Drive and fetched
from there. Moving Drive files into per-person folders would need a Drive write for every rename or
correction. A link column makes moves and renames a single row update and keeps the Drive layout
(`customers/<phone>/`) as it is.

Every image and PDF is kept for now. Telling form documents apart from everyday photos is planned
as a later engine; operator corrections are the data it will learn from.
