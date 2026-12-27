import { pool, authMiddleware } from '@cybercontrol/backend-core';
import { checkDriveGrant, getDriveForWorkspace, downloadFileFromDrive, setOperatorTag, uploadFileToDrive } from '@cybercontrol/backend-drive';
import { composePrintPdf } from './print-doc.js';
import {
  loadDocumentConflicts, renderPdfPages, applyConfirmedDocumentType, getCachedExtraction, extractFromBuffer,
  cacheExtraction, DOC_TYPE_LABELS, deriveProfile,
} from '@cybercontrol/backend-documents';
import type { DocumentResult, HubServices } from './services.js';
import { createAiAppsRouter } from './admin.js';
import { toViewJpeg } from './image.js';
import { createOperatorMcpRouter } from './routes.js';
import type { ToolContext } from './tools.js';
import { pruneAudit } from './store.js';

export { createOperatorMcpRouter } from './routes.js';
export { createAiAppsRouter } from './admin.js';
export { TOOLS, toolDefinitions } from './tools.js';
export * from './mask.js';

/** Drive status exactly as GET /api/drive/status reports it. */
async function driveStatus(workspaceId: string): Promise<{ connected: boolean; revoked?: boolean }> {
  const r = await pool.query(
    "SELECT key, value FROM workspace_secrets WHERE workspace_id=$1 AND key IN ('drive_refresh_token','drive_revoked_at')",
    [workspaceId],
  );
  const keys: Record<string, string> = {};
  r.rows.forEach((row: any) => (keys[row.key] = row.value));
  if (keys.drive_revoked_at) return { connected: false, revoked: true };
  if (keys.drive_refresh_token) {
    const grant = await checkDriveGrant(workspaceId, keys.drive_refresh_token);
    return grant === 'revoked' ? { connected: false, revoked: true } : { connected: true };
  }
  return { connected: !!(await getDriveForWorkspace(workspaceId)) };
}

/** One page of a stored file as a view JPEG (hub_view_file). The caller checked the file is the workspace's. */
async function viewFile(workspaceId: string, fileId: string, _mime: string | null, page: number) {
  const drive = await getDriveForWorkspace(workspaceId);
  if (!drive) throw new Error('drive not connected');
  const bytes = await downloadFileFromDrive(drive, fileId);
  if (bytes.slice(0, 4).toString('latin1') === '%PDF') {
    const pages = await renderPdfPages(bytes, { dpi: 110, maxPages: 3 });
    if (page > pages.length) throw new Error('page_out_of_range');
    return { data: await toViewJpeg(pages[page - 1]!), page, pages: pages.length };
  }
  if (page !== 1) throw new Error('page_out_of_range');
  return { data: await toViewJpeg(bytes), page: 1, pages: 1 };
}

const META_KEYS = new Set(['document_type', 'document_label', 'needs_type', 'qr']);
const fieldCount = (s: any) => Object.keys(s || {}).filter((k) => !META_KEYS.has(k)).length;

/** A workspace file's row and bytes (same lookup as POST /api/process/set-document-type). */
async function loadFile(workspaceId: string, fileId: string) {
  const { rows } = await pool.query(
    'SELECT id, drive_file_id, customer_id FROM drive_files WHERE id = $1 AND workspace_id = $2',
    [fileId, workspaceId],
  );
  const row = rows[0];
  if (!row) return null;
  // Some rows store the Google id in `id` and leave drive_file_id empty.
  const googleId = String(row.drive_file_id || row.id || '').trim();
  const download = async () => {
    const drive = await getDriveForWorkspace(workspaceId);
    if (!drive) throw new Error('drive not connected');
    return { buffer: await downloadFileFromDrive(drive, googleId) };
  };
  return { id: String(row.id), phone: (row.customer_id as string | null) ?? null, download };
}

async function tagOf(workspaceId: string, fileId: string): Promise<string | null> {
  const { rows } = await pool.query('SELECT tag FROM drive_files WHERE id = $1 AND workspace_id = $2', [fileId, workspaceId]);
  return rows[0]?.tag ?? null;
}

