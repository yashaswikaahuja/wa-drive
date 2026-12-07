# Person document conflicts (`GET /api/customers/persons/:id/conflicts`)

Owner: backend (`packages/backend-customers` route, `packages/backend-documents` `documentConflicts.ts`).
Caller: Hub customer page (`apps/frontend/src/features/customers/DocumentConflicts.tsx`).
Roadmap 2.1: warn when one person's documents disagree, before a form is filled.

## Request

Hub login (Bearer). `:id` is a `profiles.id` in the caller's workspace; another workspace's id
is a 404.

## Response

```json
{
  "conflicts": [
    {
      "field": "name",
      "kind": "differs",
      "closeSpelling": false,
      "values": [
        { "value": "RAVI KUMAR SINGH", "sources": [{ "documentId": "…", "documentType": "aadhaar", "label": "Aadhaar" }] },
        { "value": "RAVI KUMAR", "sources": [{ "documentId": "…", "documentType": "marksheet_10th", "label": "10th Marksheet" }] }
      ]
    }
  ],
  "pending": 0
}
```

- `pending`: how many of this person's uploads are still being extracted (`extraction_jobs`
  `pending` or `processing`, created in the last hour). The customer page keeps re-checking while
  it is above 0. `POST /api/customers/upload` records a job for images and PDFs.

- `field`: `name`, `father_name`, `mother_name` or `dob`. Empty list when the documents agree.
- `kind`: `differs`, or `order` when a name has the same words in another order.
- `closeSpelling` (names only): every pair of values is at most two letters apart, often a
  reading error; check the document.
- `values`: one entry per distinct value, with the documents that carry it. An operator-saved
  value (`profiles.data` with source `manual`, `document_corrected` or `shared`) appears with
  `documentType` `operator` and label "Saved by operator".

## How values are compared

- Documents: the person's files by `drive_files.person_id`, plus extraction rows not filed to
  anyone yet that match the person's phone and `person_key`. A file the operator moved to Unsorted
  (`person_id` null, `person_source` `operator`) is left out. Photo, signature, `form` and `other`
  documents are ignored.
- Names: case, punctuation, spacing, `S/O`-style prefixes and honorifics (Shri, Smt, Mr, Late, …)
  are ignored. "Kumari" is kept: it is part of many names. Hindi (Devanagari) and English
  spellings are not compared with each other.
- DOB: day-first dates (`01/02/2003`, `1-2-2003`, `01.02.2003`, `1st February 2003`, `Feb 1, 2003`)
  and ISO dates are compared as calendar dates. A DOB that cannot be read is skipped.
