# @cybercontrol/media-tools

Photos desk: Photo Editor, Print Doc, scan, and Aadhaar layout

<!-- generated:start (tooling/departments/readmes.mjs, do not edit by hand) -->
- **Package:** `@cybercontrol/media-tools` (library)
- **Department:** frontend
- **Depends on:** `packages/media-viewer`
- **Used by:** `apps/frontend`
- **Entry points:** `.`, `./hub`, `./MediaDeskHome`, `./PassportEditor`, `./PrintSheet`, `./DocumentPrintPage`, `./PdfScan`, `./AadhaarLayout`
- **Scripts:** `build`, `typecheck`, `test`
<!-- generated:end -->

## Purpose and rules

This package owns the Photos desk screens: Photo Editor, Print Doc, scan and the Aadhaar layout. **PDF Tools was removed (Dec 2026)**: Print Doc is the document tool, and `/app/photos/pdf` and its sub-routes redirect to it with the same query. Merge, split, compress, resize and saving a PDF to the customer are to be rebuilt inside Print Doc (docs/decisions/one-operator-tool.md). It must not import from `apps/frontend`. The app passes in what the screens need with `configureMediaTools` from `./hub` (`api`, `toast`, `printBlob`, `getCachedBlob`, `PageHeader`, `useReveal`, `useIsNarrow`, `DrivePicker`).

### Print Doc

- **One tool for the operator's document work** (docs/decisions/one-operator-tool.md): Print Doc grows, in steps, to cover Print Sheet, Scan and the Aadhaar layout (PDF Tools is already removed). The editor has side panels (Files, Pages, Photo, Edit, Print); the start screen was replaced by the Files panel.
- **No start screen.** With nothing to open, Print Doc opens a blank page with the **Files** panel open (the start screen and its job tiles were removed). Form photo and Passport photo sheet stay on the Photos home.
- **Files panel** (`PrintDocFilesPanel.tsx`). Add pages: the customer's files (`PrintDocFilePicker.tsx`: WhatsApp and uploads, newest first, up to 10 of one customer, in the order tapped; only their files when `phone` is set), this computer (photos and PDFs), the camera, **Aadhaar both sides** (only ID cards, front first) and a blank page. On this page: an image from this computer or from File Manager.
- **Where brought-in files go** (`bringIn` in `DocumentPrintPage.tsx`): on an untouched blank document they open as a new document through the URL, as before (`fileId` + `fileIds`, `docType` for cards, `phone` and `name`; files not in Drive under `?local=<token>`, `printDocLocalFiles.ts`). Otherwise they are added after the last page and the sheet opens on the first new one. Drive files already in the document are skipped. Added Drive files go into `fileIds`, and added cards into `cardIds`, so a refresh opens the same pages; files from this computer are not kept after a refresh.
- **Building pages** (`printDocBuild.ts`, `buildDocPages`): used when the document opens and when files are added. A PDF brings its pages, a photo is straightened and fills a page, and card IDs share one page, placed where the first card was.
- **Editor layout** (`PrintToolbar.tsx`, which wraps the sheet): Canva-like. The top bar has Back, the title, the job summary, Undo / Redo, PDF and Print. On tablet and desktop (768 px and wider) a left rail opens one side panel beside the sheet: **Files** (see above), **Pages** (one button per page opens it, + Page), **Photo** (Crop, Clean, Filter with Selected / All), **Edit** (Select, Text, Draw, Highlight, Whiteout, Image) and **Print** (Paper, Copies, Per sheet). Photo is open the first time; after that the last panel (or none) opens again (`localStorage` key `cc-print-doc-panel`). Clicking the open rail item hides the panel. Picking a filter clears a colour shift saved by the old Colour dialog, which had no button and was removed. On phones the bottom bar (Select, Crop, Text, Draw, Image, More) stays, and More shows the same sections. Hooks: `data-doc-print-panel-tab`, `data-doc-print-panel`, `data-doc-print-panel-close`, `data-doc-print-page-list`, `data-doc-print-goto`.
- The title line shows the page count. A print-job summary shows pages, copies, pages per sheet and the sheets that print. Desktop shows it next to Print (only the sheets below 1024 px wide). Phone shows it under the header and again in the More sheet, next to Copies and Per sheet.
- `printJob()` in `src/printJob.ts` works out the sheets: each copy takes pages ÷ pages per sheet, rounded up. `composePrintPdf` takes its copies limit (1 to 99) and its 60-page limit from the same file, so the summary matches the printed PDF. Change them together. With 1 copy and 1 per sheet the PDF prints as it is, with no page limit. Past 60 pages with copies or pages per sheet set, the summary warns that only the first 60 print.
- The page count is that of the PDF Print sends: the customer's PDF itself while the viewer shows it, otherwise the built sheets (at most 20 pages, see `src/pdfPaper.ts`).
- **Which photo a tool works on** (Crop, Clean, Filter on Selected): the photo the operator last pressed in the viewer. pdf.js can drop its selection when focus moves to the Hub's panel, so the viewer bridge (`apps/frontend/public/pdfjs/web/cyber-bridge.js`, `stampRects`) remembers the last photo pressed and reports it as selected when nothing else is; a press on the page itself or Escape clears it. If a selected photo is not in the page state yet (it is still being added), Crop says so instead of cropping another photo. A photo added from this computer or File Manager enters the page state as soon as it is on the sheet.
- Inactive tools tint under the mouse (on devices with hover). The active tool has a tint, an outline, a bar under it and `aria-pressed`.
- Test hooks: `data-doc-print-subtitle` with `data-doc-print-pages`; `data-doc-print-summary` (`bar`, `strip` or `sheet`) with `data-pages`, `data-copies`, `data-per-sheet` and `data-sheets`; `data-doc-print-tool-on` inside the active tool. Spec: `apps/frontend/e2e/doc-print-summary.spec.ts`.
