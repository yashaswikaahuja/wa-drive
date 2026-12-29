/**
 * hub_make_print_doc: Print Doc without hand edits. Puts 1-10 files of one customer phone on paper
 * as one PDF (print-doc.ts) and saves it as a new file of that customer (source "printdoc"),
 * filed to their person when every input is firmly filed under that person (not a time pin). The PDF can then be sent with
 * hub_send_file or printed from the Hub. A write tool: the file_changes gate, the write limit,
 * and an audit row with the input file ids, the options and the new file id.
 */
import { ToolError, ok, fileIdFrom, fileLink, firmFiling, writesAllowed, type ToolContext, type ToolResult } from './kit.js';

export const MAX_PRINT_FILES = 10;
const PAPERS = ['a4', '4x6'];
const LAYOUTS = ['fit', 'cards'];

async function makePrintDoc(ctx: ToolContext, a: any): Promise<ToolResult> {
  const raw = a?.fileIds;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_PRINT_FILES) throw new ToolError('invalid_arguments');
  // Order matters (it is the page order), so duplicates are kept: two copies of a card on a sheet.
  const parsed = raw.map((x: unknown) => fileIdFrom(x));
  if (parsed.some((id: string | null) => !id)) throw new ToolError('invalid_arguments');
  const fileIds = parsed as string[];
  const paper = a?.paper == null ? 'a4' : String(a.paper);
  const layout = a?.layout == null ? 'fit' : String(a.layout);
  if (!PAPERS.includes(paper) || !LAYOUTS.includes(layout)) throw new ToolError('invalid_arguments');
  if (layout === 'cards' && paper !== 'a4') throw new ToolError('cards_need_a4');
  if (a?.clean != null && typeof a.clean !== 'boolean') throw new ToolError('invalid_arguments');
  const clean = a?.clean === true;
  if (ctx.auditDetails) Object.assign(ctx.auditDetails, { fileIds, paper, layout, clean });
  writesAllowed(ctx);
  const unique = [...new Set(fileIds)];
  const { rows } = await ctx.q(
    'SELECT id, customer_id, person_id, person_source FROM drive_files WHERE workspace_id = $1 AND id = ANY($2::text[])',
    [ctx.op.workspaceId, unique],
  );
  if (rows.length !== unique.length) throw new ToolError('file_not_found');
  const phones = new Set(rows.map((r: any) => String(r.customer_id || '')));
  if (phones.size !== 1) throw new ToolError('mixed_phones');
  const phone = [...phones][0];
  if (!phone) throw new ToolError('no_phone');
  // Filed to the person only when every input is firmly filed there (a pin stays a guess).
  const { personId, personSource } = firmFiling(rows);
  const make = ctx.services?.makePrintDoc;
  const save = ctx.services?.saveGeneratedFile;
  if (!make || !save) throw new ToolError('not_available');
  const out = await make(ctx.op.workspaceId, fileIds, { paper: paper as any, layout: layout as any, clean });
  if (!out.ok) throw new ToolError(out.code);
  const stamp = new Date().toISOString().slice(0, 10);
  let saved;
  try {
    saved = await save(ctx.op.workspaceId, {
      phone, personId, personSource, buffer: out.pdf, fileName: `${phone}_${stamp}_printdoc.pdf`, mimeType: 'application/pdf',
      source: 'printdoc', metadata: { fileIds, paper, layout, clean, pages: out.pages, by: 'ai' },
    });
  } catch (e: any) {
    if (e?.message === 'drive_not_connected') throw new ToolError('drive_not_connected');
    throw e;
  }
  if (ctx.auditDetails) Object.assign(ctx.auditDetails, { newFileId: saved.fileId, pages: out.pages });
  return ok({ fileId: saved.fileId, link: fileLink(saved.fileId), pages: out.pages, personId, paper, layout, clean });
}

export const PRINT_TOOLS = [
  {
    name: 'hub_make_print_doc',
    description: `Print Doc without hand edits: put 1-${MAX_PRINT_FILES} files of one customer on paper as one PDF and save it as a new file of that customer (filed to their person when all inputs are theirs). layout "fit": each file (PDFs: each page) on its own page, A4 or 4x6. layout "cards": ID cards at real size (85.6 x 54 mm) on A4, up to 4 per sheet, in the order given (e.g. Aadhaar front then back). clean: greyscale with stronger contrast, like a scan. Files should already be cropped to the document; whiteout, text and hand cropping are done in the Hub's Print Doc. Send the result with hub_send_file. Needs this session's approved file_changes grant. Errors: writes_disabled, changes_grant_required, file_not_found, mixed_phones, no_phone, cards_need_a4, too_many_pages, unreadable_file (a file that can't be read as an image or PDF), drive_not_connected. The result differs from the Hub's Print Doc: A4 portrait or 4x6 landscape only (no A5), about 200 dpi, ID cards 12 mm apart with no cut lines, and clean is a contrast stretch, not the Hub's scan filters.`,
    inputSchema: {
      type: 'object',
      properties: {
        fileIds: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_PRINT_FILES, description: 'In page order; repeat an id for copies' },
        paper: { type: 'string', enum: PAPERS, description: 'Default a4' },
        layout: { type: 'string', enum: LAYOUTS, description: 'Default fit' },
        clean: { type: 'boolean', description: 'Default false' },
      },
      required: ['fileIds'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: (ctx: ToolContext, a: any) => makePrintDoc(ctx, a),
  },
] as const;
