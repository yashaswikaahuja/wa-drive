/**
 * Print Doc's start screen, shown when it opens without a document: job shortcuts and every way
 * to bring files in (the customer's files, this computer, the camera, a blank page). Picked files
 * open in the editor through the URL (fileId / fileIds, or ?local= for files not in Drive), so the
 * editor has one way in. Jobs Print Doc does not do yet open their own screen (Photo Editor,
 * Print Sheet, PDF Tools) until the later steps move them in (docs/decisions/one-operator-tool.md).
 */
import { useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Camera, Copy, File as FileIcon, FilePdf, Folders, IdentificationCard, Image as ImageIcon,
  Scan, Signature, UploadSimple,
} from '@phosphor-icons/react';
import PrintDocFilePicker, { type PickedFiles } from './PrintDocFilePicker';
import { holdLocalFiles, printableFiles } from './printDocLocalFiles';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--marigold))]';

function Tile({ icon, title, hint, onClick, ...rest }: { icon: ReactNode; title: string; hint: string; onClick: () => void } & Record<`data-${string}`, string>) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors hover:border-[hsl(var(--marigold)/0.55)] ${FOCUS}`}
      style={{ borderColor: 'hsl(var(--pt-border))', background: 'hsl(var(--pt-card))', color: 'hsl(var(--ink))' }}
      {...rest}
    >
      <span className="grid place-items-center w-9 h-9 rounded-lg shrink-0" style={{ background: 'hsl(var(--marigold) / 0.16)', color: 'hsl(var(--marigold-deep))' }}>
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs mt-0.5 leading-snug" style={{ color: 'hsl(var(--pt-muted))' }}>{hint}</span>
      </span>
    </button>
  );
}

export default function PrintDocStart({ phone, name, from, paper }: { phone: string; name: string; from: string; paper: string }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [picker, setPicker] = useState<null | 'files' | 'cards'>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  /** The editor's URL: the customer and where to go back, plus what to open. */
  const editorUrl = (open: Record<string, string>, who = { phone, name }) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(open)) if (v) q.set(k, v);
    if (who.phone) q.set('phone', who.phone);
    if (who.name) q.set('name', who.name);
    if (from) q.set('from', from);
    q.set('paper', paper || 'a4');
    return `${pathname}?${q}`;
  };
  /** Another Photos screen, with the same customer. */
  const screen = (to: string) => {
    const q = new URLSearchParams();
    if (phone) q.set('phone', phone);
    if (name) q.set('name', name);
    navigate(`/app/photos/${to}${q.toString() ? `?${q}` : ''}`);
  };
  const openPicked = (p: PickedFiles) => {
    setPicker(null);
    const [first, ...rest] = p.driveIds;
    navigate(editorUrl({ fileId: first!, fileIds: rest.join(','), docType: p.docType }, { phone: p.phone, name: p.name || name }));
  };
  const openLocal = (list: FileList | null) => {
    const files = printableFiles(list);
    if (!files.length) return;
    navigate(editorUrl({ local: holdLocalFiles(files) }));
  };
  const who = name || phone;

  return (
    <div className="h-full overflow-y-auto" data-print-doc-start="1">
      <div className="max-w-3xl mx-auto p-4 md:p-6">
        <div className="flex items-center gap-2 mb-1">
          {from && (
            <button type="button" aria-label="Back" className={`p-1.5 -ml-1.5 rounded-md ${FOCUS}`} onClick={() => navigate(from)}>
              <ArrowLeft size={18} />
            </button>
          )}
          <h1 className="text-lg font-semibold" style={{ color: 'hsl(var(--ink))' }}>Print Doc</h1>
        </div>
        <p className="text-sm mb-5" style={{ color: 'hsl(var(--pt-muted))' }}>
          {who ? `For ${who}. ` : 'No customer yet: picking their files sets the customer. '}
          Bring in photos or PDFs, fix them, then print or save.
        </p>

        <h2 className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: 'hsl(var(--pt-muted))' }}>Job</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-6">
          <Tile data-print-doc-job="print" icon={<Copy size={20} />} title="Xerox / Print" hint="Documents on A4 or 4x6, copies, several per sheet" onClick={() => setPicker('files')} />
          <Tile data-print-doc-job="aadhaar" icon={<IdentificationCard size={20} />} title="Aadhaar both sides" hint="Front and back of a card on one sheet, at real size. Tap the front first" onClick={() => setPicker('cards')} />
          <Tile data-print-doc-job="scan" icon={<Scan size={20} />} title="Scan" hint="Photograph a paper; its edges are found and straightened" onClick={() => cameraRef.current?.click()} />
          <Tile data-print-doc-job="photo" icon={<ImageIcon size={20} />} title="Form photo / signature" hint="Photo Editor: background, size and KB for a portal" onClick={() => screen('portal')} />
          <Tile data-print-doc-job="sheet" icon={<Folders size={20} />} title="Passport photo sheet" hint="Print Sheet: many photos on 4x6 or A4" onClick={() => screen('print')} />
          <Tile data-print-doc-job="pdf" icon={<FilePdf size={20} />} title="PDF for a portal" hint="PDF Tools: merge, split, compress, resize" onClick={() => screen('pdf')} />
        </div>

        <h2 className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: 'hsl(var(--pt-muted))' }}>Bring in</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <Tile data-print-doc-source="files" icon={<Folders size={20} />} title={who ? 'Their files' : 'Customer files'} hint="WhatsApp and uploads" onClick={() => setPicker('files')} />
          <Tile data-print-doc-source="upload" icon={<UploadSimple size={20} />} title="This computer" hint="Photos or PDFs" onClick={() => uploadRef.current?.click()} />
          <Tile data-print-doc-source="camera" icon={<Camera size={20} />} title="Camera" hint="Take a photo" onClick={() => cameraRef.current?.click()} />
          <Tile data-print-doc-source="blank" icon={<FileIcon size={20} />} title="Blank page" hint="Type or draw" onClick={() => navigate(editorUrl({ blank: '1' }))} />
        </div>
        <p className="flex items-center gap-1.5 text-xs mt-4" style={{ color: 'hsl(var(--pt-muted))' }}>
          <Signature size={14} aria-hidden /> Nothing is changed in the customer's files; prints and saves are new files.
        </p>
      </div>

      <input ref={uploadRef} type="file" multiple accept="image/*,application/pdf" className="hidden" data-print-doc-upload-input="1"
        onChange={(e) => { openLocal(e.target.files); e.target.value = ''; }} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" data-print-doc-camera-input="1"
        onChange={(e) => { openLocal(e.target.files); e.target.value = ''; }} />
      <PrintDocFilePicker
        open={picker !== null}
        phone={phone}
        cardsOnly={picker === 'cards'}
        onClose={() => setPicker(null)}
        onPick={openPicked}
      />
    </div>
  );
}
