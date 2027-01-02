import { useEffect, useState, useRef, memo, useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { io, Socket } from 'socket.io-client'; // v2
import api, { API_URL, SOCKET_URL } from '../../shared/api';
import { isCardType as isCardTag } from '@cybercontrol/media-tools';
import { DocTypePickerModal } from '../../shared/DocTypePicker';
import { fieldText } from '../../shared/fieldText';
import { ExtractProfileTarget, type ExtractSaveTarget } from '../../shared/ExtractProfileTarget';
import { QrNote } from '../../shared/QrNote';
import { toast } from '../../shared/toast';
import { setHubDeep, setWaUnread } from '../../shared/hubNav';
import { getCachedBlob, prefetchDriveFile, printBlob } from '../../shared/fileCache';
import { formatPhoneDisplay, phonesMatch } from '../../shared/phone';
import { useReveal } from '../../shared/useReveal';
import {
  MediaViewer,
  displayName,
  driveIdFromUrl,
  mediaKindOf,
  type MediaViewerFile,
  type MediaViewerStripItem,
} from '@cybercontrol/media-viewer';
import { useAuthStore } from '../auth/store';
import PdfThumb from '../files/PdfThumb';
import { MoveToPersonDialog, UNSORTED } from '../files/PersonFolderDialogs';
import { loadPeopleByPhone, moveFilesToPerson, type PeopleByPhone } from '../files/people';
import {
  Printer, Camera, WhatsappLogo, Eye, Tag, DownloadSimple, Trash, UserCircle,
  PaperPlaneTilt, AddressBook, CheckSquare, ArrowClockwise, FilePdf, Image as ImageIcon,
  FileVideo, FileAudio, File as FileIcon, Play, DotsThree, Check, CaretLeft,
  SpinnerGap, WarningCircle, MagnifyingGlass, PushPin, X, CheckCircle,
} from '@phosphor-icons/react';
import './wa.css';

const DOCS_RETURN = '/app/whatsapp';

/**
 * WhatsApp names are often an emoji, a dot or the phone itself. Show those chats by their phone
 * number, so the operator can tell them apart. The WhatsApp name stays in the subtitle.
 */
function readableName(name: string, phone: string): { title: string; waName: string | null } {
  const n = (name || '').trim();
  const hasWord = /[\p{L}\p{N}]{2,}/u.test(n);
  const isPhone = !!n && n.replace(/\D/g, '') === phone.replace(/\D/g, '') && /\d/.test(n);
  if (!hasWord || isPhone) {
    // Keep the WhatsApp name only when it says something (emoji or letters), not "." or "-".
    const meaningful = !isPhone && /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(n);
    return { title: formatPhoneDisplay(phone), waName: meaningful ? n : null };
  }
  return { title: n, waName: null };
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** A small menu that closes on an outside click or Escape. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

function photoEditorPath(driveId: string, msg?: { phone?: string; name?: string }) {
  const q = new URLSearchParams();
  q.set('fileId', driveId);
  if (msg?.phone) q.set('phone', msg.phone);
  if (msg?.name) q.set('name', msg.name);
  q.set('from', DOCS_RETURN);
  return `/app/photos/portal?${q}`;
}

function docPrintPath(driveId: string, msg?: { phone?: string; name?: string; fileName?: string; tag?: string }) {
  const q = new URLSearchParams();
  q.set('fileId', driveId);
  if (msg?.phone) q.set('phone', msg.phone);
  if (msg?.name) q.set('name', msg.name);
  q.set('from', DOCS_RETURN);
  q.set('paper', 'a4');
  if (msg?.tag) q.set('docType', msg.tag);
  return `/app/photos/printdoc?${q}`;
}

/**
 * Card IDs print both sides of the same physical card together. Ask the backend
 * for sibling file ids (same id-number) and append them as fileIds so the editor
 * stacks them. Falls back to the plain single-card path on any error / non-card.
 */
async function resolveDocPrintPath(
  driveId: string,
  msg?: { phone?: string; name?: string; fileName?: string; tag?: string },
): Promise<string> {
  const base = docPrintPath(driveId, msg);
  if (!msg?.tag || !msg.phone || !isCardTag(msg.tag)) return base;
  try {
    const r = await api.get(
      `/customers/card-siblings/${encodeURIComponent(msg.phone)}/${encodeURIComponent(driveId)}`,
      { skipErrorToast: true } as any,
    );
    const ids: string[] = Array.isArray(r.data?.orderedFileIds) ? r.data.orderedFileIds : [];
    // A side matched by name only is left for Print Doc to ask about when the operator presses Print.
    const rest = r.data?.via === 'name' ? [] : ids.filter((id) => id && id !== driveId);
    if (!rest.length) return base;
    return `${base}&fileIds=${encodeURIComponent(rest.join(','))}`;
  } catch {
    return base;
  }
}

interface Message {
  id: string; phone: string; name: string; fileName?: string; text?: string;
  fileUrl?: string; timestamp: string; type?: string; mimeType?: string; driveFileId?: string; dpUrl?: string; tag?: string;
  needsType?: boolean;
  /** Person of this phone the file is filed under (per-person folders); null = Unsorted. */
  personId?: string | null;
}

/** True when the operator has set a real document type (not a filename guess). */
function hasStoredDocType(msg: Message): boolean {
  return !!msg.tag && msg.tag !== 'Needs type' && !msg.needsType;
}

/**
 * Build Profile requires an explicit Tag.
 * Filename heuristics (`docCategory`) stay visual hints only — they must not unlock extract
 * (backend can still return needsType mid-run when the guess was wrong).
 */
function docNeedsTypeTag(msg: Message): boolean {
  return !hasStoredDocType(msg);
}
interface Chat { phone: string; name: string; lastTime: string; messages: Message[]; newCount: number; dpUrl?: string; }

/**
 * A file the WhatsApp worker has received but the Hub has not stored yet (whatsapp_file_status).
 * Keyed by fileName: the worker sends the same name with the upload, so new_whatsapp_file (or the
 * next inbox load) replaces the card.
 */
interface IncomingFile { fileName: string; phone: string; name: string; status: 'downloading' | 'waiting' | 'failed'; at: number; thumb?: string; }
/** A "downloading" card that never resolved: the worker's upload gives up after about 2.5 minutes. */
const INCOMING_STALE_MS = 4 * 60_000;
/** How long a failed or waiting card stays before it is dropped. */
const INCOMING_KEEP_MS = 15 * 60_000;

/** At most this many WhatsApp previews (data: URLs) are kept per page session. */
const MAX_PREVIEWS = 200;

/** The blurred preview with a download spinner on top (incoming card, and stored file still loading). */
const BlurredPreview = ({ src, failed = false }: { src?: string; failed?: boolean }) => (
  <>
    {src && (
      <img
        src={src}
        alt=""
        aria-hidden
        className="absolute inset-0 w-full h-full object-cover scale-110"
        style={{ filter: 'blur(6px)' }}
      />
    )}
    <span className="absolute inset-0 flex items-center justify-center" style={{ background: src ? 'hsl(0 0% 0% / 0.25)' : undefined }}>
      <span
        className="w-11 h-11 rounded-full flex items-center justify-center shadow-md"
        style={{ background: src ? 'hsl(0 0% 0% / 0.55)' : 'transparent' }}
      >
        {failed ? (
          <WarningCircle size={26} weight="fill" style={{ color: src ? 'white' : 'hsl(0 65% 48%)' }} />
        ) : (
          <SpinnerGap size={26} className="animate-spin" style={{ color: src ? 'white' : 'hsl(var(--whatsapp))' }} />
        )}
      </span>
    </span>
  </>
);

const IncomingCard = memo(({ file }: { file: IncomingFile }) => {
  const { title, kind } = docTitle(file.fileName);
  const failed = file.status === 'failed';
  const text = failed
    ? 'Could not receive this file. Ask the customer to send it again.'
    : file.status === 'waiting'
      ? 'Received. Waiting to save it to Drive…'
      : 'Downloading…';
  return (
    <div
      className="rounded-2xl max-w-[min(100%,540px)] overflow-hidden"
      data-incoming-file={file.status}
      role="status"
      style={{ background: 'hsl(var(--pt-card))', border: '1px dashed hsl(var(--pt-border))', boxShadow: 'var(--shadow-paper)' }}
    >
      <div className="flex gap-3 p-3 items-center">
        <div
          className="w-[96px] h-[96px] sm:w-[108px] sm:h-[108px] rounded-xl relative overflow-hidden flex items-center justify-center shrink-0"
          style={{ background: 'hsl(var(--pt-secondary))', border: '1px solid hsl(var(--pt-border))' }}
        >
          <BlurredPreview src={file.thumb} failed={failed} />
        </div>
        <div className="flex-1 min-w-0 flex flex-col gap-1.5">
          <p className="text-[15px] font-semibold leading-snug" style={{ color: 'hsl(var(--ink))' }}>{title}</p>
          <p className="text-[12px]" style={{ color: failed ? 'hsl(0 65% 42%)' : 'hsl(var(--ink-soft))' }}>{text}</p>
          <span className="inline-flex items-center gap-1 text-[10px] font-medium" style={{ color: 'hsl(var(--pt-muted))' }}>
            <KindGlyph kind={kind} size={12} />
            {timeAgo(new Date(file.at).toISOString())}
          </span>
        </div>
      </div>
    </div>
  );
});

interface Person { id: string; name: string; displayLabel: string; relationship: string; }
interface Household { phone: string; persons: Person[]; person_count: string; }

function docCategory(fileName: string): { category: string; color: string } | null {
  const name = fileName.toLowerCase();
  // Paper-theme chips (readable on cream cards)
  if (/aadh|aadhaar|adhar|uid/i.test(name)) return { category: 'Aadhaar', color: 'bg-[hsl(28_95%_55%/0.14)] text-[hsl(18_90%_40%)]' };
  if (/pan[\s_-]?card|pan[\s_.]|pancard/i.test(name)) return { category: 'PAN', color: 'bg-[hsl(215_70%_42%/0.12)] text-[hsl(215_70%_34%)]' };
  if (/passport|pport/i.test(name)) return { category: 'Passport', color: 'bg-[hsl(280_45%_42%/0.12)] text-[hsl(280_45%_36%)]' };
  if (/mark\s?sheet|result|10th|12th|matric|inter|hsc|ssc/i.test(name)) return { category: 'Marksheet', color: 'bg-[hsl(158_55%_36%/0.12)] text-[hsl(158_55%_28%)]' };
  if (/degree|graduat|diploma|certif/i.test(name)) return { category: 'Certificate', color: 'bg-[hsl(215_70%_42%/0.12)] text-[hsl(215_70%_34%)]' };
  if (/photo|passport.?size|selfie|dp|pic/i.test(name)) return { category: 'Photo', color: 'bg-[hsl(330_55%_45%/0.12)] text-[hsl(330_55%_38%)]' };
  if (/voter|epic|election/i.test(name)) return { category: 'Voter ID', color: 'bg-[hsl(40_90%_42%/0.14)] text-[hsl(35_90%_34%)]' };
  if (/driv.*lic|dl[\s_.-]/i.test(name)) return { category: 'Driving License', color: 'bg-[hsl(0_65%_48%/0.12)] text-[hsl(0_65%_42%)]' };
  if (/ration|bpl|apl/i.test(name)) return { category: 'Ration Card', color: 'bg-[hsl(28_80%_45%/0.14)] text-[hsl(22_80%_38%)]' };
  if (/caste|obc|sc[\s_]|st[\s_]|category/i.test(name)) return { category: 'Caste Cert', color: 'bg-[hsl(250_40%_45%/0.12)] text-[hsl(250_40%_38%)]' };
  if (/income|salary|itr/i.test(name)) return { category: 'Income', color: 'bg-[hsl(158_55%_36%/0.12)] text-[hsl(158_55%_28%)]' };
  if (/domicile|residen/i.test(name)) return { category: 'Domicile', color: 'bg-[hsl(190_60%_35%/0.12)] text-[hsl(190_60%_30%)]' };
  if (/bank|passbook|cheque|ifsc/i.test(name)) return { category: 'Bank', color: 'bg-[hsl(200_65%_40%/0.12)] text-[hsl(200_65%_34%)]' };
  if (/sign|signature/i.test(name)) return { category: 'Signature', color: 'bg-[hsl(270_40%_45%/0.12)] text-[hsl(270_40%_38%)]' };
  return null;
}

function docTitle(fileName: string, mimeType?: string): { title: string; badge: string; kind: 'image' | 'video' | 'pdf' | 'audio' | 'file' } {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  const mime = (mimeType || '').toLowerCase();
  if (['jpg','jpeg','png','gif','webp','bmp'].includes(ext) || mime.startsWith('image/')) return { title: 'Photo', badge: 'IMG', kind: 'image' };
  if (['mp4','3gp','mov','avi','webm'].includes(ext) || mime.startsWith('video/')) return { title: 'Video', badge: 'VID', kind: 'video' };
  if (ext === 'pdf' || mime.includes('pdf')) return { title: 'PDF', badge: 'PDF', kind: 'pdf' };
  if (['mp3','ogg','wav','aac','opus'].includes(ext)) return { title: 'Audio', badge: 'AUD', kind: 'audio' };
  return { title: 'Document', badge: ext.toUpperCase() || 'FILE', kind: 'file' };
}

function timeAgo(ts: string): string {
  const d = Date.now() - new Date(ts).getTime();
  if (d < 60000) return 'just now';
  if (d < 3600000) return Math.floor(d / 60000) + 'm ago';
  if (d < 86400000) return Math.floor(d / 3600000) + 'h ago';
  return new Date(ts).toLocaleDateString();
}

function authThumbUrl(fileUrl?: string, fileId?: string) {
  const driveId = driveIdFromUrl(fileUrl) || fileId || '';
  if (!driveId) return undefined;
  const token = useAuthStore.getState().accessToken || '';
  return `${API_URL}/drive/thumb/${driveId}?token=${encodeURIComponent(token)}`;
}

function authDownloadUrl(fileUrl?: string, fileId?: string) {
  const driveId = driveIdFromUrl(fileUrl) || fileId || '';
  if (!driveId) return undefined;
  const token = useAuthStore.getState().accessToken || '';
  return `${API_URL}/drive/download/${driveId}?token=${encodeURIComponent(token)}`;
}

function messageDriveId(msg: { driveFileId?: string; fileUrl?: string; id: string }) {
  return msg.driveFileId || driveIdFromUrl(msg.fileUrl) || msg.id;
}

async function fetchDriveBlob(driveId: string) {
  const res = await api.get(`/drive/download/${driveId}`, { responseType: 'blob' });
  return new Blob([res.data], { type: String(res.headers['content-type'] ?? 'application/octet-stream') });
}

const KindGlyph = ({ kind, size = 28 }: { kind: string; size?: number }) => {
  if (kind === 'pdf') return <FilePdf size={size} weight="fill" style={{ color: 'hsl(0 65% 48%)' }} />;
  if (kind === 'image') return <ImageIcon size={size} weight="fill" style={{ color: 'hsl(200 65% 40%)' }} />;
  if (kind === 'video') return <FileVideo size={size} weight="fill" style={{ color: 'hsl(280 45% 42%)' }} />;
  if (kind === 'audio') return <FileAudio size={size} weight="fill" style={{ color: 'hsl(158 55% 36%)' }} />;
  return <FileIcon size={size} weight="fill" style={{ color: 'hsl(var(--pt-muted))' }} />;
};

const LazyThumbnail = memo(({ src, fullSrc, ext, kind, label, fileId, preview }: { src?: string; fullSrc?: string; ext: string; kind: string; label?: string; fileId?: string; preview?: string }) => {
  const [visible, setVisible] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [useFull, setUseFull] = useState(false);
  // The real thumbnail has painted; until then a WhatsApp preview (if any) shows blurred on top.
  const [ready, setReady] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current || visible) return;
    const obs = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); obs.disconnect(); }
    }, { rootMargin: '100px' });
    obs.observe(ref.current);
    return () => obs.disconnect();
  }, [visible]);
  const isImage = kind === 'image';
  const isVideo = kind === 'video';
  const isPdf = kind === 'pdf';
  const showPdf = visible && isPdf && !!fileId;
  const imgSrc = useFull ? (fullSrc || src) : src;
  const showImg = visible && imgSrc && (isImage || isVideo) && !imgError;
  return (
    <div
      ref={ref}
      className="w-[96px] h-[96px] sm:w-[108px] sm:h-[108px] rounded-xl relative overflow-hidden flex items-center justify-center shrink-0"
      style={{
        background: 'hsl(var(--pt-secondary))',
        border: '1px solid hsl(var(--pt-border))',
        boxShadow: 'inset 0 1px 0 hsl(var(--ink) / 0.03)',
      }}
    >
      {showPdf ? (
        <PdfThumb fileId={fileId!} variant="paper" onReady={() => setReady(true)} />
      ) : showImg ? (
        <img
          src={imgSrc}
          className="w-full h-full object-cover"
          loading="lazy"
          alt={label || ''}
          onLoad={() => setReady(true)}
          onError={() => {
            if (!useFull && fullSrc && fullSrc !== src) setUseFull(true);
            else { setImgError(true); setReady(true); }
          }}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-1.5 px-2">
          <KindGlyph kind={kind} size={30} />
          <span
            className="text-[9px] px-1.5 py-0.5 rounded-md font-bold tracking-wide uppercase"
            style={{ background: 'hsl(var(--ink) / 0.07)', color: 'hsl(var(--ink-soft))' }}
          >
            {ext || kind}
          </span>
        </div>
      )}
      {preview && !ready && (((isImage || isVideo) && !!imgSrc && !imgError) || (isPdf && !!fileId)) && <BlurredPreview src={preview} />}
      {isVideo && showImg && (
        <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <span className="w-8 h-8 rounded-full bg-black/55 flex items-center justify-center text-white shadow-md">
            <Play size={14} weight="fill" />
          </span>
        </span>
      )}
      <span
        className="absolute bottom-1.5 left-1.5 text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md"
        style={{ background: 'hsl(var(--ink) / 0.72)', color: 'white' }}
      >
        {kind === 'image' ? 'IMG' : kind === 'pdf' ? 'PDF' : kind === 'video' ? 'VID' : ext || 'FILE'}
      </span>
    </div>
  );
});

