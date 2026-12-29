/**
 * The work behind the document tools (hub_set_document_type, hub_set_tag, hub_reread_file): the
 * same functions the Hub's own routes call, with their dependencies passed in so the branches are
 * tested (doc-services.test.ts). index.ts wires the real ones.
 */
import { DOC_TYPE_LABELS } from '@cybercontrol/backend-documents';
import type { DocumentResult, HubServices } from './services.js';
import type { PrintOptions } from './print-doc.js';

type Rows = { rows: any[] };
export interface DocumentDeps {
  q: (sql: string, params: unknown[]) => Promise<Rows>;
  drive: (workspaceId: string) => Promise<unknown | null>;
  download: (drive: any, googleId: string) => Promise<Buffer>;
  applyType: (opts: {
    fileId: string; workspaceId: string; documentType: string; phone?: string | null; operatorId?: string | null;
    via?: 'ai'; keepTag?: boolean; download: () => Promise<{ buffer: Buffer }>;
  }) => Promise<{ suggested: any; needsType: boolean }>;
  cached: (fileId: string, workspaceId: string) => Promise<any>;
  extract: (buffer: Buffer, fileId: string, opts: { workspaceId: string }) => Promise<{ suggested: any; needsType?: boolean }>;
  cache: (fileId: string, workspaceId: string, suggested: any) => Promise<unknown>;
  setTag: (fileId: string, workspaceId: string, tag: string) => Promise<boolean>;
  /** The file's size in Drive (bytes), read before downloading it; null when Drive doesn't say. */
  size?: (drive: any, googleId: string) => Promise<number | null>;
  /** PDF pages as JPEGs (backend-documents renderPdfPages). */
  renderPdf?: (buffer: Buffer, opts: { maxPages: number; maxPx: number }) => Promise<Buffer[]>;
  /** Print Doc's composer (print-doc.ts composePrintPdf). */
  compose?: (images: Buffer[], opts: PrintOptions) => Promise<{ pdf: Buffer; pages: number }>;
  /** Upload a new file to the workspace's Drive (backend-drive uploadFileToDrive). */
  upload?: (drive: any, buffer: Buffer, fileName: string, mimeType: string, phone: string, by: string) => Promise<{ fileId: string }>;
  /** Remove a Drive file this code just uploaded (when its Hub row could not be written). */
  removeUpload?: (drive: any, fileId: string) => Promise<unknown>;
}

/** Print Doc pages at most (PDF pages count one each). */
export const MAX_PRINT_PAGES = 20;
/** Longest side of a rendered PDF page for Print Doc (about 200 dpi on A4). */
export const PRINT_PAGE_PX = 2400;

/** WhatsApp's document limit as the sender enforces it (backend-whatsapp MAX_FILE_BYTES). */
export const MAX_SEND_BYTES = 16 * 1024 * 1024;

const META_KEYS = new Set(['document_type', 'document_label', 'needs_type', 'qr']);
const fieldCount = (s: any) => Object.keys(s || {}).filter((k) => !META_KEYS.has(k)).length;
/** A tag that is a real choice (not empty, not the Hub's "Needs type"). */
const realTag = (t: unknown): t is string => typeof t === 'string' && t.trim() !== '' && t !== 'Needs type';

