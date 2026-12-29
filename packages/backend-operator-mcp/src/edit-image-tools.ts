/**
 * hub_edit_image: crop, rotate, resize and shrink one image of a customer (edit-image.ts) and save
 * the result as a NEW file of the same customer, next to the original, which is never changed
 * (source "photo-editor", provenance in source_metadata). Filed to the original's person only when
 * the original is firmly filed there (a time pin stays a guess, so the copy starts Unsorted). The
 * same edit of the same file within DUPLICATE_MINUTES returns the earlier copy (a retry makes no
 * second file). At most EDIT_CONCURRENCY edits run at once in this process. A write
 * tool: the file_changes gate, the write limit, and an audit row with the input file id, the
 * edits and the new file id.
 */
import { ToolError, ok, argFileId, fileLink, firmFiling, writesAllowed, type ToolContext, type ToolResult } from './kit.js';
import { editImage, EditError, MAX_SIDE, MIN_SIDE, type Crop, type EditOptions, type Fit, type Format } from './edit-image.js';

const ROTATIONS = [0, 90, 180, 270];
const FITS: Fit[] = ['inside', 'cover', 'fill'];
const FORMATS: Format[] = ['jpeg', 'png'];
export const MAX_KB = 5000;
export const DUPLICATE_MINUTES = 10;
export const EDIT_CONCURRENCY = 2;
const EDIT_QUEUE = 8;

let running = 0;
const waiting: Array<() => void> = [];
/** Run fn with at most EDIT_CONCURRENCY at once; more than EDIT_QUEUE waiting is busy. */
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= EDIT_CONCURRENCY) {
    if (waiting.length >= EDIT_QUEUE) throw new ToolError('busy');
    // The finishing call hands its slot over (running stays counted), so no newcomer slips in.
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running++;
  }
  try {
    return await fn();
  } finally {
    const next = waiting.shift();
    if (next) next(); else running--;
  }
}
/** For tests: how many edits hold a slot and how many wait. */
export const editSlots = () => ({ running, waiting: waiting.length });
export const runLimited = limited;
export const MIN_KB = 5;

function argCrop(v: any): Crop | null {
  if (v == null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw new ToolError('invalid_arguments');
  const n = ['left', 'top', 'width', 'height'].map((k) => Number(v[k]));
  if (n.some((x) => !Number.isFinite(x) || x < 0 || x > 1)) throw new ToolError('invalid_arguments');
  const [left, top, width, height] = n as [number, number, number, number];
  if (width <= 0 || height <= 0 || left + width > 1.001 || top + height > 1.001) throw new ToolError('invalid_arguments');
  return { left, top, width, height };
}
function argSide(v: any): number | null {
  if (v == null) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < MIN_SIDE || n > MAX_SIDE) throw new ToolError('invalid_arguments');
  return n;
}

/** The arguments as edit options; at least one edit must be asked for. */
export function parseEdits(a: any): EditOptions {
  const crop = argCrop(a?.crop);
  const rotate = a?.rotate == null ? 0 : Number(a.rotate);
  if (!ROTATIONS.includes(rotate)) throw new ToolError('invalid_arguments');
  const width = argSide(a?.width);
  const height = argSide(a?.height);
  const fit = a?.fit == null ? 'inside' : String(a.fit) as Fit;
  if (!FITS.includes(fit)) throw new ToolError('invalid_arguments');
  if (fit !== 'inside' && !(width && height)) throw new ToolError('invalid_arguments');
  const format = a?.format == null ? 'jpeg' : String(a.format) as Format;
  if (!FORMATS.includes(format)) throw new ToolError('invalid_arguments');
  let maxKB: number | null = null;
  if (a?.maxKB != null) {
    maxKB = Number(a.maxKB);
    if (!Number.isInteger(maxKB) || maxKB < MIN_KB || maxKB > MAX_KB) throw new ToolError('invalid_arguments');
  }
  if (!crop && !rotate && !width && !height && !maxKB && a?.format == null) throw new ToolError('no_edits');
  return { crop, rotate: rotate as EditOptions['rotate'], width, height, fit, format, maxKB };
}

