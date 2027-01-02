# One tool for the operator's document work (Print Doc)

Status: accepted when #593 merges, Dec 2026. Built in steps (below), each one a pull request. The tool keeps the
name **Print Doc** and its route `/app/photos/printdoc`; it grows to cover the other screens.
`packages/media-tools` is changed for this project.

**PDF Tools removed (Dec 2026, owner's decision).** Rather than keep two document editors, PDF Tools
(`/app/photos/pdf` and Organize, Merge, Split, Compress, Resize) was deleted and its routes redirect
to Print Doc with the same query. What it did that Print Doc does not do yet, to be built into
Print Doc's panels: saving a PDF to the customer's folder, merge (several files into one document),
split (keep a page range), compress (a size limit) and resize (another paper size). The layout
direction is one sheet in the middle with every tool in side panels (Canva-like), not toolbars.

## Why

A customer walks in or sends files on WhatsApp, and the operator prints, fixes, shrinks or
re-lays them. Today that one job is spread over six screens in `packages/media-tools`, plus five
PDF sub-screens:

| Screen today | Route | What it does |
|---|---|---|
| Photo Editor | `/app/photos/portal` | Form photo and signature: background removal, colour, framing, exam presets, signature mode, KB target |
| Print Sheet | `/app/photos/print` | Passport photo sheet, 4x6 or A4, copies |
| Print Doc | `/app/photos/printdoc` | Photos and PDFs on paper; text, draw, highlight, whiteout, image; crop, filters (colour channels had no button; removed in #598); paper, per sheet, copies, print summary; ID cards at the top |
| Scan | `/app/photos/scan` | Camera, files or Drive to a PDF. **Removed**: camera, Contrast filter and page moves are in Print Doc; the route redirects to it |
| Aadhaar layout | `/app/photos/aadhaar` | Front and back on one A4 |
| PDF Tools | `/app/photos/pdf` | Bring in from upload, WhatsApp, Drive, camera, a blank page; crop, edge detection, rotate, brightness, contrast, enhance, clean up; delete and move pages |
| Organize, Merge, Split, Compress, Resize | `/app/photos/pdf/*` | Reorder, rotate and delete pages; combine files; page ranges; shrink; re-lay on a paper size |

The same tools are built twice (crop, filters, clean up, saving to the customer), and the operator
has to know which screen does what.

## The tool

One screen, **Print Doc**, used left to right: **Bring in -> Fix -> Output**. Everything is a page of
one document: a photo is one page, a PDF brings all its pages.

### Start
- The customer comes from where the operator opened Print Doc (File Manager, WhatsApp, a profile) or
  is picked; Print Doc also works with no customer (a walk-in print).
- Job shortcuts set the output in one tap: **Xerox / Print**, **Aadhaar both sides**, **Passport
  photo sheet**, **Form photo / signature**, **PDF for a portal**, **Scan**.
- **Changed (Files panel PR):** the start screen and its job tiles were dropped for the Canva-like
  layout. Print Doc opens a blank page with the **Files** panel open; Aadhaar both sides is a Files
  panel source, and files brought into a document that already has work go after the last page.

### 1. Bring in
WhatsApp files, Drive, File Manager, upload, camera scan, blank page. Any mix of images and PDFs.

### 2. Fix
- **Page:** auto-detect edges and straighten, crop, rotate, filters (scan, B&W, grey, none, on
  this page or all), brightness, contrast, enhance, clean up. No colour channels: the R/G/B dialog had
  no button and was removed (#598); picking a filter clears an old shift.
- **Edit on the page:** whiteout, text, draw, highlight, image, undo and redo.
- **Page strip** (bottom): reorder, delete, duplicate, rotate, add a page. This replaces Organize
  and Merge, and choosing pages replaces Split.
- **Photo** (a form photo or signature): background removal, colour, framing, signature mode.

### 3. Output (one panel)
- **Print:** paper (A4, 4x6), per sheet, copies, the print summary, ID cards at real size on top.
  Replaces Print Sheet and the Aadhaar layout.
- **PDF for a portal:** page range and a size limit (for example under 2 MB). Replaces Split,
  Compress and Resize.
- **Image for a form:** exact pixels, a KB limit, form and exam presets (from the form directory's
  photo and signature specs).
- **Save to the customer** (built): the document as a PDF, one copy, in the customer's files; a walk-in's mobile number is typed. **Download** (built: the PDF button). **Send on WhatsApp** (not built).

### Aadhaar (and other cards): both sides, automatically

What exists: `GET /api/customers/card-siblings/:phone/:fileId` (`backend-customers`
`cardSiblings.ts`) pairs the opened card image with the **other side of the same card**: same
card number (or, if no number was read, the same name), and only the opposite side, scored from
what was read (an address means back). File Manager and WhatsApp use it when "Open in Print Doc"
is pressed on a card, and Print Doc places cards at real size at the top of the sheet, two per row.

Rule in Print Doc (built; rule 4 only in part):
0. **Per page, not per document.** A page is a card when its own file's type is a card; the
   document's other pages keep their own layout. (Step 1 sets the cards layout for the whole
   document only when every picked file is a card.)
1. When a card page (Aadhaar, PAN, voter ID, driving licence, Ayushman) is in the document and
   the operator presses **Print**, Print Doc asks for its other side if it is not already in the
   document, and adds it.
2. The two sides are put **front first, then back**, next to each other on one sheet at real size.
   Today the order is "the opened file first", so opening the back prints the back first; the
   endpoint already returns each file's side, and Print Doc orders by it.
3. If the other side is not found, the card prints alone and Print Doc says "Back side not found" (the
   operator can add it from WhatsApp). A wrong pair is worse than none: same-side images are never
   paired, as today.
4. The operator can undo the pairing (remove the added side) before printing. **Partly built:** there is no Remove button yet, but an added side can be deleted from the sheet (Select, then Delete, or Undo), and it is not asked for again in that session.
5. **A pair found by name is shown for the operator to confirm** before it is added. With no card
   number read, `card-siblings` pairs by name, and two people of one household on one phone can
   have similar names. A pair by the same card number is added directly. Tested with two people
   on one phone.

## The AI

The AI tools (`backend-operator-mcp`) move to the same steps and names, in a later step: one tool,
`hub_print_doc`, with the same inputs, per-page fixes and outputs, replacing `hub_make_print_doc`
and `hub_edit_image`. It uses the same card pairing, and keeps today's AI rules: the
`file_changes` gate, the audit row with the inputs and the new file, the input limits,
`firmFiling` (a pinned original gives an Unsorted copy) and the 10-minute duplicate check. The two
old names stay as aliases for one release, so running AI sessions and their prompts keep working.

## Steps

Each step is one pull request with Playwright tests on phone sizes, and the old screens keep
working until the step that removes them. `DocumentPrintPage.tsx` (over 1,200 lines) is split as
it grows, starting with step 2: Bring in, Fix, Output and the page strip each get their own
component, so every later pull request stays reviewable.

1. **Start and Bring in:** Print Doc opens on Start (customer, job shortcuts) when no file is given,
   brings in from every source, and gets the page strip. Today's editing and print code is reused,
   not rewritten.
2. **Page strip, Fix and Print:** the page strip (reorder, delete, duplicate, rotate), page fixes (edge detection, filters, brightness and contrast, from today's
   shared `docEdgeDetect.ts` and `docScanFilters.ts`), the Print output, and the Aadhaar both-sides
   rule above.
3. **PDF and image outputs:** page range, size limit, exact pixels and KB, form presets.
4. **Photo tools:** background removal, colour, framing, signature mode (Photo Editor's).
5. **Remove the old screens:** Print Sheet, Scan, Aadhaar, PDF Tools and its sub-screens (and Photo
   Editor if step 4 takes it in); their routes redirect to Print Doc with the same query (`fileId`,
   `fileIds`, `phone`, `name`, `docType`, `from`), with a Playwright test for each old route, so
   bookmarks and old links keep working; the Photos home links to Print Doc.
6. **AI tool:** `hub_print_doc`, removing the two old AI tools.

## Not changing
- Files are always saved as new files; the customer's originals are never changed.
- Saving still goes through `POST /api/customers/upload` (sources `printdoc`, `photo-editor`).
- The print summary rules (`printJob.ts`: copies 1-99, the 60-page limit) stay as they are.

## Open questions
- Photo Editor was being redesigned separately: is it part of Print Doc (step 4) or does it stay?
  Decided before step 4.
