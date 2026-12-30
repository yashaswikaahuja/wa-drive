# @cybercontrol/media-tools

Photos desk: Photo Editor, Print Doc, PDF Tools, scan, and Aadhaar layout

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/media-tools` (library)
- **Department:** frontend
- **Depends on:** `packages/media-viewer`
- **Used by:** `apps/frontend`
- **Entry points:** `.`, `./hub`, `./MediaDeskHome`, `./PassportEditor`, `./PrintSheet`, `./DocumentPrintPage`, `./PdfScan`, `./PdfToolsHome`, `./PdfWorkspace`, `./PdfOrganize`, `./PdfMerge`, `./PdfSplit`, and 3 more
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

This package owns the Photos desk screens: Photo Editor, Print Doc, the PDF tools, scan and the Aadhaar layout. It must not import from `apps/frontend`. The app passes in what the screens need with `configureMediaTools` from `./hub` (`api`, `toast`, `printBlob`, `getCachedBlob`, `PageHeader`, `useReveal`, `useIsNarrow`, `DrivePicker`).

### Print Doc

- **One tool for the operator's document work** (docs/decisions/one-operator-tool.md): Print Doc grows, in steps, to cover Print Sheet, Scan, the Aadhaar layout and PDF Tools. Step 1 is the start screen.
- **Start screen** (`PrintDocStart.tsx`): shown when Print Doc opens with no `fileId`, no `local` and no `blank=1`. Job shortcuts: Xerox / Print and Aadhaar both sides (pick files), Scan (camera), and Form photo, Passport photo sheet and PDF for a portal, which still open Photo Editor, Print Sheet and PDF Tools with the same customer. Bring in: the customer's files (`PrintDocFilePicker.tsx`: WhatsApp and uploads, newest first, up to 10 of one customer, in the order tapped; only their files when `phone` is set; only ID cards for Aadhaar both sides), this computer (photos and PDFs), the camera, and a blank page (`blank=1`, the editor as before).
- **How picked files reach the editor:** Drive files as `fileId` + `fileIds` (+ `docType` for a card, so the cards layout applies), with the customer's `phone` and `name`. Files from this computer or the camera are not in Drive: they go in memory under `?local=<token>` (`printDocLocalFiles.ts`). A refresh loses them; the editor then says so and returns to the start screen. Spec: `apps/frontend/e2e/doc-print-start.spec.ts`.
- **Page strip** (`PageStrip.tsx`, above the page): a thumbnail per page (photos only) and, for the selected page, Move left / right, Rotate 90°, Duplicate and Delete (the last page can't be deleted; a delete offers Undo). The data work is in `pageStripOps.ts` (pure): text, drawings and highlights keep their 0-based `pageIndex` in step with their page, and a duplicated page copies them and its photos (saved photos follow the copy). Each change reads the viewer's latest photo places and marks first, then rebuilds the sheet as + Page does and reopens the page. Rotate turns the page's photos, not its text. Unit tests: `npm test` (`src/pageStripOps.test.ts`, run from source with `--experimental-strip-types`; test files are left out of the browser typecheck). Spec: `apps/frontend/e2e/doc-print-strip.spec.ts`.
- **Loading** (`printDocLoad.ts`, `buildDocumentPages`): files to pages (PDF pages, photos straightened, cards on one sheet), moved out of `DocumentPrintPage.tsx`.
- The title line shows the page count. A print-job summary shows pages, copies, pages per sheet and the sheets that print. Desktop shows it next to Print (only the sheets below 1024 px wide). Phone shows it under the header and again in the More sheet, next to Copies and Per sheet.
- `printJob()` in `src/printJob.ts` works out the sheets: each copy takes pages ÷ pages per sheet, rounded up. `composePrintPdf` takes its copies limit (1 to 99) and its 60-page limit from the same file, so the summary matches the printed PDF. Change them together. With 1 copy and 1 per sheet the PDF prints as it is, with no page limit. Past 60 pages with copies or pages per sheet set, the summary warns that only the first 60 print.
- The page count is that of the PDF Print sends: the customer's PDF itself while the viewer shows it, otherwise the built sheets (at most 20 pages, see `src/pdfPaper.ts`).
- Inactive tools tint under the mouse (on devices with hover). The active tool has a tint, an outline, a bar under it and `aria-pressed`.
- Test hooks: `data-doc-print-subtitle` with `data-doc-print-pages`; `data-doc-print-summary` (`bar`, `strip` or `sheet`) with `data-pages`, `data-copies`, `data-per-sheet` and `data-sheets`; `data-doc-print-tool-on` inside the active tool. Spec: `apps/frontend/e2e/doc-print-summary.spec.ts`.