const MessageCard = memo(({ msg, onClick, selected, selectUiActive, onToggleSelect, onDelete, onSetType, preview }: any) => {
  const navigate = useNavigate();
  const more = useMenu();
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFired = useRef(false);
  const openClickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ext = msg.fileName?.split('.').pop()?.toLowerCase() || '';
  const { title, kind } = docTitle(msg.fileName || '', msg.mimeType || msg.type);
  const cleanName = displayName(msg.fileName || '');
  const driveId = msg.driveFileId || driveIdFromUrl(msg.fileUrl) || msg.id;
  const thumbUrl = kind === 'image' || kind === 'video'
    ? (authThumbUrl(msg.fileUrl, driveId) || msg.fileUrl)
    : undefined;
  const fullSrc = kind === 'image' || kind === 'video'
    ? authDownloadUrl(msg.fileUrl, driveId)
    : undefined;
  const showCheck = selectUiActive || selected;
  const ID_TAGS = ['Aadhaar','PAN','Passport','Voter ID','Driving License','Ration Card','Ayushman','10th Marksheet','12th Marksheet','Graduation','Post-Grad','Admit Card','Certificate','Bank'];
  const needsType = !hasStoredDocType(msg);
  const isJunkTag = !!msg.tag && !ID_TAGS.includes(msg.tag) && msg.tag !== 'Needs type';
  const guessed = !msg.tag || msg.tag === 'Needs type' || msg.needsType
    ? docCategory(msg.fileName || '')
    : null;
  const category = hasStoredDocType(msg)
    ? { category: msg.tag!, color: isJunkTag ? 'bg-[hsl(var(--pt-secondary))] text-[hsl(var(--pt-muted))]' : 'bg-[hsl(158_55%_36%/0.12)] text-[hsl(158_55%_28%)]' }
    : { category: 'Needs type', color: 'bg-[hsl(35_92%_48%/0.16)] text-[hsl(28_90%_38%)]' };
  // Confirmed tag wins the title; filename guess is a soft subtitle only.
  const primaryTitle = hasStoredDocType(msg) ? msg.tag! : (guessed?.category || title);

  if (msg.text && !msg.fileName) return (
    <div
      className="rounded-2xl rounded-tl-md px-3.5 py-2.5 max-w-[85%] sm:max-w-[70%]"
      style={{
        background: 'hsl(var(--wa-bubble))',
        border: '1px solid hsl(var(--wa-bubble-border))',
        boxShadow: 'var(--shadow-paper)',
      }}
    >
      <p className="text-sm leading-relaxed" style={{ color: 'hsl(var(--ink))' }}>{msg.text}</p>
      <p className="text-[10px] mt-1.5 text-right" style={{ color: 'hsl(var(--pt-muted))' }}>{timeAgo(msg.timestamp)}</p>
    </div>
  );

  // Photos need straightening and the paper filter first; PDFs print as-is.
  const doPrint = () => {
    if (!driveId) return;
    if (kind === 'image') {
      void resolveDocPrintPath(driveId, msg).then((p) => navigate(p));
      return;
    }
    getCachedBlob(driveId, async () => {
      const res = await api.get(`/drive/download/${driveId}`, { responseType: 'blob' });
      return new Blob([res.data], { type: String(res.headers['content-type'] ?? 'application/pdf') });
    }).then((blob) => { printBlob(blob); }).catch((err) => {
      toast.error('Failed to load file: ' + (err.message || 'unknown'));
    });
  };

  const doPhotoEditor = () => {
    if (!driveId) return;
    navigate(photoEditorPath(driveId, msg));
  };

  const clearLongPress = () => {
    if (longPressRef.current) {
      clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
  };

  const onThumbOpen = () => {
    if (longPressFired.current) {
      longPressFired.current = false;
      return;
    }
    // Delay single-click open so double-click can steal it for select (desktop).
    if (openClickTimer.current) clearTimeout(openClickTimer.current);
    openClickTimer.current = setTimeout(() => {
      openClickTimer.current = null;
      onClick(msg);
    }, 260);
  };

  const onThumbDoubleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (openClickTimer.current) {
      clearTimeout(openClickTimer.current);
      openClickTimer.current = null;
    }
    onToggleSelect(msg);
  };

  const onThumbTouchStart = () => {
    longPressFired.current = false;
    clearLongPress();
    longPressRef.current = setTimeout(() => {
      longPressFired.current = true;
      onToggleSelect(msg);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try { (navigator as any).vibrate?.(12); } catch { /* ignore */ }
      }
    }, 450);
  };

  const onThumbTouchEnd = () => {
    clearLongPress();
  };

  const doDownload = () => {
    if (!driveId) return;
    getCachedBlob(driveId, async () => {
      const res = await api.get(`/drive/download/${driveId}`, { responseType: 'blob' });
      return new Blob([res.data], { type: String(res.headers['content-type'] ?? 'application/octet-stream') });
    }).then((blob) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = msg.fileName || 'file';
      a.click();
    });
  };

  const doDelete = () => {
    if (!confirm('Delete this document? This cannot be undone.')) return;
    api.delete('/drive/files/' + msg.id).then(() => {
      onDelete(msg.id);
      toast.success('Document deleted');
    }).catch(() => toast.error('Failed to delete'));
  };

  return (
    <div className="wa-card" data-selected={selected ? 'true' : undefined}>
      <div className="flex gap-3 p-3">
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={onThumbOpen}
            onDoubleClick={onThumbDoubleClick}
            onTouchStart={onThumbTouchStart}
            onTouchEnd={onThumbTouchEnd}
            onTouchCancel={onThumbTouchEnd}
            onContextMenu={(e) => e.preventDefault()}
            className="rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--marigold))] select-none"
            title="Open · double-click or long-press to select"
          >
            <LazyThumbnail src={thumbUrl} fullSrc={fullSrc} ext={ext} kind={kind} label={primaryTitle} fileId={driveId} preview={preview} />
          </button>
          {showCheck && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onToggleSelect(msg); }}
              className="absolute top-1.5 left-1.5 w-7 h-7 rounded-lg flex items-center justify-center shadow-md"
              style={{
                background: selected ? 'hsl(var(--marigold))' : 'hsl(var(--pt-card) / 0.92)',
                border: selected ? '1.5px solid hsl(var(--marigold-deep))' : '1.5px solid hsl(var(--ink) / 0.35)',
                color: selected ? 'white' : 'transparent',
              }}
              title={selected ? 'Deselect' : 'Select'}
              aria-label={selected ? 'Deselect document' : 'Select document'}
              aria-pressed={selected}
            >
              {selected ? <Check size={15} weight="bold" /> : null}
            </button>
          )}
        </div>

        <div className="flex-1 min-w-0 flex flex-col gap-1.5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[15px] font-semibold leading-snug truncate min-w-0" style={{ color: 'hsl(var(--ink))' }}>
              {primaryTitle}
            </p>
            <span className="text-[11px] font-medium shrink-0 pt-0.5" style={{ color: 'hsl(var(--pt-muted))' }}>
              {timeAgo(msg.timestamp)}
            </span>
          </div>
          <p className="text-[12.5px] truncate" style={{ color: 'hsl(var(--ink-soft))' }} title={msg.fileName}>
            {cleanName}
          </p>
          <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
            {needsType ? (
              <span className="wa-type need"><Tag size={12} weight="bold" aria-hidden /> Needs type</span>
            ) : (
              <span className={`wa-type ${isJunkTag ? 'plain' : 'ok'}`}>
                <CheckCircle size={12} weight="fill" aria-hidden /> {category.category}
              </span>
            )}
            <span className="inline-flex items-center gap-1 text-[11px] font-medium" style={{ color: 'hsl(var(--pt-muted))' }}>
              <KindGlyph kind={kind} size={13} />
              {title}
            </span>
          </div>
        </div>
      </div>

      <div className="wa-card-foot">
        <button type="button" className="wa-mini" title="Open" onClick={() => onClick(msg)}>
          <Eye size={15} aria-hidden /> <span>Open</span>
        </button>
        <button
          type="button"
          className={`wa-mini ${needsType ? 'accent' : ''}`}
          title={needsType ? 'Set document type' : 'Tag / set type'}
          onClick={(e) => { e.stopPropagation(); onSetType?.(msg); }}
        >
          <Tag size={15} aria-hidden /> <span>{needsType ? 'Set type' : 'Tag'}</span>
        </button>
        <button type="button" className="wa-mini" title="Print" onClick={doPrint}>
          <Printer size={15} aria-hidden /> <span className="hidden sm:inline">Print</span>
        </button>
        <div className="flex-1 min-w-[0.25rem]" />
        <div className="relative" ref={more.ref}>
          <button
            type="button"
            className="wa-mini"
            title="More actions"
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={more.open}
            onClick={(e) => { e.stopPropagation(); more.setOpen((v) => !v); }}
          >
            <DotsThree size={18} weight="bold" aria-hidden />
          </button>
          {more.open && (
            <div className="wa-menu up" role="menu" onClick={(e) => e.stopPropagation()}>
              <button type="button" role="menuitem" onClick={() => { more.setOpen(false); doPhotoEditor(); }}>
                <Camera size={16} aria-hidden /> Photo Editor
              </button>
              <button type="button" role="menuitem" onClick={() => { more.setOpen(false); doDownload(); }}>
                <DownloadSimple size={16} aria-hidden /> Download
              </button>
              <hr />
              <button type="button" role="menuitem" className="danger" onClick={() => { more.setOpen(false); doDelete(); }}>
                <Trash size={16} aria-hidden /> Delete
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

const ChatItem = memo(({ chat, selected, onClick, unreadCount, pinned, onPin, receiving = 0 }: any) => {
  const { title, waName } = readableName(chat.name, chat.phone);
  const files = chat.newCount as number;
  return (
    <div className="wa-chatrow" data-active={selected ? 'true' : undefined}>
      <button
        type="button"
        className="wa-chatbtn"
        onClick={() => onClick(chat.phone)}
        aria-current={selected ? 'true' : undefined}
      >
        <span className="wa-avatar" aria-hidden>
          {chat.dpUrl ? <img src={chat.dpUrl} className="w-full h-full object-cover" onError={(e) => (e.currentTarget.style.display = 'none')} alt="" /> : null}
          {!chat.dpUrl && (/[\p{L}\p{N}]/u.test(title[0] || '') ? title[0].toUpperCase() : <WhatsappLogo size={18} weight="fill" />)}
        </span>
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-2">
            <span className={`text-[14.5px] truncate ${unreadCount > 0 ? 'font-bold' : 'font-semibold'}`} style={{ color: 'hsl(var(--ink))' }}>{title}</span>
            <span className="ml-auto text-[11px] font-medium shrink-0" style={{ color: unreadCount > 0 ? 'hsl(var(--wa-ink))' : 'hsl(var(--pt-muted))' }}>
              {timeAgo(chat.lastTime)}
            </span>
          </span>
          <span className="flex items-center gap-2 mt-0.5">
            <span className="text-[12.5px] truncate" style={{ color: 'hsl(var(--pt-muted))' }}>
              {receiving > 0 ? (
                <span className="inline-flex items-center gap-1 font-semibold" style={{ color: 'hsl(var(--wa-ink))' }}>
                  <SpinnerGap size={12} className="animate-spin" aria-hidden />
                  Receiving {plural(receiving, 'file')}…
                </span>
              ) : (
                <>
                  {waName ? <>{waName} · </> : title === chat.name ? <>{formatPhoneDisplay(chat.phone)} · </> : null}
                  {plural(files, 'file')}
                </>
              )}
            </span>
            {unreadCount > 0 && <span className="wa-unread ml-auto" aria-label={`${unreadCount} new`}>{unreadCount}</span>}
          </span>
        </span>
      </button>
      <button
        type="button"
        onClick={() => onPin(chat.phone)}
        className="wa-pin"
        title={pinned ? 'Unpin' : 'Pin'}
        aria-label={pinned ? 'Unpin chat' : 'Pin chat'}
        aria-pressed={!!pinned}
      >
        <PushPin size={17} weight={pinned ? 'fill' : 'regular'} aria-hidden />
      </button>
    </div>
  );
});

export default function WhatsApp() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { reveal, trigger } = useReveal({ auto: false });
  // true = show inbox immediately when last session was linked; null = spinner until
  // /whatsapp/status returns. Never start as false (that caused a 2s Connect flash).
  const [connected, setConnected] = useState<boolean | null>(() => {
    return localStorage.getItem('cc-wa-connected') === 'true' ? true : null;
  });
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [qrExpired, setQrExpired] = useState(false);
  const qrStartRef = useRef<number | null>(null);
  const qrPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const deepPhoneAppliedRef = useRef<string | null>(null);
  const QR_TIMEOUT_MS = 120_000; // 2 minutes
  const [chats, setChats] = useState<Map<string, Chat>>(new Map());
  const [incoming, setIncoming] = useState<Map<string, IncomingFile>>(new Map());
  // Files already stored. A file_status event can arrive after new_whatsapp_file (both are
  // fire-and-forget), so a late "downloading" must not bring the card back.
  const storedNamesRef = useRef<Set<string>>(new Set());
  // WhatsApp's own small preview per fileName (data: URL). The stored message shows it blurred
  // until its real thumbnail has loaded. State, so a preview that arrives late still renders.
  const [previews, setPreviews] = useState<Map<string, string>>(new Map());
  const [selectedChat, setSelectedChat] = useState<string | null>(null);
  const [viewerFile, setViewerFile] = useState<Message | null>(null);
  const [viewerResolved, setViewerResolved] = useState<MediaViewerFile | null>(null);
  const [, setViewerOpening] = useState(false);
  const viewerBlobUrlRef = useRef<string | null>(null);
  const [selectedDocs, setSelectedDocs] = useState<Map<string, Message>>(new Map());
  const [showPicker, setShowPicker] = useState(false);
  const [unread, setUnread] = useState<Map<string, number>>(new Map());
  // Phone: an open chat fills the screen, so the shell hides its bottom menu.
  useEffect(() => { setHubDeep(!!selectedChat); return () => setHubDeep(false); }, [selectedChat]);
  const [chatSearch, setChatSearch] = useState('');
  const [pinnedChats, setPinnedChats] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('cc-pinned-chats') || '[]')); } catch { return new Set(); }
  });
  const [msgSearch, setMsgSearch] = useState('');
  // Phone: the file search opens from the chat menu.
  const [searchOpen, setSearchOpen] = useState(false);
  // "Set types": after each file the next untyped file of the chat opens by itself.
  const [tagQueue, setTagQueue] = useState(false);
  const chatMenu = useMenu();
  /** Member chips: null = All, UNSORTED, or a person id of the open chat's phone. */
  const [memberFilter, setMemberFilter] = useState<string | null>(null);
  const [peopleByPhone, setPeopleByPhone] = useState<PeopleByPhone>(new Map());
  const [moveOpen, setMoveOpen] = useState(false);
  const [dpPreview, setDpPreview] = useState<string | null>(null);
  const [typePickerFile, setTypePickerFile] = useState<Message | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [extractedSuggestions, setExtractedSuggestions] = useState<any | null>(null);
  const [targetPersonId, setTargetPersonId] = useState<string | null>(null);
  const targetPersonIdRef = useRef<string | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const msgContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const userScrolledUpRef = useRef(false);
  // Require consecutive misses before flipping linked→Connect UI (avoids 2s flash on open).
  const statusMissesRef = useRef(0);

  useEffect(() => {
    api.get('/whatsapp/status').then(r => {
      if (r.data.connected) {
        statusMissesRef.current = 0;
        setConnected(true);
        setReconnecting(false);
        localStorage.setItem('cc-wa-connected', 'true');
      } else if (localStorage.getItem('cc-wa-connected') === 'true') {
        // Already linked — keep inbox up while the socket finishes resuming.
        setReconnecting(true);
      } else {
        setConnected(false);
        localStorage.setItem('cc-wa-connected', 'false');
        localStorage.removeItem('cc-drive-files');
      }
      // Auto-start only when there is no session yet (not on every brief disconnect).
      if (r.data.status === 'none') {
        api.post('/whatsapp/connect').catch(() => {});
      }
      if (r.data.qr) setQrCode(r.data.qr);
    }).catch(() => {});
    // Load cached data instantly, then refresh from server
    const cacheKey = `cc-drive-files:${useAuthStore.getState().user?.workspaceId || ''}`;
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
      try { const msgs = JSON.parse(cached); groupMessages(msgs); } catch {}
    }
    api.get('/drive/files/ws', { params: { source: 'whatsapp' } }).then(r => {
      const msgs: Message[] = r.data.map((f: any) => ({
        id: f.id, phone: f.customerId || 'unknown', name: f.customerName || f.customerId || 'Unknown',
        fileName: f.fileName, fileUrl: f.fileUrl, timestamp: f.timestamp, dpUrl: f.dpUrl, tag: f.tag,
        mimeType: f.mimeType || f.mimetype, driveFileId: f.driveFileId, personId: f.personId ?? null,
      }));
      localStorage.setItem(`cc-drive-files:${useAuthStore.getState().user?.workspaceId || ''}`, JSON.stringify(msgs));
      groupMessages(msgs);
    }).catch(() => {});
    const baseUrl = SOCKET_URL;
    const socket = io(baseUrl, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 10000,
      // Read on every (re)connect so a refreshed token is used. The server accepts only
      // auth.token (never the URL) and puts the socket in this cafe's room.
      auth: (cb) => cb({ token: useAuthStore.getState().accessToken || '' }),
    });
    socketRef.current = socket;
    // ── QR delivery via HTTP polling (no Socket.IO) ──
    // Polls /whatsapp/status every 3s. Stops when connected. Resumes if disconnected.
    // #306: never restart polling after unmount (mounted flag).
    let mounted = true;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    const stopPolling = () => {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    };
    const pollStatus = async () => {
      if (!mounted) return;
      try {
        const r = await api.get('/whatsapp/status');
        if (!mounted) return;
        if (r.data.connected) {
          statusMissesRef.current = 0;
          setConnected(true); setQrCode(null); setReconnecting(false); setQrExpired(false);
          qrStartRef.current = null;
          localStorage.setItem('cc-wa-connected', 'true');
          // Keep polling so soft disconnects still hit the hysteresis path below.
        } else {
          if (r.data.qr) {
            // Track when QR first appeared; expire after 2 min
            if (!qrStartRef.current) qrStartRef.current = Date.now();
            if (Date.now() - qrStartRef.current > QR_TIMEOUT_MS) {
              setQrExpired(true);
            } else {
              setQrCode(r.data.qr);
            }
          }
          statusMissesRef.current += 1;
          const wasLinked = localStorage.getItem('cc-wa-connected') === 'true';
          // One miss is normal while Baileys resumes — do not flash Connect WhatsApp.
          if (!wasLinked || statusMissesRef.current >= 2) {
            setConnected(false);
            setReconnecting(false);
            if (wasLinked && statusMissesRef.current >= 2) {
              localStorage.setItem('cc-wa-connected', 'false');
            }
          } else {
            setReconnecting(true);
          }
        }
      } catch (e) {
        console.warn('[WhatsApp] status poll failed:', (e as any)?.message);
      }
    };
    const startPolling = () => {
      if (!mounted || pollTimer) return;
      pollStatus();
      pollTimer = setInterval(pollStatus, 3000);
    };
    // Kick off polling immediately — single status loop (no second interval).
    startPolling();
    // Connection events still come via socket (single emit, low cost)
    socket.on('connection:status', (data: any) => {
      if (!mounted) return;
      if (data.connected) {
        statusMissesRef.current = 0;
        setConnected(true); setQrCode(null); setReconnecting(false);
        localStorage.setItem('cc-wa-connected', 'true');
      } else {
        // Soft disconnect / resume — keep inbox if previously linked; poll confirms.
        if (localStorage.getItem('cc-wa-connected') === 'true') {
          setReconnecting(true);
        }
        startPolling();
      }
    });
    socket.on('new_whatsapp_file', (file: any) => {
      if (!mounted) return;
      const phone = file.phoneNumber || file.customerId || 'unknown';
      const name = file.customerName || file.phoneNumber || 'Unknown';
      addMessage({ id: file.id || Date.now().toString(), phone, name, fileName: file.fileName,
        fileUrl: file.fileUrl, timestamp: file.timestamp || new Date().toISOString(), dpUrl: file.dpUrl || file.profilePicUrl,
        mimeType: file.mimeType || file.mimetype, driveFileId: file.driveFileId });
      // The stored file replaces its "receiving" card.
      if (file.fileName) {
        storedNamesRef.current.add(file.fileName);
        setIncoming(prev => {
          if (!prev.has(file.fileName)) return prev;
          const m = new Map(prev); m.delete(file.fileName); return m;
        });
      }
      // Browser notification
      if (Notification.permission === 'granted') {
        new Notification(`📄 ${name}`, { body: file.fileName || 'New document received', icon: '/favicon.ico' });
        new Audio('/notify.mp3').play().catch(() => {});
      }
      // Track unread
      setUnread(prev => { const m = new Map(prev); m.set(phone, (m.get(phone) || 0) + 1); const total = Array.from(m.values()).reduce((a,b)=>a+b,0); setWaUnread(total); return m; });
    });
    // The worker has the customer's file and is downloading it (or it failed / waits for Drive).
    socket.on('whatsapp_file_status', (s: any) => {
      if (!mounted || !s?.fileName || !s?.phone) return;
      // Base64 JPEG only (the Hub checks this too). Kept even when the file is already stored:
      // its tile shows the preview blurred until the real thumbnail loads.
      const thumb = typeof s.thumb === 'string' && /^\/9j\/[A-Za-z0-9+/]+=*$/.test(s.thumb) && s.thumb.length <= 33_000
        ? `data:image/jpeg;base64,${s.thumb}` : undefined;
      if (thumb) {
        setPreviews(prev => {
          if (prev.get(s.fileName) === thumb) return prev;
          const m = new Map(prev); m.set(s.fileName, thumb);
          while (m.size > MAX_PREVIEWS) m.delete(m.keys().next().value as string);
          return m;
        });
      }
      if (storedNamesRef.current.has(s.fileName)) return; // late event: no card for a stored file
      const status: IncomingFile['status'] =
        s.status === 'failed' ? 'failed' : s.status === 'waiting' ? 'waiting' : 'downloading';
      setIncoming(prev => {
        const m = new Map(prev);
        const old = m.get(s.fileName);
        m.set(s.fileName, {
          fileName: s.fileName,
          phone: String(s.phone),
          name: s.senderName || old?.name || String(s.phone),
          status,
          at: old?.at ?? Date.now(),
          thumb: thumb ?? old?.thumb,
        });
        return m;
      });
    });
    // Request notification permission
    if (Notification.permission === 'default') Notification.requestPermission();
    return () => {
      mounted = false;
      stopPolling();
      if (qrPollRef.current) { clearInterval(qrPollRef.current); qrPollRef.current = null; }
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  const groupMessages = useCallback((msgs: Message[]) => {
    const map = new Map<string, Chat>();
    msgs.forEach(m => {
      const key = m.phone;
      if (!map.has(key)) map.set(key, { phone: key, name: m.name, lastTime: m.timestamp, messages: [], newCount: 0, dpUrl: m.dpUrl });
      const chat = map.get(key)!;
      chat.messages.push(m);
      if (m.timestamp > chat.lastTime) chat.lastTime = m.timestamp;
      if (m.dpUrl) chat.dpUrl = m.dpUrl;
      chat.newCount = chat.messages.length;
    });
    setChats(map);
    // A file the inbox already lists needs no "receiving" card (missed or late socket event).
    const stored = new Set(msgs.map(m => m.fileName).filter(Boolean) as string[]);
    for (const n of stored) storedNamesRef.current.add(n);
    setIncoming(prev => {
      if (prev.size === 0) return prev;
      let changed = false;
      const m = new Map(prev);
      for (const name of prev.keys()) if (stored.has(name)) { m.delete(name); changed = true; }
      return changed ? m : prev;
    });
  }, []);

  const addMessage = useCallback((msg: Message) => {
    setChats(prev => {
      const map = new Map(prev);
      const key = msg.phone;
      const old = map.get(key);
      if (old?.messages.some(m => m.id === msg.id)) return prev; // dedupe
      // A new chat object: the open chat's memoised message list depends on its identity, so
      // mutating it in place left the new file invisible until the next inbox reload.
      const chat: Chat = old
        ? { ...old, messages: [msg, ...old.messages], lastTime: msg.timestamp, newCount: old.newCount + 1, dpUrl: msg.dpUrl || old.dpUrl }
        : { phone: key, name: msg.name, lastTime: msg.timestamp, messages: [msg], newCount: 1, dpUrl: msg.dpUrl };
      map.set(key, chat);
      return map;
    });
  }, []);

  const handleShowQR = useCallback(async () => {
    setReconnecting(true);
    setQrExpired(false);
    qrStartRef.current = null;
    if (qrPollRef.current) { clearInterval(qrPollRef.current); qrPollRef.current = null; }
    // Force start a new session — this generates a fresh QR
    await api.post('/whatsapp/connect').catch(() => {});
    // Poll for QR (takes 3-10s for Baileys to generate). Cleared on unmount (#306).
    let attempts = 0;
    qrPollRef.current = setInterval(async () => {
      attempts++;
      try {
        const r = await api.get('/whatsapp/status');
        if (r.data.connected) {
          if (qrPollRef.current) { clearInterval(qrPollRef.current); qrPollRef.current = null; }
          setConnected(true); setQrCode(null); setReconnecting(false); return;
        }
        if (r.data.qr) {
          if (qrPollRef.current) { clearInterval(qrPollRef.current); qrPollRef.current = null; }
          setQrCode(r.data.qr); setReconnecting(false); qrStartRef.current = Date.now();
        }
      } catch {}
      if (attempts > 15) {
        if (qrPollRef.current) { clearInterval(qrPollRef.current); qrPollRef.current = null; }
        setReconnecting(false);
      }
    }, 2000);
  }, []);

  // While linked, periodically refresh Drive-backed inbox (status lives in the socket poll above).
  useEffect(() => {
    if (connected !== true) return;
    let alive = true;
    const load = () => {
      api.get('/drive/files/ws', { params: { source: 'whatsapp' } }).then((fr) => {
        if (!alive) return;
        const msgs: Message[] = fr.data.map((f: any) => ({
          id: f.id, phone: f.customerId || 'unknown', name: f.customerName || f.customerId || 'Unknown',
          fileName: f.fileName, fileUrl: f.fileUrl, timestamp: f.timestamp, dpUrl: f.dpUrl, tag: f.tag,
          mimeType: f.mimeType || f.mimetype, driveFileId: f.driveFileId, personId: f.personId ?? null,
        }));
        if (msgs.length > 0) {
          localStorage.setItem(`cc-drive-files:${useAuthStore.getState().user?.workspaceId || ''}`, JSON.stringify(msgs));
          groupMessages(msgs);
        }
      }).catch(() => {});
    };
    load();
    const poll = setInterval(load, 15_000);
    return () => { alive = false; clearInterval(poll); };
  }, [connected, groupMessages]);

  const handleSelectChat = useCallback((phone: string) => {
    setSelectedChat(phone);
    setSelectedDocs(new Map());
    setUnread(prev => { const m = new Map(prev); m.delete(phone); const total = Array.from(m.values()).reduce((a,b)=>a+b,0); setWaUnread(total); return m; });
    userScrolledUpRef.current = false;
    setMsgSearch('');
    setMemberFilter(null);
    setTimeout(() => messagesEndRef.current?.scrollIntoView(), 100);
  }, []);

  // Today / Profile deep-link: /app/whatsapp?phone=… opens that customer's chat.
  useEffect(() => {
    const want = searchParams.get('phone');
    if (!want || chats.size === 0) return;
    if (deepPhoneAppliedRef.current === want) return;
    const match = [...chats.keys()].find((p) => phonesMatch(p, want));
    if (!match) return;
    deepPhoneAppliedRef.current = want;
    handleSelectChat(match);
  }, [searchParams, chats, handleSelectChat]);

  const togglePin = useCallback((phone: string) => {
    setPinnedChats(prev => {
      const next = new Set(prev);
      if (next.has(phone)) next.delete(phone); else next.add(phone);
      localStorage.setItem('cc-pinned-chats', JSON.stringify([...next]));
      return next;
    });
  }, []);

  const assignChat = useCallback(async (phone: string, name: string) => {
    const isLid = !/^[0-9]{10,13}$/.test(phone);
    const realPhone = isLid ? prompt(`Enter real phone for "${name}" (e.g. 919876543210):`) : phone;
    if (!realPhone) return;
    try {
      await api.post('/customers/persons', { phone: realPhone, name, displayLabel: name, relationship: 'self' });
      if (isLid) await api.post('/whatsapp/link-lid', { lid: phone, phone: realPhone }).catch(() => {});
      toast.success(`Assigned ${name} → ${realPhone}`);
    } catch (e: any) {
      if (e.response?.status === 409) toast.info('Already assigned');
      else toast.error(e.response?.data?.error || 'Failed to assign');
    }
  }, []);

  const requestDocs = useCallback(async (phone: string) => {
    try {
      await api.post('/whatsapp/send', { phone, message: 'नमस्ते! कृपया अपने डॉक्यूमेंट्स (आधार कार्ड, मार्कशीट, फोटो आदि) WhatsApp पर भेजें। / Hello! Please send your documents (Aadhaar, marksheets, photo etc.) on this WhatsApp.' });
      toast.success('Document request sent');
    } catch { toast.error('Failed to send request'); }
  }, []);

  const paintViewer = useCallback((msg: Message) => {
    const kind = mediaKindOf(msg.fileName);
    if (!kind) return false;
    const driveId = messageDriveId(msg);
    const placeholder = authThumbUrl(msg.fileUrl, driveId);
    setViewerResolved({
      id: msg.id,
      fileName: msg.fileName || 'file',
      url: placeholder || '',
      kind,
      placeholderUrl: placeholder,
      ready: false,
    });
    setViewerFile(msg);
    setViewerOpening(true);
    return true;
  }, []);

  const handleOpenFile = useCallback(async (msg: Message) => {
    const kind = mediaKindOf(msg.fileName);
    const driveId = messageDriveId(msg);
    if (!kind) {
      try {
        const blob = await getCachedBlob(driveId, () => fetchDriveBlob(driveId));
        const url = URL.createObjectURL(blob);
        window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } catch (err: any) {
        toast.error('Failed to open: ' + (err?.message || 'unknown'));
      }
      return;
    }
    paintViewer(msg);
  }, [paintViewer]);
  const handleCloseViewer = useCallback(() => {
    setViewerFile(null);
    setViewerResolved(null);
    setViewerOpening(false);
    if (viewerBlobUrlRef.current) {
      URL.revokeObjectURL(viewerBlobUrlRef.current);
      viewerBlobUrlRef.current = null;
    }
  }, []);

  // Resolve authenticated blob URL for the Photos-style viewer
  useEffect(() => {
    if (!viewerFile) {
      setViewerResolved(null);
      setViewerOpening(false);
      return;
    }
    const kind = mediaKindOf(viewerFile.fileName);
    if (!kind) {
      setViewerFile(null);
      return;
    }
    let cancelled = false;
    const driveId = messageDriveId(viewerFile);
    const placeholder = authThumbUrl(viewerFile.fileUrl, driveId);
    setViewerOpening(true);
    getCachedBlob(driveId, () => fetchDriveBlob(driveId))
      .then((blob) => {
        if (cancelled) return;
        if (viewerBlobUrlRef.current) URL.revokeObjectURL(viewerBlobUrlRef.current);
        const url = URL.createObjectURL(blob);
        viewerBlobUrlRef.current = url;
        setViewerResolved({
          id: viewerFile.id,
          fileName: viewerFile.fileName || 'file',
          url,
          kind,
          placeholderUrl: placeholder,
          ready: true,
        });
      })
      .catch((err: any) => {
        if (cancelled) return;
        toast.error('Failed to load: ' + (err?.message || 'unknown'));
        setViewerFile(null);
        setViewerResolved(null);
      })
      .finally(() => {
        if (!cancelled) setViewerOpening(false);
      });
    return () => {
      cancelled = true;
    };
  }, [viewerFile]);
  const handleDeleteDoc = useCallback((id: string) => {
    setChats(prev => {
      const map = new Map(prev);
      for (const [key, chat] of map) {
        const filtered = chat.messages.filter(m => m.id !== id);
        if (filtered.length !== chat.messages.length) map.set(key, { ...chat, messages: filtered, newCount: filtered.length });
      }
      return map;
    });
    try { const key = `cc-drive-files:${useAuthStore.getState().user?.workspaceId || ''}`; const cached = localStorage.getItem(key); if (cached) localStorage.setItem(key, JSON.stringify(JSON.parse(cached).filter((m: any) => m.id !== id))); } catch {}
  }, []);

  const toggleDocSelection = useCallback((msg: Message) => {
    setSelectedDocs(prev => {
      const next = new Map(prev);
      if (next.has(msg.id)) next.delete(msg.id);
      else next.set(msg.id, msg);
      return next;
    });
  }, []);

  const clearSelection = () => {
    setSelectedDocs(new Map());
  };

  const selectIdDocs = () => {
    const ID_TAGS = ['Aadhaar','PAN','Passport','Voter ID','Driving License','Ration Card','Ayushman','10th Marksheet','12th Marksheet','Graduation','Post-Grad','Admit Card','Certificate','Bank'];
    const msgs = (selectedChat ? chats.get(selectedChat)?.messages : null) || [];
    const next = new Map<string, Message>();
    let n = 0;
    for (const m of msgs) {
      if (!m.fileName) continue;
      const tag = m.tag || docCategory(m.fileName)?.category;
      if (tag && ID_TAGS.includes(tag)) { next.set(m.id, m); n++; }
    }
    setSelectedDocs(next);
    if (n === 0) toast.info('No ID documents detected yet — tick boxes manually');
    else toast.success(`Selected ${n} ID document${n === 1 ? '' : 's'}`);
  };

  const startBuildProfile = async () => {
    const blocked = Array.from(selectedDocs.values()).filter(docNeedsTypeTag);
    if (blocked.length > 0) {
      const names = blocked
        .slice(0, 3)
        .map((d) => displayName(d.fileName || 'file'))
        .join(', ');
      const more = blocked.length > 3 ? ` +${blocked.length - 3} more` : '';
      toast.error(
        blocked.length === 1
          ? `Tag “${names}” first, then Build Profile`
          : `Tag ${blocked.length} docs first (${names}${more})`,
      );
      const first = blocked[0];
      if (first) setTypePickerFile(first);
      return;
    }
    setShowPicker(true);
  };

  const onPickerConfirm = async (personId: string) => {
    setShowPicker(false);
    targetPersonIdRef.current = personId;
    setTargetPersonId(personId);
    setExtracting(true);
    setExtractError('');
    try {
      // Multi-document extraction — call extract per doc, merge results
      const docs = Array.from(selectedDocs.values()).filter(d => d.fileName && !['mp4','3gp','mov','avi','webm','mp3','ogg','wav'].includes(d.fileName.split('.').pop()?.toLowerCase() || ''));
      console.log('[Extract] selectedDocs size:', selectedDocs.size, 'filtered docs:', docs.length, docs.map(d => ({id:d.id, name:d.fileName})));
      if (docs.length === 0) { setExtractError('No images or PDFs in selection'); setExtracting(false); return; }
      // Run extractions in parallel for speed
      // Extract one-by-one (sequential) for accuracy — parallel calls hit Groq rate
      // limits and degrade quality. Most docs are already cached by auto-extract on
      // arrival, so this stays fast (cache hits return instantly).
      const results: any[] = [];
      for (const d of docs) {
        try {
          const r = await api.post('/process/extract', { fileId: d.id });
          results.push({ doc: d, result: r.data });
        } catch (e: any) {
          results.push({ doc: d, result: { error: e.message } });
        }
      }
      // Priority-based merge: each field has a "best source" priority by doc type.
      // Higher priority document types overwrite lower for the same field.
      const TYPE_PRIORITY: Record<string, number> = {
        aadhaar: 100, pan: 95, passport: 95, voter_id: 90, driving_license: 90,
        marksheet_postgrad: 85, marksheet_graduation: 85, marksheet_12th: 80, marksheet_10th: 75,
        admit_card: 70, certificate: 65, bank_passbook: 60, ration_card: 55,
        result: 50, form: 40, other: 20, photo: 10, signature: 10,
      };
      // Field-specific priority overrides (e.g., name from Aadhaar > name from admit card)
      const FIELD_PREFERRED_TYPE: Record<string, string[]> = {
        // Identity fields prefer Aadhaar/PAN/Passport
        name: ['aadhaar', 'pan', 'passport', 'voter_id', 'driving_license'],
        father_name: ['aadhaar', 'pan'],
        dob: ['aadhaar', 'passport', 'pan'],
        gender: ['aadhaar', 'passport'],
        address: ['aadhaar', 'voter_id', 'passport'],
        permanent_address: ['aadhaar', 'voter_id', 'passport'],
        // Marksheet fields prefer their specific marksheet type
        passing_year_10th: ['marksheet_10th'],
        marks_10th: ['marksheet_10th'],
        percentage_10th: ['marksheet_10th'],
        board_10th: ['marksheet_10th'],
        passing_year_12th: ['marksheet_12th'],
        marks_12th: ['marksheet_12th'],
        percentage_12th: ['marksheet_12th'],
        board_12th: ['marksheet_12th'],
        // Exam fields prefer admit card
        roll_number: ['admit_card', 'marksheet_10th', 'marksheet_12th', 'marksheet_graduation'],
        registration_number: ['admit_card'],
        exam_name: ['admit_card'],
        exam_date: ['admit_card'],
        exam_center: ['admit_card'],
        application_number: ['admit_card', 'form'],
      };

      const merged: Record<string, any> = {};
      const errors: string[] = [];

      for (const r of results) {
        if (!r) continue;
        if (r.result?.error) {
          errors.push(r.doc.fileName + ': ' + (r.result.message || r.result.error));
          continue;
        }
        if (!r.result?.suggested) continue;
        if (r.result.needsType || r.result.suggested.needs_type || r.result.suggested.document_type?.needsReview) {
          errors.push(r.doc.fileName + ': needs document type — use the Tag button to set it before Build Profile');
          continue;
        }
        const docType = r.result.suggested.document_type?.value || 'other';
        const docPriority = TYPE_PRIORITY[docType] || 30;

        for (const [k, v] of Object.entries(r.result.suggested)) {
          if (k === 'document_type') continue;  // skip the type marker itself
          const fieldInfo = v as any;
          if (!fieldInfo.value || !String(fieldInfo.value).trim()) continue;

          const existing = merged[k];

          // No existing value — accept it
          if (!existing) {
            merged[k] = { ...fieldInfo, documentId: r.doc.id, sourceDocType: docType, _priority: docPriority };
            continue;
          }

          // Field has preferred doc types — check those first
          const preferred = FIELD_PREFERRED_TYPE[k];
          if (preferred) {
            const existingPreferredIdx = preferred.indexOf(existing.sourceDocType);
            const newPreferredIdx = preferred.indexOf(docType);
            if (newPreferredIdx !== -1 && (existingPreferredIdx === -1 || newPreferredIdx < existingPreferredIdx)) {
              merged[k] = { ...fieldInfo, documentId: r.doc.id, sourceDocType: docType, _priority: docPriority };
              continue;
            }
            if (existingPreferredIdx !== -1 && newPreferredIdx === -1) continue;  // existing wins
          }

          // Fall back to general type priority
          if (docPriority > (existing._priority || 0)) {
            merged[k] = { ...fieldInfo, documentId: r.doc.id, sourceDocType: docType, _priority: docPriority };
          }
        }
      }
      // Strip internal merge metadata before showing to operator
      Object.values(merged).forEach((v: any) => { delete v._priority; delete v.sourceDocType; });
      // Debug log so operator can inspect in browser devtools (F12)
      console.log('[Build Profile] Per-document results:', results.map((r: any) => ({
        file: r?.doc?.fileName,
        type: r?.result?.suggested?.document_type?.value,
        fields: r?.result?.suggested ? Object.keys(r.result.suggested) : null,
        error: r?.result?.error || r?.result?.message,
      })));
      console.log('[Build Profile] Merged fields:', Object.keys(merged), merged);
      // Remove document_type from saved fields (it's just a classification, not profile data)
      delete merged.document_type;
      if (Object.keys(merged).length === 0) {
        const errMsg = errors.length > 0
          ? errors.join('\n')
          : 'No extractable data found in selected documents. Make sure you selected actual ID/document images, not photos or screenshots.';
        setExtractError(errMsg);
        return;
      }
      setExtractedSuggestions(merged);
    } catch (e: any) {
      setExtractError(e.message || 'Extraction failed');
    } finally {
      setExtracting(false);
    }
  };

  const onConfirmExtraction = async (acceptedFields: Record<string, any>, target?: ExtractSaveTarget) => {
    const defaultPid = targetPersonIdRef.current || targetPersonId;
    if (target?.chooseProfile && !target.chosenPersonId) {
      setExtractError('Select a profile from the list, or uncheck “Choose which profile…”');
      return;
    }
    const pid = target?.chooseProfile ? target.chosenPersonId! : defaultPid;
    console.log('[Save] personId:', pid, 'fields:', Object.keys(acceptedFields).length, 'chooseProfile:', !!target?.chooseProfile);
    if (!pid) { setExtractError('No target person — pick a person first'); return; }
    try {
      const phoneFromDocs = Array.from(selectedDocs.values()).map((d) => d.phone).find(Boolean)
        || selectedChat
        || '';
      // Text only: the field object itself used to be sent, and saved as the name "[object Object]".
      const nameFromFields = fieldText(acceptedFields?.name);
      const r = await api.patch(`/customers/persons/${pid}`, {
        fields: acceptedFields,
        phone: phoneFromDocs,
        name: nameFromFields,
        createIfMissing: !target?.chooseProfile,
      }, { skipErrorToast: true } as any);
      if (r.data?.id) {
        targetPersonIdRef.current = r.data.id;
        setTargetPersonId(r.data.id);
      }
      setExtractedSuggestions(null);
      setTargetPersonId(null);
      clearSelection();
      if (target?.chooseProfile) {
        toast.success(`✅ Saved to ${target.chosenLabel || 'selected profile'}`);
      } else if (r.data?.created || r.data?.redirected) {
        toast.success(
          `✅ Saved to ${r.data?.name || 'new profile'}${r.data?.created ? ' (created — name did not match selected person)' : ' (matched existing person)'}.`,
        );
      } else {
        toast.success('✅ Profile updated! Open a govt form and use the extension to fill.');
      }
    } catch (e: any) {
      setExtractError(e.response?.data?.error || e.message || 'Save failed');
    }
  };

  const sortedChats = useMemo(() => {
    const list = Array.from(chats.values());
    // A first file from a new customer: show the chat while it is still downloading.
    for (const f of incoming.values()) {
      if (chats.has(f.phone) || list.some(c => c.phone === f.phone)) continue;
      list.push({ phone: f.phone, name: f.name, lastTime: new Date(f.at).toISOString(), messages: [], newCount: 0 });
    }
    return list.sort((a, b) => b.lastTime.localeCompare(a.lastTime));
  }, [chats, incoming]);
  const incomingByPhone = useMemo(() => {
    const m = new Map<string, IncomingFile[]>();
    for (const f of incoming.values()) m.set(f.phone, [...(m.get(f.phone) || []), f]);
    for (const list of m.values()) list.sort((a, b) => a.at - b.at);
    return m;
  }, [incoming]);
  // Downloading cards that never resolved turn into "failed"; old ones are dropped.
  useEffect(() => {
    if (incoming.size === 0) return;
    const t = setInterval(() => {
      const now = Date.now();
      setIncoming(prev => {
        let changed = false;
        const m = new Map(prev);
        for (const [k, f] of prev) {
          if (now - f.at > INCOMING_KEEP_MS) { m.delete(k); changed = true; }
          else if (f.status === 'downloading' && now - f.at > INCOMING_STALE_MS) { m.set(k, { ...f, status: 'failed' }); changed = true; }
        }
        return changed ? m : prev;
      });
    }, 15_000);
    return () => clearInterval(t);
  }, [incoming.size]);
  const filteredChats = useMemo(() => {
    let list = sortedChats;
    if (chatSearch.trim()) {
      const q = chatSearch.toLowerCase();
      list = list.filter(c => c.name.toLowerCase().includes(q) || c.phone.includes(q));
    }
    // Pinned chats first
    return [...list].sort((a, b) => {
      const ap = pinnedChats.has(a.phone) ? 1 : 0;
      const bp = pinnedChats.has(b.phone) ? 1 : 0;
      return bp - ap;
    });
  }, [sortedChats, chatSearch, pinnedChats]);
  const activeChat = selectedChat
    ? chats.get(selectedChat) ?? sortedChats.find(c => c.phone === selectedChat) ?? null
    : null;
  const activeIncoming = activeChat ? incomingByPhone.get(activeChat.phone) || [] : [];
  const untaggedSelected = useMemo(
    () => Array.from(selectedDocs.values()).filter(docNeedsTypeTag),
    [selectedDocs],
  );
  const viewerMessages = useMemo(
    () => (activeChat ? activeChat.messages.filter((m) => !!m.fileName && mediaKindOf(m.fileName)) : []),
    [activeChat],
  );
  const viewerIndex = viewerFile ? viewerMessages.findIndex((m) => m.id === viewerFile.id) : -1;
  const viewerStripItems: MediaViewerStripItem[] = useMemo(() => {
    const token = useAuthStore.getState().accessToken || '';
    return viewerMessages.map((m) => {
      const kind = mediaKindOf(m.fileName) || 'other';
      return {
        id: m.id,
        fileName: m.fileName || 'file',
        kind,
        thumbUrl:
          kind === 'image' || kind === 'pdf'
            ? `${API_URL}/drive/thumb/${messageDriveId(m)}?token=${encodeURIComponent(token)}`
            : undefined,
      };
    });
  }, [viewerMessages]);
  const handlePrevViewer = useCallback(() => {
    if (!viewerFile || !viewerMessages.length) return;
    const idx = viewerMessages.findIndex((msg) => msg.id === viewerFile.id);
    if (idx <= 0) return;
    paintViewer(viewerMessages[idx - 1]);
  }, [viewerFile, viewerMessages, paintViewer]);
  const handleNextViewer = useCallback(() => {
    if (!viewerFile || !viewerMessages.length) return;
    const idx = viewerMessages.findIndex((msg) => msg.id === viewerFile.id);
    if (idx < 0 || idx >= viewerMessages.length - 1) return;
    paintViewer(viewerMessages[idx + 1]);
  }, [viewerFile, viewerMessages, paintViewer]);

  useEffect(() => {
    if (!viewerFile) return;
    const idx = viewerMessages.findIndex((m) => m.id === viewerFile.id);
    if (idx < 0) return;
    for (const n of [viewerMessages[idx - 1], viewerMessages[idx + 1]]) {
      if (!n || !mediaKindOf(n.fileName)) continue;
      const nid = messageDriveId(n);
      prefetchDriveFile(nid, () => fetchDriveBlob(nid));
    }
  }, [viewerFile, viewerMessages]);
  // ── Member chips: the open chat's people (per-person folders) ──
  const chatPeople = useMemo(
    () => (activeChat ? peopleByPhone.get(activeChat.phone) || [] : []),
    [activeChat, peopleByPhone],
  );
  const chatPersonIds = useMemo(() => new Set(chatPeople.map((p) => p.id)), [chatPeople]);
  const memberOf = useCallback(
    (m: Message) => (m.personId && chatPersonIds.has(m.personId) ? m.personId : null),
    [chatPersonIds],
  );
  const memberChips = useMemo(() => {
    if (!activeChat || chatPeople.length === 0) return [];
    const counts = new Map<string, number>();
    let unsorted = 0;
    for (const m of activeChat.messages) {
      const pid = memberOf(m);
      if (pid) counts.set(pid, (counts.get(pid) || 0) + 1);
      else unsorted += 1;
    }
    const chips = chatPeople
      .map((p) => ({ id: p.id, name: p.name, count: counts.get(p.id) || 0 }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    if (unsorted > 0) chips.push({ id: UNSORTED, name: 'Unsorted', count: unsorted });
    return chips;
  }, [activeChat, chatPeople, memberOf]);
  // A filter for a person no longer on this phone (merged, or Unsorted emptied) goes back to All.
  useEffect(() => {
    if (memberFilter && !memberChips.some((c) => c.id === memberFilter)) setMemberFilter(null);
  }, [memberFilter, memberChips]);
  // People change rarely; refresh them when a chat opens (new people come from extraction).
  useEffect(() => {
    if (!selectedChat) return;
    let alive = true;
    void loadPeopleByPhone().then((p) => { if (alive) setPeopleByPhone(p); });
    return () => { alive = false; };
  }, [selectedChat]);

  const moveSelectedToPerson = async (personId: string | null) => {
    const ids = Array.from(selectedDocs.keys());
    await moveFilesToPerson(ids, personId);
    const idSet = new Set(ids);
    setChats((prev) => {
      const next = new Map(prev);
      for (const [phone, chat] of next) {
        if (chat.messages.some((m) => idSet.has(m.id))) {
          next.set(phone, { ...chat, messages: chat.messages.map((m) => (idSet.has(m.id) ? { ...m, personId } : m)) });
        }
      }
      return next;
    });
    setSelectedDocs(new Map());
    const label = personId ? chatPeople.find((p) => p.id === personId)?.name || 'person' : 'Unsorted';
    toast.success(`Moved ${ids.length} file${ids.length === 1 ? '' : 's'} to ${label}`);
  };

  const reversedMessages = useMemo(() => {
    if (!activeChat) return [];
    let msgs = [...activeChat.messages].reverse();
    if (memberFilter) {
      msgs = msgs.filter((m) => (memberFilter === UNSORTED ? memberOf(m) === null : memberOf(m) === memberFilter));
    }
    if (msgSearch.trim()) {
      const q = msgSearch.toLowerCase();
      msgs = msgs.filter(m => m.fileName?.toLowerCase().includes(q) || m.text?.toLowerCase().includes(q));
    }
    return msgs;
  }, [activeChat, msgSearch, memberFilter, memberOf]);

  // Auto-scroll on new messages if user hasn't scrolled up
  useEffect(() => {
    if (!userScrolledUpRef.current) messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [reversedMessages.length, activeIncoming.length]);

  useEffect(() => {
    if (connected !== null) trigger();
  }, [connected, trigger]);

  if (connected === null) {
    return (
      <div className="h-full flex items-center justify-center">
        <div
          className="w-8 h-8 rounded-full border-2 animate-spin"
          style={{ borderColor: 'hsl(var(--whatsapp) / 0.25)', borderTopColor: 'hsl(var(--whatsapp))' }}
        />
      </div>
    );
  }

  if (!connected) {
    return (
      <div className="h-full flex flex-col items-center justify-center max-w-md mx-auto text-center px-6" style={reveal(0)}>
        <div
          className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4"
          style={{ background: 'hsl(var(--whatsapp) / 0.12)', boxShadow: 'var(--shadow-paper)' }}
        >
          <WhatsappLogo size={32} weight="fill" style={{ color: 'hsl(var(--whatsapp))' }} />
        </div>
        <h2 className="pt-display text-xl font-bold mb-2" style={{ color: 'hsl(var(--ink))' }}>Connect WhatsApp</h2>
        {useAuthStore.getState().user?.role === 'admin' ? (
          <>
            <p className="text-sm mb-6 leading-relaxed" style={{ color: 'hsl(var(--pt-muted))' }}>
              Link your cafe WhatsApp to receive customer documents. Files sent to this number appear here automatically.
            </p>
            {qrCode && !qrExpired ? (
              <div className="p-4 rounded-2xl mb-4" style={{ background: 'hsl(var(--pt-card))', boxShadow: 'var(--shadow-lift)', border: '1px solid hsl(var(--pt-border))' }}>
                <img src={qrCode.startsWith('data:') ? qrCode : `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(qrCode)}`} alt="QR" className="w-48 h-48 bg-white rounded-lg" />
              </div>
            ) : qrExpired ? (
              <div className="relative p-4 rounded-2xl mb-4" style={{ background: 'hsl(var(--pt-card))', boxShadow: 'var(--shadow-lift)', border: '1px solid hsl(var(--pt-border))' }}>
                <img src={qrCode?.startsWith('data:') ? qrCode : `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(qrCode || '')}`} alt="QR expired" className="w-48 h-48 blur-sm" />
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <p className="text-xs font-medium mb-2" style={{ color: 'hsl(var(--ink))' }}>QR code expired</p>
                  <button
                    onClick={handleShowQR}
                    className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white rounded-full"
                    style={{ background: 'hsl(var(--whatsapp))' }}
                  >
                    <ArrowClockwise size={16} weight="bold" /> Refresh
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3 mb-4">
                {reconnecting && (
                  <div
                    className="w-8 h-8 rounded-full border-2 animate-spin"
                    style={{ borderColor: 'hsl(var(--whatsapp) / 0.25)', borderTopColor: 'hsl(var(--whatsapp))' }}
                  />
                )}
                <button
                  onClick={handleShowQR}
                  className="px-6 py-2.5 text-sm font-semibold text-white rounded-full"
                  style={{ background: 'hsl(var(--whatsapp))', boxShadow: '0 8px 20px -8px hsl(var(--whatsapp) / 0.55)' }}
                >
                  {reconnecting ? 'Connecting…' : 'Connect WhatsApp'}
                </button>
              </div>
            )}
            <div className="text-xs mt-4 space-y-1.5 text-left rounded-xl px-4 py-3" style={{ color: 'hsl(var(--pt-muted))', background: 'hsl(var(--pt-secondary) / 0.7)', border: '1px solid hsl(var(--pt-border))' }}>
              <p>1. Open WhatsApp on your phone</p>
              <p>2. Go to Settings → Linked Devices</p>
              <p>3. Scan the QR code above</p>
            </div>
          </>
        ) : (
          <p className="text-sm pt-muted mb-2 max-w-xs">WhatsApp isn't connected for this workspace yet. Ask an admin to link it — customer documents will appear here once it's connected.</p>
        )}
      </div>
    );
  }

  const chatFiles = activeChat ? activeChat.messages.filter((m) => !!m.fileName) : [];
  // Oldest first, the order the operator reads the chat in.
  const untaggedInChat = [...chatFiles].reverse().filter(docNeedsTypeTag);
  const headName = activeChat ? readableName(activeChat.name, activeChat.phone) : null;
  const closeChat = () => {
    setSelectedChat(null);
    setSearchOpen(false);
    deepPhoneAppliedRef.current = null;
    if (searchParams.get('phone')) {
      const next = new URLSearchParams(searchParams);
      next.delete('phone');
      navigate({ pathname: '/app/whatsapp', search: next.toString() ? `?${next}` : '' }, { replace: true });
    }
  };
  const tagNext = () => {
    const first = untaggedInChat[0];
    if (!first) return;
    setTagQueue(true);
    setTypePickerFile(first);
  };

  return (
    <div className="wa-page h-full min-h-0 flex w-full min-w-0 overflow-hidden relative" style={{ background: 'hsl(var(--paper))', ...reveal(0) }}>
      {/* Inbox — hidden on phone while a chat is open */}
      <section
        className={`wa-inbox w-full md:w-[20rem] xl:w-[22rem] shrink-0 flex-col min-h-0 ${selectedChat ? 'hidden md:flex' : 'flex'}`}
        aria-label="WhatsApp chats"
      >
        <div className="wa-inbox-head">
          <div className="flex items-center gap-2 mb-2.5">
            <h1 className="wa-title">WhatsApp</h1>
            {reconnecting ? (
              <span className="wa-status warn" role="status"><span className="wa-status-dot" aria-hidden /> Reconnecting…</span>
            ) : (
              <span className="wa-status"><span className="wa-status-dot" aria-hidden /> Linked</span>
            )}
            <span className="ml-auto text-[12px] tabular-nums" style={{ color: 'hsl(var(--pt-muted))' }}>{plural(sortedChats.length, 'chat')}</span>
          </div>
          <label className="wa-search block">
            <span className="sr-only">Search chats</span>
            <MagnifyingGlass size={16} aria-hidden />
            <input
              value={chatSearch}
              onChange={e => setChatSearch(e.target.value)}
              placeholder="Search customers…"
              type="search"
            />
          </label>
        </div>
        <div className="flex-1 overflow-y-auto">
          {filteredChats.length === 0 ? (
            <div className="text-center py-14 px-6">
              <WhatsappLogo size={30} className="mx-auto mb-2" style={{ color: 'hsl(var(--pt-muted))' }} />
              <p className="text-sm font-semibold" style={{ color: 'hsl(var(--ink))' }}>
                {chatSearch ? 'No chat matches' : 'No documents received yet'}
              </p>
              <p className="text-[13px] mt-1" style={{ color: 'hsl(var(--pt-muted))' }}>
                {chatSearch ? 'Try a name or the last digits of the phone.' : 'Files customers send to the cafe WhatsApp appear here.'}
              </p>
            </div>
          ) : filteredChats.map(chat => (
            <ChatItem key={chat.phone} chat={chat} selected={selectedChat === chat.phone} onClick={handleSelectChat} unreadCount={unread.get(chat.phone) || 0} pinned={pinnedChats.has(chat.phone)} onPin={togglePin} receiving={(incomingByPhone.get(chat.phone) || []).filter(f => f.status !== 'failed').length} />
          ))}
        </div>
      </section>

      {/* Conversation — full screen on phone while open */}
      <section className={`flex-1 min-w-0 min-h-0 flex-col relative ${selectedChat ? 'flex' : 'hidden md:flex'}`} aria-label="Chat">
        {!activeChat ? (
          <div className="wa-wall flex-1 flex flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="w-14 h-14 rounded-2xl flex items-center justify-center" style={{ background: 'hsl(var(--whatsapp) / 0.12)' }}>
              <WhatsappLogo size={28} weight="fill" style={{ color: 'hsl(var(--whatsapp))' }} />
            </div>
            <p className="pt-display text-base font-semibold" style={{ color: 'hsl(var(--ink))' }}>Pick a chat</p>
            <p className="text-sm max-w-xs" style={{ color: 'hsl(var(--pt-muted))' }}>
              Its files open here. Set each file's type, then build the customer's profile.
            </p>
          </div>
        ) : (
          <>
            <header className="wa-chathead">
              <button type="button" onClick={closeChat} className="hub-btn icon ghost wa-back -ml-1" aria-label="Back to inbox">
                <CaretLeft size={20} weight="bold" aria-hidden />
              </button>
              {activeChat.dpUrl ? (
                <button type="button" className="wa-avatar sm" onClick={() => setDpPreview(activeChat.dpUrl!)} aria-label="Show profile picture">
                  <img src={activeChat.dpUrl} className="w-full h-full object-cover" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} alt="" />
                </button>
              ) : (
                <span className="wa-avatar sm" aria-hidden>
                  {/[\p{L}\p{N}]/u.test(headName!.title[0] || '') ? headName!.title[0].toUpperCase() : <WhatsappLogo size={17} weight="fill" />}
                </span>
              )}
              <div className="flex-1 min-w-0">
                <p className="text-[15px] font-semibold truncate" style={{ color: 'hsl(var(--ink))' }}>{headName!.title}</p>
                <p className="text-[12px] truncate" style={{ color: 'hsl(var(--pt-muted))' }}>
                  {headName!.waName ? `${headName!.waName} · ` : headName!.title === activeChat.name ? `${formatPhoneDisplay(activeChat.phone)} · ` : ''}
                  {plural(activeChat.messages.length, 'file')}
                </p>
              </div>
              <label className="wa-search hidden md:block w-44 xl:w-56">
                <span className="sr-only">Search files in this chat</span>
                <MagnifyingGlass size={16} aria-hidden />
                <input value={msgSearch} onChange={e => setMsgSearch(e.target.value)} placeholder="Search…" type="search" />
              </label>
              <button
                type="button"
                className="hub-btn wa icon icon-lg"
                title="Request documents"
                aria-label="Request documents"
                onClick={() => requestDocs(activeChat.phone)}
              >
                <PaperPlaneTilt size={17} aria-hidden /> <span className="wa-label">Ask for documents</span>
              </button>
              <button
                type="button"
                className="hub-btn icon icon-lg"
                title="Profile"
                aria-label="Profile"
                onClick={() => navigate(`/app/customers/${encodeURIComponent(activeChat.phone)}`)}
              >
                <UserCircle size={18} aria-hidden /> <span className="wa-label">Profile</span>
              </button>
              <div className="relative" ref={chatMenu.ref}>
                <button
                  type="button"
                  className="hub-btn icon ghost"
                  title="More chat actions"
                  aria-label="More chat actions"
                  aria-haspopup="menu"
                  aria-expanded={chatMenu.open}
                  onClick={() => chatMenu.setOpen((v) => !v)}
                >
                  <DotsThree size={20} weight="bold" aria-hidden />
                </button>
                {chatMenu.open && (
                  <div className="wa-menu down" role="menu">
                    <button type="button" role="menuitem" className="md:!hidden" onClick={() => { chatMenu.setOpen(false); setSearchOpen(true); }}>
                      <MagnifyingGlass size={16} aria-hidden /> Search files
                    </button>
                    <button type="button" role="menuitem" onClick={() => { chatMenu.setOpen(false); selectIdDocs(); }}>
                      <CheckSquare size={16} aria-hidden /> Select ID documents
                    </button>
                    <button type="button" role="menuitem" onClick={() => { chatMenu.setOpen(false); assignChat(activeChat.phone, activeChat.name); }}>
                      <AddressBook size={16} aria-hidden /> Save as a customer
                    </button>
                  </div>
                )}
              </div>
            </header>

            {(searchOpen || msgSearch) && (
              <div className="md:hidden shrink-0 flex items-center gap-2 px-3 py-2 border-b" style={{ borderColor: 'hsl(var(--pt-border))', background: 'hsl(var(--pt-card))' }}>
                <label className="wa-search flex-1">
                  <span className="sr-only">Search files in this chat</span>
                  <MagnifyingGlass size={16} aria-hidden />
                  <input autoFocus value={msgSearch} onChange={e => setMsgSearch(e.target.value)} placeholder="Search files…" type="search" />
                </label>
                <button type="button" className="hub-btn icon ghost" aria-label="Close search" onClick={() => { setMsgSearch(''); setSearchOpen(false); }}>
                  <X size={18} aria-hidden />
                </button>
              </div>
            )}

            {chatFiles.length > 0 && selectedDocs.size === 0 && (
              untaggedInChat.length > 0 ? (
                <div className="wa-next todo" role="status">
                  <Tag size={18} weight="bold" className="shrink-0" style={{ color: 'hsl(var(--accent-ink))' }} aria-hidden />
                  <p className="flex-1 min-w-0">
                    <b>{plural(untaggedInChat.length, 'file')} need{untaggedInChat.length === 1 ? 's' : ''} a type.</b>{' '}
                    <span className="hidden sm:inline" style={{ color: 'hsl(var(--ink-soft))' }}>Set it to read details into the profile.</span>
                  </p>
                  <button type="button" className="hub-btn" onClick={tagNext}>
                    Set types
                  </button>
                </div>
              ) : (
                <div className="wa-next done" role="status">
                  <CheckCircle size={18} weight="fill" className="shrink-0" style={{ color: 'hsl(var(--whatsapp))' }} aria-hidden />
                  <p className="flex-1 min-w-0">
                    <b>Every file has a type.</b>{' '}
                    <span className="hidden sm:inline" style={{ color: 'hsl(var(--ink-soft))' }}>Pick the ID documents to build the profile.</span>
                  </p>
                  <button type="button" className="hub-btn" onClick={selectIdDocs}>
                    Select ID documents
                  </button>
                </div>
              )
            )}

            {memberChips.length > 0 && (
              <div className="wa-chips" role="group" aria-label="Show files of">
                {[{ id: null as string | null, name: 'All', count: activeChat.messages.length }, ...memberChips].map((c) => {
                  const active = memberFilter === c.id;
                  const unsorted = c.id === UNSORTED;
                  return (
                    <button
                      key={c.id ?? 'all'}
                      type="button"
                      aria-pressed={active}
                      onClick={() => { setMemberFilter(c.id); userScrolledUpRef.current = false; }}
                      className={`wa-chip ${unsorted && !active ? 'unsorted' : ''}`}
                    >
                      <span className="truncate">{c.name}</span>
                      <span className="n tabular-nums">{c.count}</span>
                    </button>
                  );
                })}
              </div>
            )}
            <div
              ref={msgContainerRef}
              onScroll={() => { const el = msgContainerRef.current; if (el) userScrolledUpRef.current = el.scrollHeight - el.scrollTop - el.clientHeight > 100; }}
              className="wa-wall flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 pb-28"
            >
              {reversedMessages.length === 0 && activeIncoming.length === 0 && (
                <p className="text-center text-sm py-10" style={{ color: 'hsl(var(--pt-muted))' }}>
                  {msgSearch ? 'No file matches this search.' : memberFilter ? 'No files for this person.' : 'No files in this chat yet.'}
                </p>
              )}
              {reversedMessages.map((msg, i) => {
                const msgDate = new Date(msg.timestamp).toLocaleDateString();
                const prevDate = i > 0 ? new Date(reversedMessages[i-1].timestamp).toLocaleDateString() : null;
                const showDate = msgDate !== prevDate;
                const today = new Date().toLocaleDateString();
                const yesterday = new Date(Date.now()-86400000).toLocaleDateString();
                const label = msgDate === today ? 'Today' : msgDate === yesterday ? 'Yesterday' : msgDate;
                return (
                  <div key={msg.id}>
                    {showDate && (
                      <div className="text-center py-2"><span className="wa-day">{label}</span></div>
                    )}
                    <MessageCard
                      msg={msg} onClick={handleOpenFile}
                      selected={selectedDocs.has(msg.id)}
                      selectUiActive={selectedDocs.size > 0}
                      onToggleSelect={toggleDocSelection}
                      onDelete={handleDeleteDoc}
                      onSetType={(m: Message) => setTypePickerFile(m)}
                      preview={msg.fileName ? previews.get(msg.fileName) : undefined}
                    />
                  </div>
                );
              })}
              {activeIncoming.map(f => <IncomingCard key={f.fileName} file={f} />)}
              <div ref={messagesEndRef} />
            </div>

            {selectedDocs.size > 0 && (
              <div className="wa-selbar" role="toolbar" aria-label="Selected files">
                <span className="text-[13.5px] font-semibold whitespace-nowrap pr-1">
                  {selectedDocs.size} selected
                  {untaggedSelected.length > 0 ? <span className="hidden sm:inline">{` · ${untaggedSelected.length} need tag`}</span> : null}
                </span>
                {untaggedSelected.length > 0 ? (
                  <button
                    type="button"
                    className="main"
                    onClick={() => {
                      const first = untaggedSelected[0];
                      if (first) setTypePickerFile(first);
                      toast.info(
                        untaggedSelected.length === 1
                          ? 'Set the document type, then Build Profile'
                          : `Tag ${untaggedSelected.length} docs, then Build Profile`,
                      );
                    }}
                  >
                    <Tag size={14} weight="bold" aria-hidden /> Tag first
                  </button>
                ) : (
                  <button type="button" className="main" onClick={startBuildProfile}>
                    Build Profile
                  </button>
                )}
                {chatPeople.length > 0 && (
                  <button type="button" className="soft" onClick={() => setMoveOpen(true)} title="Move to a person" aria-label="Move to a person">
                    Move
                  </button>
                )}
                <button type="button" className="soft" onClick={clearSelection} title="Clear selection">
                  Clear
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {/* Move selected files to a member of this phone (per-person folders) */}
      {moveOpen && selectedDocs.size > 0 && (() => {
        const sel = Array.from(selectedDocs.values()).map((m) => memberOf(m));
        const current = sel.every((x) => x === sel[0]) ? sel[0] ?? null : '__mixed__';
        return (
          <MoveToPersonDialog
            people={chatPeople}
            currentId={current}
            count={selectedDocs.size}
            onMove={moveSelectedToPerson}
            onClose={() => setMoveOpen(false)}
          />
        );
      })()}

      {/* Customer Picker Modal */}
      {showPicker && (
        <CustomerPicker
          onCancel={() => setShowPicker(false)}
          onConfirm={onPickerConfirm}
          docCount={selectedDocs.size}
        />
      )}

      {/* Extracting overlay */}
      {extracting && (
        <div className="hub-overlay" role="status" aria-live="polite">
          <div className="hub-dialog text-center !max-w-xs">
            <div
              className="w-8 h-8 rounded-full border-2 animate-spin mx-auto mb-3"
              style={{ borderColor: 'hsl(var(--marigold) / 0.25)', borderTopColor: 'hsl(var(--marigold))' }}
            />
            <p className="text-sm font-semibold" style={{ color: 'hsl(var(--ink))' }}>
              Reading {selectedDocs.size} document{selectedDocs.size !== 1 ? 's' : ''}…
            </p>
            <p className="text-[12.5px] mt-1" style={{ color: 'hsl(var(--pt-muted))' }}>This takes a few seconds per document.</p>
          </div>
        </div>
      )}

      {/* Extraction error */}
      {extractError && !extracting && (
        <div className="hub-overlay" onClick={() => setExtractError('')}>
          <div className="hub-dialog !max-w-sm" role="alertdialog" aria-modal="true" aria-labelledby="wa-extract-error" onClick={(e) => e.stopPropagation()}>
            <p id="wa-extract-error" className="text-[15px] font-bold mb-2 flex items-center gap-2" style={{ color: 'hsl(0 65% 42%)' }}>
              <WarningCircle size={20} weight="fill" aria-hidden /> Extraction failed
            </p>
            <p className="text-[13px] whitespace-pre-line" style={{ color: 'hsl(var(--ink-soft))' }}>{extractError}</p>
            <button type="button" className="hub-btn w-full mt-4" onClick={() => setExtractError('')} autoFocus>OK</button>
          </div>
        </div>
      )}

      {/* Extraction confirm modal */}
      {extractedSuggestions && (
        <ExtractionConfirmModal
          suggestions={extractedSuggestions}
          phone={
            Array.from(selectedDocs.values()).map((d) => d.phone).find(Boolean)
            || selectedChat
            || undefined
          }
          onCancel={() => { setExtractedSuggestions(null); setTargetPersonId(null); }}
          onConfirm={onConfirmExtraction}
        />
      )}

      {/* DP preview */}
      {dpPreview && (
        <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center" onClick={() => setDpPreview(null)}>
          <img src={dpPreview} className="max-w-[80vw] max-h-[80vh] rounded-xl shadow-2xl object-contain" alt="Profile picture" />
        </div>
      )}

      <MediaViewer
        file={viewerResolved}
        items={viewerStripItems}
        index={viewerIndex}
        opening={!!viewerFile && viewerResolved?.ready === false}
        onClose={handleCloseViewer}
        onPrev={handlePrevViewer}
        onNext={handleNextViewer}
        onSelectItem={(id) => {
          const msg = viewerMessages.find((m) => m.id === id);
          if (msg) paintViewer(msg);
        }}
        onPrint={() => {
          const driveId = driveIdFromUrl(viewerFile?.fileUrl) || viewerFile?.id;
          if (!driveId || !viewerFile) return;
          const kind = mediaKindOf(viewerFile.fileName || '');
          // Photos go to the paper editor to be fixed first; PDFs print directly.
          if (kind === 'image') {
            void resolveDocPrintPath(driveId, {
              phone: viewerFile.phone,
              name: viewerFile.name,
              fileName: viewerFile.fileName,
              tag: viewerFile.tag,
            }).then((p) => navigate(p));
            handleCloseViewer();
            return;
          }
          void getCachedBlob(driveId, async () => {
            const res = await api.get(`/drive/download/${driveId}`, { responseType: 'blob' });
            return new Blob([res.data], { type: String(res.headers['content-type'] ?? 'application/pdf') });
          }).then((blob) => {
            printBlob(blob);
          }).catch((err) => {
            toast.error('Failed to load: ' + (err.message || 'unknown'));
          });
        }}
        onOpenInPhotoEditor={() => {
          const driveId = driveIdFromUrl(viewerFile?.fileUrl) || viewerFile?.id;
          if (!driveId || !viewerFile) return;
          navigate(photoEditorPath(driveId, viewerFile));
        }}
        onDownload={() => {
          const driveId = driveIdFromUrl(viewerFile?.fileUrl) || viewerFile?.id;
          if (!driveId || !viewerFile) return;
          void getCachedBlob(driveId, async () => {
            const res = await api.get(`/drive/download/${driveId}`, { responseType: 'blob' });
            return new Blob([res.data], { type: String(res.headers['content-type'] ?? 'application/octet-stream') });
          }).then((blob) => {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = viewerFile.fileName || 'file';
            a.click();
          }).catch((err) => {
            toast.error('Download failed: ' + (err.message || 'unknown'));
          });
        }}
        onDelete={() => {
          if (!viewerFile) return;
          const id = viewerFile.id;
          api.delete('/drive/files/' + id).then(() => {
            handleDeleteDoc(id);
            handleCloseViewer();
          }).catch((err: any) => {
            toast.error(err?.response?.data?.error || err?.message || 'Delete failed');
          });
        }}
        showDelete={!!viewerFile}
        showPrint
        showPhotoEditor
      />
      {typePickerFile && (
        <DocTypePickerModal
          key={typePickerFile.id}
          fileId={typePickerFile.id}
          onClose={() => { setTypePickerFile(null); setTagQueue(false); }}
          onDone={(tag) => {
            const fileId = typePickerFile.id;
            const apply = (m: Message) =>
              m.id === fileId ? { ...m, tag, needsType: false } : m;
            setChats((prev) => {
              const next = new Map(prev);
              for (const [phone, chat] of next) {
                next.set(phone, { ...chat, messages: chat.messages.map(apply) });
              }
              return next;
            });
            // Keep selection in sync so Build Profile unlocks after Tag (was stuck on stale needsType).
            setSelectedDocs((prev) => {
              if (!prev.has(fileId)) return prev;
              const next = new Map(prev);
              const cur = next.get(fileId)!;
              next.set(fileId, { ...cur, tag, needsType: false });
              return next;
            });
            const nextUntyped = tagQueue ? untaggedInChat.find((m) => m.id !== fileId) : undefined;
            if (nextUntyped) {
              setTypePickerFile(nextUntyped);
            } else {
              setTypePickerFile(null);
              setTagQueue(false);
            }
          }}
        />
      )}
    </div>
  );
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

function CustomerPicker({ onCancel, onConfirm, docCount }: { onCancel: () => void; onConfirm: (personId: string) => void; docCount: number }) {
  const [households, setHouseholds] = useState<Household[] | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ phone: '', name: '', relationship: 'self' });
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  useEscape(onCancel);

  useEffect(() => {
    api.get('/customers/households').then(r => setHouseholds(Array.isArray(r.data) ? r.data : [])).catch(() => setHouseholds([]));
  }, []);

  const handleCreatePerson = async (phone: string, name: string, relationship: string) => {
    const r = await api.post('/customers/persons', { phone, name, displayLabel: name, relationship });
    return r.data.id;
  };

  const handleQuickCreate = async () => {
    if (!form.phone || !form.name) return;
    setCreating(true);
    try {
      const id = await handleCreatePerson(form.phone, form.name, form.relationship);
      onConfirm(id);
    } finally {
      setCreating(false);
    }
  };

  const q = query.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  const shown = (households || [])
    .map((h) => ({
      ...h,
      persons: !q ? h.persons : h.persons.filter((p) =>
        (p.displayLabel || p.name || '').toLowerCase().includes(q) || (qDigits.length >= 3 && h.phone.replace(/\D/g, '').includes(qDigits))),
    }))
    .filter((h) => h.persons.length > 0);

  return (
    <div className="hub-overlay sheet" onClick={onCancel}>
      <div
        onClick={e => e.stopPropagation()}
        className="hub-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wa-picker-title"
      >
        <div className="flex items-start gap-3 mb-1">
          <h2 id="wa-picker-title" className="pt-display text-lg font-bold flex-1" style={{ color: 'hsl(var(--ink))' }}>
            Whose {docCount === 1 ? 'document is this' : `${docCount} documents are these`}?
          </h2>
          <button type="button" className="hub-btn icon ghost -mt-1 -mr-2" onClick={onCancel} aria-label="Close">
            <X size={18} aria-hidden />
          </button>
        </div>
        <p className="text-[13px] mb-4" style={{ color: 'hsl(var(--pt-muted))' }}>
          Pick the person. Their details are read from the {docCount === 1 ? 'document' : 'documents'} and saved to their profile.
        </p>

        {!showCreate ? (
          <>
            <label className="wa-search block mb-3">
              <span className="sr-only">Search people</span>
              <MagnifyingGlass size={16} aria-hidden />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or phone" type="search" />
            </label>
            <div className="space-y-4 mb-4">
              {households === null && (
                <div className="space-y-2" aria-hidden>
                  {[0, 1, 2].map((i) => <div key={i} className="h-12 rounded-xl animate-pulse" style={{ background: 'hsl(var(--pt-secondary))' }} />)}
                </div>
              )}
              {households !== null && shown.length === 0 && (
                <p className="text-[13px] text-center py-4" style={{ color: 'hsl(var(--pt-muted))' }}>
                  {q ? 'Nobody matches. Add them as a new person.' : 'No customers yet. Add the first one.'}
                </p>
              )}
              {shown.map(h => (
                <div key={h.phone}>
                  <p className="text-[12px] font-semibold mb-1.5 px-1 tabular-nums" style={{ color: 'hsl(var(--pt-muted))' }}>{formatPhoneDisplay(h.phone)}</p>
                  <div className="space-y-1.5">
                    {h.persons.map(p => (
                      <button key={p.id} type="button" onClick={() => onConfirm(p.id)} className="wa-person">
                        <span
                          className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold shrink-0"
                          style={{ background: 'hsl(var(--marigold) / 0.16)', color: 'hsl(var(--accent-ink))' }}
                          aria-hidden
                        >
                          {(p.displayLabel || p.name)?.[0]?.toUpperCase()}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-[14px] font-semibold truncate" style={{ color: 'hsl(var(--ink))' }}>{p.displayLabel || p.name}</span>
                          <span className="block text-[12px] capitalize" style={{ color: 'hsl(var(--pt-muted))' }}>{p.relationship}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setShowCreate(true)} className="hub-btn w-full">+ New person</button>
          </>
        ) : (
          <div className="space-y-3">
            <div>
              <label className="hub-label" htmlFor="wa-new-phone">Mobile number</label>
              <input
                id="wa-new-phone"
                value={form.phone}
                onChange={e => setForm({ ...form, phone: e.target.value })}
                placeholder="10-digit mobile"
                inputMode="tel"
                autoComplete="off"
                className="hub-input"
              />
            </div>
            <div>
              <label className="hub-label" htmlFor="wa-new-name">Name</label>
              <input id="wa-new-name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} autoComplete="off" className="hub-input" />
            </div>
            <div>
              <label className="hub-label" htmlFor="wa-new-rel">Relationship</label>
              <select id="wa-new-rel" value={form.relationship} onChange={e => setForm({ ...form, relationship: e.target.value })} className="hub-input">
                <option value="self">Self</option>
                <option value="spouse">Spouse</option>
                <option value="parent">Parent</option>
                <option value="child">Child</option>
                <option value="sibling">Sibling</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setShowCreate(false)} className="hub-btn">Back</button>
              <button
                type="button"
                onClick={handleQuickCreate}
                disabled={!form.phone || !form.name || creating}
                className="hub-btn wa flex-1"
              >
                {creating ? 'Saving…' : 'Create & Use'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ExtractionConfirmModal({
  suggestions,
  phone,
  onCancel,
  onConfirm,
}: {
  suggestions: Record<string, any>;
  phone?: string;
  onCancel: () => void;
  onConfirm: (fields: Record<string, any>, target?: ExtractSaveTarget) => void;
}) {
  const [accepted, setAccepted] = useState<Record<string, any>>({ ...suggestions });
  const [target, setTarget] = useState<ExtractSaveTarget>({
    chooseProfile: false,
    chosenPersonId: null,
    chosenLabel: null,
  });
  useEscape(onCancel);

  const toggle = (key: string) => {
    setAccepted((prev: any) => {
      const next = { ...prev };
      if (next[key]) delete next[key];
      else next[key] = suggestions[key];
      return next;
    });
  };
  const updateValue = (key: string, value: string) => {
    setAccepted((prev: any) => ({ ...prev, [key]: { ...prev[key], value, source: 'document_corrected' } }));
  };
  const total = Object.keys(suggestions).length;
  const kept = Object.keys(accepted).length;

  return (
    <div className="hub-overlay sheet" onClick={onCancel}>
      <div
        onClick={e => e.stopPropagation()}
        className="hub-dialog wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wa-review-title"
      >
        <div className="flex items-start gap-3 mb-1">
          <h2 id="wa-review-title" className="pt-display text-lg font-bold flex-1" style={{ color: 'hsl(var(--ink))' }}>Check the details</h2>
          <button type="button" className="hub-btn icon ghost -mt-1 -mr-2" onClick={onCancel} aria-label="Close">
            <X size={18} aria-hidden />
          </button>
        </div>
        <p className="text-[13px] mb-3" style={{ color: 'hsl(var(--pt-muted))' }}>
          Read from the documents. Fix a value if it is wrong, untick one to leave it out.
        </p>
        <QrNote suggestions={suggestions} />
        <ExtractProfileTarget
          value={target}
          onChange={setTarget}
          phone={phone}
          hint="Only family members on this phone — pick who these details belong to (e.g. bank passbook with no name)."
        />
        <div className="space-y-2 my-4">
          {Object.entries(suggestions).map(([k, v]: [string, any]) => {
            const id = `wa-field-${k}`;
            return (
              <div key={k} className="wa-fieldrow">
                <input
                  type="checkbox"
                  checked={!!accepted[k]}
                  onChange={() => toggle(k)}
                  aria-label={`Save ${k.replace(/_/g, ' ')}`}
                  className="w-5 h-5"
                  style={{ accentColor: 'hsl(var(--whatsapp))' }}
                />
                <label htmlFor={id} className="text-[13px] font-medium capitalize truncate" style={{ color: 'hsl(var(--ink-soft))' }}>
                  {k.replace(/_/g, ' ')}
                </label>
                <input
                  id={id}
                  value={accepted[k]?.value || v.value || ''}
                  onChange={e => updateValue(k, e.target.value)}
                  disabled={!accepted[k]}
                  className="hub-input"
                />
              </div>
            );
          })}
        </div>
        <div className="flex gap-2 sticky bottom-0 pt-2" style={{ background: 'hsl(var(--pt-card))' }}>
          <button type="button" onClick={onCancel} className="hub-btn">Cancel</button>
          <button
            type="button"
            onClick={() => onConfirm(accepted, target)}
            disabled={(target.chooseProfile && !target.chosenPersonId) || kept === 0}
            className="hub-btn wa flex-1"
          >
            Confirm & Save{kept < total ? ` (${kept} of ${total})` : ''}
          </button>
        </div>
      </div>
    </div>
  );
}