/** The document tools' work: the same functions the Hub's own routes call. */
export const documentServices: HubServices = {
  async setDocumentType(workspaceId, fileId, documentType, userId): Promise<DocumentResult | null> {
    const f = await loadFile(workspaceId, fileId);
    if (!f) return null;
    const r = await applyConfirmedDocumentType({ fileId: f.id, workspaceId, documentType, phone: f.phone, operatorId: userId, download: f.download });
    return { documentType, tag: DOC_TYPE_LABELS[documentType] || documentType, needsType: r.needsType, fieldCount: fieldCount(r.suggested) };
  },
  setTag: (workspaceId, fileId, tag) => setOperatorTag(fileId, workspaceId, tag),
  async makePrintDoc(workspaceId, fileIds, opts) {
    const MAX_PAGES = 20;
    const images: Buffer[] = [];
    for (const id of fileIds) {
      const f = await loadFile(workspaceId, id);
      if (!f) return { ok: false, code: 'file_not_found' };
      const { buffer } = await f.download();
      if (buffer.subarray(0, 4).toString('latin1') === '%PDF') {
        const pages = await renderPdfPages(buffer, { dpi: 150, maxPages: MAX_PAGES - images.length + 1 });
        images.push(...pages);
      } else {
        images.push(buffer);
      }
      if (images.length > MAX_PAGES) return { ok: false, code: 'too_many_pages' };
    }
    try {
      const out = await composePrintPdf(images, opts);
      return { ok: true, pdf: out.pdf, pages: out.pages };
    } catch (e: any) {
      console.warn('[OperatorMcp] print doc not made:', e?.message);
      return { ok: false, code: 'unreadable_file' };
    }
  },
  async saveGeneratedFile(workspaceId, file) {
    const drive = await getDriveForWorkspace(workspaceId);
    if (!drive) throw new Error('drive not connected');
    const { fileId } = await uploadFileToDrive(drive, file.buffer, file.fileName, file.mimeType, file.phone, 'Print Doc');
    // As POST /api/customers/upload (provenance, never in WhatsApp received media), filed to the
    // person as the operator's choice when the tool found one person.
    await pool.query(
      `INSERT INTO drive_files(id, workspace_id, file_name, customer_id, customer_name, file_url, uploaded_at, source, source_metadata, mime_type, drive_file_id, person_id, person_source)
       VALUES($1,$2,$3,$4,'',$5,now(),$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING`,
      [fileId, workspaceId, file.fileName, file.phone, `https://drive.google.com/thumbnail?id=${fileId}&sz=w200`, file.source,
        JSON.stringify(file.metadata), file.mimeType, fileId, file.personId, file.personId ? 'operator' : null],
    );
    return { fileId: String(fileId) };
  },
  async fileForSend(workspaceId, fileId) {
    const f = await loadFile(workspaceId, fileId);
    if (!f) return null;
    const { rows } = await pool.query('SELECT file_name, mime_type FROM drive_files WHERE id = $1 AND workspace_id = $2', [f.id, workspaceId]);
    const { buffer } = await f.download();
    return { buffer, fileName: String(rows[0]?.file_name || 'document'), mimeType: String(rows[0]?.mime_type || 'application/octet-stream') };
  },
  async profileFieldKeys(workspaceId, phone, personName, savedData) {
    // Same person key as GET /persons/:id and GET /forms/readiness/:phone.
    const personKey = personName.toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '').trim();
    const data = await deriveProfile(workspaceId, phone, personKey, savedData || {});
    return Object.entries(data).filter(([, v]) => { const val = v && typeof v === 'object' ? (v as any).value : v; return val != null && val !== ''; }).map(([k]) => k);
  },
  async rereadFile(workspaceId, fileId): Promise<DocumentResult | null> {
    const f = await loadFile(workspaceId, fileId);
    if (!f) return null;
    const cached = await getCachedExtraction(f.id, workspaceId);
    const operatorType = cached?.document_type?.source === 'operator' ? String(cached.document_type.value || '') : '';
    if (operatorType) {
      // Keep the operator's type: read again as that type, with the operator's marks and filing.
      const r = await applyConfirmedDocumentType({ fileId: f.id, workspaceId, documentType: operatorType, phone: f.phone, operatorId: cached.document_type.correctedBy ?? null, download: f.download });
      return { documentType: operatorType, tag: await tagOf(workspaceId, f.id), needsType: r.needsType, fieldCount: fieldCount(r.suggested) };
    }
    // As POST /api/process/extract with force: classify and extract, then cache (the cache keeps operator tags).
    const { buffer } = await f.download();
    const { suggested, needsType } = await extractFromBuffer(buffer, f.id, { workspaceId });
    if (Object.keys(suggested || {}).length) await cacheExtraction(f.id, workspaceId, suggested);
    return { documentType: suggested?.document_type?.value ?? null, tag: await tagOf(workspaceId, f.id), needsType: !!needsType, fieldCount: fieldCount(suggested) };
  },
};

/** Settings -> AI apps for the Hub web app, mounted at /api/ai-apps (normal Hub login). */
export function aiAppsRoutes() {
  return createAiAppsRouter({ q: (sql, params) => pool.query(sql, params), auth: authMiddleware as any });
}
/**
 * The router mounted at /api/operator-mcp, wired to the Hub's pool and services. The write
 * tools' work comes from the app (apps/backend passes backend-customers' moveFilesToPerson and
 * deleteEmptyPerson), so this package does not depend on backend-customers.
 */
export default function operatorMcpRoutes(writes: { moveFiles?: ToolContext['moveFiles']; deletePerson?: ToolContext['deletePerson']; services?: HubServices } = {}) {
  const q = (sql: string, params?: any[]) => pool.query(sql, params);
  // Audit rows are kept 90 days: prune once a day (and shortly after boot).
  setTimeout(() => { void pruneAudit(q); }, 60_000).unref();
  setInterval(() => { void pruneAudit(q); }, 24 * 3600_000).unref();
  return createOperatorMcpRouter({
    q,
    driveStatus,
    viewFile,
    conflicts: (ws, personId, phone, personKey) => loadDocumentConflicts(ws, personId, phone, personKey) as any,
    moveFiles: writes.moveFiles,
    deletePerson: writes.deletePerson,
    services: { ...documentServices, ...writes.services },
  });
}
