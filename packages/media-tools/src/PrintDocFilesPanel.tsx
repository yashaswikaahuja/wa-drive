/**
 * Print Doc's Files panel: every way to bring files into the open document.
 *   - Add pages: the customer's files (WhatsApp and uploads), this computer (photos and PDFs),
 *     the camera, Aadhaar both sides (front first) and a blank page.
 *   - On this page: an image from this computer or from File Manager, placed on the open page.
 * The editor decides where the files go (DocumentPrintPage `bringIn`): an untouched blank
 * document opens them as a new document, otherwise they are added after the last page.
 */
import { useRef, useState, type ReactNode } from 'react';
import {
  Camera,
  FilePlus,
  FolderOpen,
  Folders,
  IdentificationCard,
  Image as ImageIcon,
  UploadSimple,
} from '@phosphor-icons/react';
import PrintDocFilePicker, { type PickedFiles } from './PrintDocFilePicker';
import { printableFiles } from './printDocLocalFiles';
import PrintDocCameraModal, { hasNativeCameraInput } from './PrintDocCameraModal';

export type BringIn =
  | { kind: 'drive'; picked: PickedFiles }
  | { kind: 'local'; files: File[] };

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--marigold))] focus-visible:ring-offset-1 focus-visible:ring-offset-[hsl(var(--pt-card))]';
const idle =
  '[@media(hover:hover){&:hover}]:bg-[hsl(var(--pt-secondary))] active:bg-[hsl(var(--pt-secondary))] disabled:!bg-transparent';

function Source({
  icon, label, hint, onClick, disabled, data,
}: { icon: ReactNode; label: string; hint: string; onClick: () => void; disabled?: boolean; data: Record<string, string> }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={hint}
      {...data}
      className={`flex items-center gap-2.5 w-full min-h-[48px] px-2 py-1.5 rounded-lg text-left transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${idle} ${focusRing}`}
      style={{ color: 'hsl(var(--pt-ink))' }}
    >
      <span
        className="grid place-items-center w-8 h-8 rounded-md shrink-0"
        style={{ background: 'hsl(var(--marigold) / 0.14)', color: 'hsl(var(--marigold-deep))' }}
      >
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-xs font-semibold">{label}</span>
        <span className="block text-[11px] leading-snug truncate" style={{ color: 'hsl(var(--pt-muted))' }}>{hint}</span>
      </span>
    </button>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] select-none mt-1" style={{ color: 'hsl(var(--pt-muted))' }}>
      {children}
    </h3>
  );
}

export default function PrintDocFilesPanel({
  phone,
  name,
  busy,
  onBringIn,
  onAddPage,
  onImage,
  onFileManagerImage,
  phoneLayout,
  onDone,
}: {
  /** Customer phone: the picker shows only their files. */
  phone: string;
  name: string;
  busy: boolean;
  onBringIn: (what: BringIn) => void;
  onAddPage: () => void;
  /** Image from this computer, placed on the open page (the editor's image input). */
  onImage: () => void;
  /** Image from File Manager, placed on the open page. */
  onFileManagerImage: () => void;
  /** In the phone "More" sheet: the bottom bar already has Image. */
  phoneLayout?: boolean;
  /** Close the phone "More" sheet after an action. */
  onDone?: () => void;
}) {
  const [picker, setPicker] = useState<null | 'files' | 'cards'>(null);
  const [webcam, setWebcam] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const who = name || phone;
  const done = (fn: () => void) => () => {
    fn();
    onDone?.();
  };
  const local = (list: FileList | null) => {
    const files = printableFiles(list);
    if (files.length) onBringIn({ kind: 'local', files });
    onDone?.();
  };

  return (
    <div className="flex flex-col gap-1" data-doc-print-files-panel="1">
      <Heading>Add pages</Heading>
      <Source
        icon={<Folders size={18} />}
        label={who ? 'Their files' : 'Customer files'}
        hint="WhatsApp and uploads, in the order you tap"
        disabled={busy}
        onClick={() => setPicker('files')}
        data={{ 'data-print-doc-source': 'files' }}
      />
      <Source
        icon={<UploadSimple size={18} />}
        label="This computer"
        hint="Photos or PDFs"
        disabled={busy}
        onClick={() => uploadRef.current?.click()}
        data={{ 'data-print-doc-source': 'upload' }}
      />
      <Source
        icon={<Camera size={18} />}
        label="Camera"
        hint="Photograph a paper with the phone or webcam; its edges are straightened"
        disabled={busy}
        // A phone opens its own camera app; a computer opens the webcam here.
        onClick={() => (hasNativeCameraInput() ? cameraRef.current?.click() : setWebcam(true))}
        data={{ 'data-print-doc-source': 'camera' }}
      />
      <Source
        icon={<IdentificationCard size={18} />}
        label="Aadhaar both sides"
        hint="Front and back on one sheet. Tap the front first"
        disabled={busy}
        onClick={() => setPicker('cards')}
        data={{ 'data-print-doc-job': 'aadhaar' }}
      />
      <Source
        icon={<FilePlus size={18} />}
        label="Blank page"
        hint="Add an empty page to type or draw on"
        disabled={busy}
        onClick={done(onAddPage)}
        data={{ 'data-doc-print-blank': '1' }}
      />

      <Heading>On this page</Heading>
      {!phoneLayout && (
        <Source
          icon={<ImageIcon size={18} />}
          label="Image"
          hint="A photo from this computer, on the open page"
          onClick={done(onImage)}
          data={{ 'data-doc-print-tool': 'image', 'data-doc-print-viewer-tool': 'image' }}
        />
      )}
      <Source
        icon={<FolderOpen size={18} />}
        label="From File Manager"
        hint="A photo from File Manager, on the open page"
        onClick={done(onFileManagerImage)}
        data={{ 'data-doc-print-tool': 'files', 'data-doc-print-viewer-tool': 'files' }}
      />
      <p className="text-[11px] mt-2 leading-snug" style={{ color: 'hsl(var(--pt-muted))' }}>
        The customer's files are not changed; prints and saves are new files.
      </p>

      <input
        ref={uploadRef}
        type="file"
        multiple
        accept="image/*,application/pdf"
        className="hidden"
        data-print-doc-upload-input="1"
        onChange={(e) => { local(e.target.files); e.target.value = ''; }}
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        data-print-doc-camera-input="1"
        onChange={(e) => { local(e.target.files); e.target.value = ''; }}
      />
      <PrintDocCameraModal
        open={webcam}
        onClose={() => setWebcam(false)}
        onDone={(files) => {
          setWebcam(false);
          onBringIn({ kind: 'local', files });
          onDone?.();
        }}
      />
      <PrintDocFilePicker
        open={picker !== null}
        phone={phone}
        cardsOnly={picker === 'cards'}
        onClose={() => setPicker(null)}
        onPick={(picked) => {
          setPicker(null);
          onBringIn({ kind: 'drive', picked });
          onDone?.();
        }}
      />
    </div>
  );
}
