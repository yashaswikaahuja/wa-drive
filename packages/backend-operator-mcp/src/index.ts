import { pool, authMiddleware } from '@cybercontrol/backend-core';
import { checkDriveGrant, getDriveForWorkspace, downloadFileFromDrive, setOperatorTag, uploadFileToDrive } from '@cybercontrol/backend-drive';
import { composePrintPdf } from './print-doc.js';
import {
  loadDocumentConflicts, renderPdfPages, applyConfirmedDocumentType, getCachedExtraction, extractFromBuffer,
  cacheExtraction, deriveProfile,
} from '@cybercontrol/backend-documents';
import type { HubServices } from './services.js';
import { createDocumentServices, type DocumentDeps } from './doc-services.js';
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


/** The real work behind the document tools (createDocumentServices). Tests pass fakes. */
const documentDeps: DocumentDeps = {
  q: (sql, params) => pool.query(sql, params as any[]),
  drive: getDriveForWorkspace,
  download: downloadFileFromDrive,
  applyType: applyConfirmedDocumentType,
  cached: getCachedExtraction,
  extract: extractFromBuffer,
  cache: cacheExtraction,
  setTag: setOperatorTag,
  renderPdf: (buffer, o) => renderPdfPages(buffer, { maxPages: o.maxPages, maxPx: o.maxPx }),
  compose: composePrintPdf,
  upload: (drive, buffer, fileName, mimeType, phone, by) => uploadFileToDrive(drive, buffer, fileName, mimeType, phone, by),
  removeUpload: (drive, fileId) => drive.files.delete({ fileId, supportsAllDrives: true }),
  async size(drive, googleId) {
    const r = await drive.files.get({ fileId: googleId, fields: 'size', supportsAllDrives: true });
    const n = Number(r?.data?.size);
    return Number.isFinite(n) ? n : null;
  },
};

/** The document tools' work: the same functions the Hub's own routes call. */
export const documentServices: HubServices = {
  ...createDocumentServices(documentDeps),
  async profileFieldKeys(workspaceId, phone, personName, savedData, personId) {
    // Same person key and "has a value" rule as GET /persons/:id and GET /forms/readiness/:phone
    // (a value counts when it is truthy, so 0 and '' count as missing there and here).
    const personKey = personName.toLowerCase().replace(/[^a-z\u0900-\u097F]/g, '').trim();
    const data = await deriveProfile(workspaceId, phone, personKey, savedData || {}, { personId });
    return Object.entries(data).filter(([, v]) => !!(v && typeof v === 'object' ? (v as any).value : v)).map(([k]) => k);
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
