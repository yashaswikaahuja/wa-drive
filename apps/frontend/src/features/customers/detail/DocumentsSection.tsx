/**
 * Documents of the open person: theirs, files on this phone not filed to anyone, or the whole family.
 * A tile opens the shared media viewer. "Read details" runs extraction and opens the review dialog.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { File as FileIcon, Sparkle, UploadSimple } from '@phosphor-icons/react';
import { MediaViewer, displayName, type MediaViewerFile } from '@cybercontrol/media-viewer';
import api, { API_URL } from '../../../shared/api';
import { getCachedBlob } from '../../../shared/fileCache';
import { useAuthStore } from '../../auth/store';
import PdfThumb from '../../files/PdfThumb';
import { ago, type DriveFile } from '../model/types';

type Scope = 'person' | 'unfiled' | 'all';

const driveIdOf = (f: DriveFile) => f.driveFileId || f.id;
const isPdf = (f: DriveFile) => /pdf/i.test(f.mimeType || '') || /\.pdf$/i.test(f.fileName || '');
const isImage = (f: DriveFile) => /^image\//i.test(f.mimeType || '') || /\.(jpe?g|png|gif|webp|heic)$/i.test(f.fileName || '');
const tokenQ = () => `token=${encodeURIComponent(useAuthStore.getState().accessToken || '')}`;
const thumbUrl = (f: DriveFile) => `${API_URL}/drive/thumb/${driveIdOf(f)}?${tokenQ()}`;

async function fileBlob(f: DriveFile): Promise<Blob> {
  const id = driveIdOf(f);
  return getCachedBlob(id, async () => {
    const res = await api.get(`/drive/download/${id}`, { responseType: 'blob', skipErrorToast: true } as any);
    const type = String(res.headers['content-type'] ?? 'application/octet-stream');
    if (type.includes('application/json')) throw new Error('Could not open the file');
    return new Blob([res.data], { type });
  });
}

function Thumb({ f }: { f: DriveFile }) {
  const [broken, setBroken] = useState(false);
  if (isPdf(f)) return <PdfThumb fileId={driveIdOf(f)} driveThumbUrl={f.fileUrl} />;
  if (isImage(f) && !broken) return <img src={thumbUrl(f)} alt="" loading="lazy" onError={() => setBroken(true)} />;
  return <FileIcon size={30} className="hub-muted" aria-hidden />;
}

export function DocumentsSection({ files, loading, error, personId, personName, uploading, extractingId, onUpload, onExtract, onDelete, hideUpload = false }: {
  files: DriveFile[];
  loading: boolean;
  error: string;
  personId: string;
  personName: string;
  uploading: boolean;
  extractingId: string | null;
  onUpload: (file: File) => void;
  onExtract: (f: DriveFile) => void;
  onDelete: (f: DriveFile) => void;
  /** Phone: the bottom bar has the Upload button. */
  hideUpload?: boolean;
}) {
  const counts = useMemo(() => ({
    person: files.filter((f) => f.personId === personId).length,
    unfiled: files.filter((f) => !f.personId).length,
    all: files.length,
  }), [files, personId]);
  const [scope, setScope] = useState<Scope>('person');
  // A person with nothing filed yet: show what is on the phone instead of an empty grid. Chosen
  // when the person opens; a later change (a delete) only moves on if the chosen group empties.
  const pick = () => (counts.person ? 'person' : counts.unfiled ? 'unfiled' : 'all');
  const filesSeen = files.length > 0;
  useEffect(() => { setScope(pick()); }, [personId, filesSeen]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (counts[scope] === 0 && counts.all > 0) setScope(pick()); }, [counts]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = files.filter((f) => (scope === 'all' ? true : scope === 'person' ? f.personId === personId : !f.personId));
  const [preview, setPreview] = useState<{ file: DriveFile; view: MediaViewerFile } | null>(null);
  const urls = useRef(new Map<string, string>());
  useEffect(() => () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); }, []);

  const open = async (f: DriveFile) => {
    const kind = isPdf(f) ? 'pdf' : isImage(f) ? 'image' : null;
    const cached = urls.current.get(f.id);
    if (!kind) {
      // Open the tab inside the click, or popup blockers stop it after the download.
      const tab = window.open('', '_blank');
      try {
        const url = cached || URL.createObjectURL(await fileBlob(f));
        urls.current.set(f.id, url);
        if (tab) tab.location.href = url; else window.location.assign(url);
      } catch { tab?.close(); }
      return;
    }
    const placeholder = thumbUrl(f);
    setPreview({ file: f, view: { id: f.id, fileName: f.fileName, url: cached || placeholder, kind, placeholderUrl: placeholder, ready: !!cached } });
    if (cached) return;
    try {
      const url = URL.createObjectURL(await fileBlob(f));
      urls.current.set(f.id, url);
      setPreview((p) => (p && p.file.id === f.id ? { ...p, view: { ...p.view, url, ready: true } } : p));
    } catch { /* keep the thumbnail on screen */ }
  };
  const index = preview ? shown.findIndex((f) => f.id === preview.file.id) : -1;
  const step = (d: number) => { if (index >= 0 && shown.length) void open(shown[(index + d + shown.length) % shown.length]); };

  return (
    <section aria-labelledby="cx-docs-h" className="hub-card p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="cx-docs-h" className="text-[14px] font-semibold hub-ink flex-1">Documents</h2>
        {!hideUpload && <label className={`hub-btn max-w-full ${uploading ? 'opacity-60 pointer-events-none' : ''}`}>
          <UploadSimple size={15} aria-hidden className="shrink-0" />
          <span className="truncate">{uploading ? 'Uploading…' : <>Upload<span className="sr-only"> for {personName}</span></>}</span>
          <input type="file" accept="image/*,.pdf" className="sr-only" disabled={uploading}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onUpload(f); }} />
        </label>}
      </div>
      {/* The groups only matter when the phone has files that are not this person's. */}
      {counts.all > counts.person && (
        <div className="hub-seg" role="group" aria-label="Which documents">
          <button type="button" aria-pressed={scope === 'person'} onClick={() => setScope('person')}>
            <span className="inline-block max-w-[7rem] truncate align-bottom">{personName.split(/\s+/)[0]}</span> ({counts.person})
          </button>
          <button type="button" aria-pressed={scope === 'unfiled'} onClick={() => setScope('unfiled')}>Not filed ({counts.unfiled})</button>
          <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')} title="Everyone on this phone">All ({counts.all})</button>
        </div>
      )}
      {loading ? (
        <div className="cx-docs" aria-busy="true" aria-label="Loading documents">{[0, 1, 2].map((i) => <div key={i} className="hub-skel aspect-[4/3]" />)}</div>
      ) : error ? (
        <p role="alert" className="text-[13px] hub-muted">{error}</p>
      ) : !shown.length ? (
        <div className="py-3 text-center text-[13px] hub-muted">
          {files.length ? 'Nothing here. Pick another group above.' : 'No documents yet. Upload a scan, or the customer can send them on WhatsApp.'}
        </div>
      ) : (
        <ul className="cx-docs" aria-label="Documents">
          {shown.map((f) => (
            <li key={f.id} className="cx-tile">
              <button type="button" className="cx-thumb w-full" onClick={() => void open(f)} aria-label={`Open ${displayName(f.fileName)}`}><Thumb f={f} /></button>
              <div className="p-2.5 min-w-0">
                <p className="text-[12px] font-semibold hub-ink truncate" title={displayName(f.fileName)}>{f.tag || displayName(f.fileName)}</p>
                <p className="text-[11px] hub-muted">{ago(f.timestamp)}</p>
                <button type="button" className="hub-link text-[12px] mt-1.5 inline-flex items-center gap-1" disabled={!!extractingId} onClick={() => onExtract(f)}>
                  <Sparkle size={12} weight="fill" aria-hidden /> {extractingId === f.id ? 'Reading…' : 'Read details'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <MediaViewer
        file={preview?.view || null}
        items={shown.map((f) => ({ id: f.id, fileName: f.fileName, kind: isPdf(f) ? 'pdf' : isImage(f) ? 'image' : 'other' }))}
        index={index}
        opening={!!preview && preview.view.ready === false}
        onClose={() => setPreview(null)}
        onPrev={() => step(-1)}
        onNext={() => step(1)}
        onSelectItem={(id) => { const f = shown.find((x) => x.id === id); if (f) void open(f); }}
        onDelete={preview ? () => { const f = preview.file; setPreview(null); onDelete(f); } : undefined}
        showDelete
        renderStripThumb={(item) => { const f = shown.find((x) => x.id === item.id); return f ? <Thumb f={f} /> : null; }}
      />
    </section>
  );
}
