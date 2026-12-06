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

- The title line shows the page count. A print-job summary shows pages, copies, pages per sheet and the sheets that print. Desktop shows it next to Print (only the sheets below 1024 px wide). Phone shows it under the header and again in the More sheet, next to Copies and Per sheet.
- `printJob()` in `src/printJob.ts` works out the sheets: each copy takes pages ÷ pages per sheet, rounded up. `composePrintPdf` takes its copies limit (1 to 99) and its 60-page limit from the same file, so the summary matches the printed PDF. Change them together. With 1 copy and 1 per sheet the PDF prints as it is, with no page limit. Past 60 pages with copies or pages per sheet set, the summary warns that only the first 60 print.
- The page count is that of the PDF Print sends: the customer's PDF itself while the viewer shows it, otherwise the built sheets (at most 20 pages, see `src/pdfPaper.ts`).
- Inactive tools tint under the mouse (on devices with hover). The active tool has a tint, an outline, a bar under it and `aria-pressed`.
- Test hooks: `data-doc-print-subtitle` with `data-doc-print-pages`; `data-doc-print-summary` (`bar`, `strip` or `sheet`) with `data-pages`, `data-copies`, `data-per-sheet` and `data-sheets`; `data-doc-print-tool-on` inside the active tool. Spec: `apps/frontend/e2e/doc-print-summary.spec.ts`.

### Photo Editor presets

- `src/bgPresets.ts` holds the upload sizes: `PORTAL_PRESETS` (photo) and `SIGNATURE_PRESETS`. The editor shows the photo list in Photo mode and the signature list in Signature mode (`PresetGrid`, test hook `data-preset-id`).
- Each exam preset records `source` (the page the rule was read from) and `checked` (YYYY-MM-DD). Portals change rules each cycle: re-check against the official notice before a season and update both. Generic print sizes (Passport Seva, PAN, 35×45 mm) have no source.
- SSC captures the photo live inside its application, so SSC has signature presets only (6×2 cm for CHSL, MTS, JE, CPO; 4×2 cm for GD and CGL; 10–20 KB). The `forms` table rows match (`apps/backend/migrations/028_forms_ssc_live_photo.sql`).
- `encodeJpegToKb` searches JPEG quality for the KB range. When a small image (a 140×60 signature) stays under the minimum even at top quality, `padJpegBytes` adds JPEG comment segments after SOI until it reaches the minimum. Decoders skip comments, so the picture is unchanged. Tests: `src/presets.test.ts` (`pnpm --filter @cybercontrol/media-tools test`).