async function editImageTool(ctx: ToolContext, a: any): Promise<ToolResult> {
  // Arguments first (cheap, no data), then the gates, so a refusal is audited with what was asked.
  const fileId = argFileId(a);
  const edits = parseEdits(a);
  if (ctx.auditDetails) Object.assign(ctx.auditDetails, { fileId, edits });
  writesAllowed(ctx);
  const { rows } = await ctx.q(
    'SELECT id, customer_id, person_id, person_source FROM drive_files WHERE workspace_id = $1 AND id = $2',
    [ctx.op.workspaceId, fileId],
  );
  const row = rows[0];
  if (!row) throw new ToolError('file_not_found');
  const phone = String(row.customer_id || '');
  if (!phone) throw new ToolError('no_phone');
  const { personId, personSource } = firmFiling([row]);
  // A retry of the same edit within a few minutes gets the copy already made.
  const earlier = (await ctx.q(
    `SELECT id, person_id, source_metadata FROM drive_files
      WHERE workspace_id = $1 AND source = 'photo-editor' AND source_metadata->>'fromFileId' = $2
        AND source_metadata->'edits' = $3::jsonb AND uploaded_at > now() - make_interval(mins => $4)
      ORDER BY uploaded_at DESC LIMIT 1`,
    [ctx.op.workspaceId, fileId, JSON.stringify(edits), DUPLICATE_MINUTES],
  )).rows[0];
  if (earlier) {
    const m = earlier.source_metadata || {};
    if (ctx.auditDetails) Object.assign(ctx.auditDetails, { newFileId: earlier.id, duplicate: true });
    return ok({
      // Where the earlier copy is filed now (the operator may have moved it).
      fileId: earlier.id, link: fileLink(earlier.id), fromFileId: fileId, fromLink: fileLink(fileId), personId: earlier.person_id ?? null,
      width: m.width ?? null, height: m.height ?? null, format: edits.format, sizeKB: m.sizeKB ?? null, quality: m.quality ?? null, duplicate: true,
    });
  }
  const read = ctx.services?.fileForSend;
  const save = ctx.services?.saveGeneratedFile;
  if (!read || !save) throw new ToolError('not_available');
  let src;
  try {
    src = await read(ctx.op.workspaceId, fileId);
  } catch (e: any) {
    if (e?.message === 'drive_not_connected') throw new ToolError('drive_not_connected');
    if (e?.message === 'too_large') throw new ToolError('too_large');
    throw e;
  }
  if (!src) throw new ToolError('file_not_found');
  let out;
  try {
    out = await limited(() => editImage(src.buffer, edits));
  } catch (e: any) {
    if (e instanceof ToolError) throw e;
    if (e instanceof EditError && e.message === 'cannot_meet_size' && edits.format === 'png') throw new ToolError(e.message, { hint: 'PNG size is only checked; use format jpeg to shrink it' });
    if (e instanceof EditError) throw new ToolError(e.message);
    console.warn('[OperatorMcp] image not edited:', e?.message);
    throw new ToolError('unreadable_file');
  }
  const sizeKB = Math.round((out.data.length / 1024) * 10) / 10;
  const stamp = new Date().toISOString().slice(0, 10);
  const ext = out.format === 'png' ? 'png' : 'jpg';
  let saved;
  try {
    saved = await save(ctx.op.workspaceId, {
      phone, personId, personSource, buffer: out.data, fileName: `${phone}_${stamp}_edited.${ext}`,
      mimeType: out.format === 'png' ? 'image/png' : 'image/jpeg', source: 'photo-editor', by: 'Photo Editor',
      metadata: { fromFileId: fileId, edits, width: out.width, height: out.height, sizeKB, quality: out.quality, by: 'ai' },
    });
  } catch (e: any) {
    if (e?.message === 'drive_not_connected') throw new ToolError('drive_not_connected');
    throw e;
  }
  if (ctx.auditDetails) Object.assign(ctx.auditDetails, { newFileId: saved.fileId, width: out.width, height: out.height, sizeKB });
  return ok({
    fileId: saved.fileId, link: fileLink(saved.fileId), fromFileId: fileId, fromLink: fileLink(fileId),
    personId, width: out.width, height: out.height, format: out.format, sizeKB, quality: out.quality,
  });
}

export const EDIT_IMAGE_TOOLS = [
  {
    name: 'hub_edit_image',
    description: `Crop, rotate, resize or shrink one image of a customer, and save the result as a NEW file of that customer next to the original (filed to the same person when the original is firmly filed there; a time-pinned original gives an Unsorted copy). The original is never changed. The same edit of the same file within ${DUPLICATE_MINUTES} minutes returns the copy already made (duplicate: true). Steps, in order: EXIF orientation; crop (a box in fractions 0-1 of the image as hub_view_file shows it, from the top left); rotate (90, 180 or 270 clockwise); resize (width and/or height in px, ${MIN_SIDE}-${MAX_SIDE}; fit "inside" keeps the whole image within the size and never enlarges, "cover" fills the size exactly and trims from the centre, "fill" stretches; cover and fill need both width and height); transparent areas become white; JPEG (default) or PNG; maxKB lowers the JPEG quality until the file fits. For a form photo, e.g. crop to the face, then width 213, height 213, fit cover, maxKB 100 (use the form's photoSpecs from hub_form_readiness). Look at the result with hub_view_file before you send or upload it. Returns the new file's fileId and link, its width, height and sizeKB. Background removal, whiteout and drawing are done in the Hub's Photo Editor. Needs this session's approved file_changes grant. Errors: no_edits, writes_disabled, changes_grant_required, file_not_found, no_phone, not_an_image (a PDF or other file), crop_too_small, cannot_meet_size (maxKB can't be reached), too_large (over 16 MB), unreadable_file, busy (too many edits at once; try again), drive_not_connected.`,
    inputSchema: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'The image: a fileId or its Hub link' },
        crop: {
          type: 'object',
          description: 'Fractions 0-1 of the image as viewed: left + width <= 1, top + height <= 1',
          properties: { left: { type: 'number', minimum: 0, maximum: 1 }, top: { type: 'number', minimum: 0, maximum: 1 }, width: { type: 'number', minimum: 0, maximum: 1 }, height: { type: 'number', minimum: 0, maximum: 1 } },
          required: ['left', 'top', 'width', 'height'],
          additionalProperties: false,
        },
        rotate: { type: 'integer', enum: ROTATIONS, description: 'Clockwise degrees, after the crop. Default 0' },
        width: { type: 'integer', minimum: MIN_SIDE, maximum: MAX_SIDE },
        height: { type: 'integer', minimum: MIN_SIDE, maximum: MAX_SIDE },
        fit: { type: 'string', enum: FITS, description: 'Default inside' },
        format: { type: 'string', enum: FORMATS, description: 'Default jpeg' },
        maxKB: { type: 'integer', minimum: MIN_KB, maximum: MAX_KB, description: 'JPEG: the quality is lowered until it fits. PNG: only checked' },
      },
      required: ['fileId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: (ctx: ToolContext, a: any) => editImageTool(ctx, a),
  },
] as const;