export function createDocumentServices(d: DocumentDeps): Required<Pick<HubServices, 'setDocumentType' | 'setTag' | 'rereadFile' | 'fileForSend' | 'makePrintDoc' | 'saveGeneratedFile'>> {
  /** A workspace file's row and bytes (same lookup as POST /api/process/set-document-type). */
  async function loadFile(workspaceId: string, fileId: string) {
    const { rows } = await d.q(
      'SELECT id, drive_file_id, customer_id, tag, file_name, mime_type FROM drive_files WHERE id = $1 AND workspace_id = $2',
      [fileId, workspaceId],
    );
    const row = rows[0];
    if (!row) return null;
    // Some rows store the Google id in \`id\` and leave drive_file_id empty.
    const googleId = String(row.drive_file_id || row.id || '').trim();
    const meta = { fileName: String(row.file_name || 'document'), mimeType: String(row.mime_type || 'application/octet-stream') };
    const download = async () => {
      const drive = await d.drive(workspaceId);
      if (!drive) throw new Error('drive_not_connected');
      return { buffer: await d.download(drive, googleId) };
    };
    const size = async () => {
      const drive = await d.drive(workspaceId);
      if (!drive) throw new Error('drive_not_connected');
      return d.size ? d.size(drive, googleId) : null;
    };
    return { ...meta, id: String(row.id), phone: (row.customer_id as string | null) ?? null, tag: (row.tag as string | null) ?? null, download, size };
  }
  const tagOf = async (workspaceId: string, fileId: string): Promise<string | null> =>
    (await d.q('SELECT tag FROM drive_files WHERE id = $1 AND workspace_id = $2', [fileId, workspaceId])).rows[0]?.tag ?? null;

  return {
    async setDocumentType(workspaceId, fileId, documentType, userId): Promise<DocumentResult | null> {
      const f = await loadFile(workspaceId, fileId);
      if (!f) return null;
      const r = await d.applyType({ fileId: f.id, workspaceId, documentType, phone: f.phone, operatorId: userId, via: 'ai', download: f.download });
      return { documentType, tag: DOC_TYPE_LABELS[documentType] || documentType, needsType: r.needsType, fieldCount: fieldCount(r.suggested) };
    },
    setTag: (workspaceId, fileId, tag) => d.setTag(fileId, workspaceId, tag),
    /**
     * Print Doc from stored files: each file read once (a repeated id is a copy of the same pages),
     * a PDF rendered at most PRINT_PAGE_PX on its long side, at most MAX_PRINT_PAGES pages. Any
     * failure to read or render an input is unreadable_file; Drive not connected is its own code.
     */
    async makePrintDoc(workspaceId, fileIds, opts) {
      if (!d.renderPdf || !d.compose) return { ok: false, code: 'not_available' };
      const pagesOf = new Map<string, Buffer[]>();
      const images: Buffer[] = [];
      try {
        for (const id of fileIds) {
          let pages = pagesOf.get(id);
          if (!pages) {
            const f = await loadFile(workspaceId, id);
            if (!f) return { ok: false, code: 'file_not_found' };
            const { buffer } = await f.download();
            pages = buffer.subarray(0, 4).toString('latin1') === '%PDF'
              ? await d.renderPdf(buffer, { maxPages: MAX_PRINT_PAGES - images.length + 1, maxPx: PRINT_PAGE_PX })
              : [buffer];
            pagesOf.set(id, pages);
          }
          images.push(...pages);
          if (images.length > MAX_PRINT_PAGES) return { ok: false, code: 'too_many_pages' };
        }
        const out = await d.compose(images, opts);
        return { ok: true, pdf: out.pdf, pages: out.pages };
      } catch (e: any) {
        if (e?.message === 'drive_not_connected') return { ok: false, code: 'drive_not_connected' };
        console.warn('[OperatorMcp] print doc not made:', e?.message);
        return { ok: false, code: 'unreadable_file' };
      }
    },

    /**
     * Save a generated file (Print Doc, an edited image) as a new file of the phone, as POST /api/customers/upload
     * does (provenance in source / source_metadata), filed to the person with the given firm source
     * (default operator). Callers pass a person only when their inputs are firmly filed there: a
     * time pin is a guess and must not become a firm filing on a copy. If the Hub row can't be written, the uploaded Drive file is removed, so
     * no file with a shared link is left without a Hub row.
     */
    async saveGeneratedFile(workspaceId, file) {
      if (!d.upload) throw new Error('not_available');
      const drive = await d.drive(workspaceId);
      if (!drive) throw new Error('drive_not_connected');
      const { fileId } = await d.upload(drive, file.buffer, file.fileName, file.mimeType, file.phone, file.by || 'Print Doc');
      try {
        await d.q(
          `INSERT INTO drive_files(id, workspace_id, file_name, customer_id, customer_name, file_url, uploaded_at, source, source_metadata, mime_type, drive_file_id, person_id, person_source)
           VALUES($1,$2,$3,$4,'',$5,now(),$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING`,
          [fileId, workspaceId, file.fileName, file.phone, `https://drive.google.com/thumbnail?id=${fileId}&sz=w200`, file.source,
            JSON.stringify(file.metadata), file.mimeType, fileId, file.personId, file.personId ? (file.personSource || 'operator') : null],
        );
      } catch (e) {
        await Promise.resolve(d.removeUpload?.(drive, fileId)).catch((err: any) => console.warn('[OperatorMcp] print doc upload left in Drive:', err?.message));
        throw e;
      }
      return { fileId: String(fileId) };
    },

    /** The bytes to send on WhatsApp. The size is checked in Drive first, so a file over the limit
     *  is never downloaded (and checked again after, when Drive gave no size). */
    async fileForSend(workspaceId, fileId) {
      const f = await loadFile(workspaceId, fileId);
      if (!f) return null;
      const size = await f.size();
      if (size != null && size > MAX_SEND_BYTES) throw new Error('too_large');
      const { buffer } = await f.download();
      if (buffer.length > MAX_SEND_BYTES) throw new Error('too_large');
      return { buffer, fileName: f.fileName, mimeType: f.mimeType };
    },
    async rereadFile(workspaceId, fileId): Promise<DocumentResult | null> {
      const f = await loadFile(workspaceId, fileId);
      if (!f) return null;
      const cached = await d.cached(f.id, workspaceId);
      const dt = cached?.document_type;
      const operatorType = dt?.source === 'operator' ? String(dt.value || '') : '';
      if (operatorType) {
        // Keep the operator's type: read again as that type, with the operator's marks and filing.
        // applyType writes the type's label as the tag; a tag a person set by hand is kept instead
        // (keepTag: the tag is not written at all, so nothing can be lost between two writes).
        const label = DOC_TYPE_LABELS[operatorType] || operatorType;
        const keepTag = realTag(f.tag) && f.tag !== label;
        const r = await d.applyType({
          fileId: f.id, workspaceId, documentType: operatorType, phone: f.phone, operatorId: dt.correctedBy ?? null,
          ...(dt.via === 'ai' ? { via: 'ai' as const } : {}), ...(keepTag ? { keepTag: true } : {}), download: f.download,
        });
        return { documentType: operatorType, tag: await tagOf(workspaceId, f.id), needsType: r.needsType, fieldCount: fieldCount(r.suggested) };
      }
      // As POST /api/process/extract with force: classify and extract, then cache (the cache keeps operator tags).
      const { buffer } = await f.download();
      const { suggested, needsType } = await d.extract(buffer, f.id, { workspaceId });
      if (Object.keys(suggested || {}).length) await d.cache(f.id, workspaceId, suggested);
      return { documentType: suggested?.document_type?.value ?? null, tag: await tagOf(workspaceId, f.id), needsType: !!needsType, fieldCount: fieldCount(suggested) };
    },
  };
}
