/**
 * The work behind the document tools (hub_set_document_type, hub_set_tag, hub_reread_file): the
 * same functions the Hub's own routes call, with their dependencies passed in so the branches are
 * tested (doc-services.test.ts). index.ts wires the real ones.
 */
import { DOC_TYPE_LABELS } from '@cybercontrol/backend-documents';
import type { DocumentResult, HubServices } from './services.js';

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
}

const META_KEYS = new Set(['document_type', 'document_label', 'needs_type', 'qr']);
const fieldCount = (s: any) => Object.keys(s || {}).filter((k) => !META_KEYS.has(k)).length;
/** A tag that is a real choice (not empty, not the Hub's "Needs type"). */
const realTag = (t: unknown): t is string => typeof t === 'string' && t.trim() !== '' && t !== 'Needs type';

export function createDocumentServices(d: DocumentDeps): Required<Pick<HubServices, 'setDocumentType' | 'setTag' | 'rereadFile'>> {
  /** A workspace file's row and bytes (same lookup as POST /api/process/set-document-type). */
  async function loadFile(workspaceId: string, fileId: string) {
    const { rows } = await d.q(
      'SELECT id, drive_file_id, customer_id, tag FROM drive_files WHERE id = $1 AND workspace_id = $2',
      [fileId, workspaceId],
    );
    const row = rows[0];
    if (!row) return null;
    // Some rows store the Google id in \`id\` and leave drive_file_id empty.
    const googleId = String(row.drive_file_id || row.id || '').trim();
    const download = async () => {
      const drive = await d.drive(workspaceId);
      if (!drive) throw new Error('drive_not_connected');
      return { buffer: await d.download(drive, googleId) };
    };
    return { id: String(row.id), phone: (row.customer_id as string | null) ?? null, tag: (row.tag as string | null) ?? null, download };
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
