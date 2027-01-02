/**
 * File Manager — Explorer-style, operator UX.
 * Folders = customers · click file = open preview · right-click = actions.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  FolderOpen, Folder, MagnifyingGlass, UploadSimple, ArrowsClockwise,
  File as FileIcon, Image as ImageIcon, FilePdf, CaretRight, CaretLeft, SquaresFour,
  ListBullets, DownloadSimple, Trash, Camera, SpinnerGap, CheckSquare,
  List, X, Clock, FolderSimpleDashed, PencilSimple, ArrowsMerge, ArrowBendUpRight,
  Check, DotsThree, Printer, LinkSimple,
} from '@phosphor-icons/react';
import {
  MediaViewer,
  displayName as mediaDisplayName,
  type MediaViewerStripItem,
} from '@cybercontrol/media-viewer';
import api, { API_URL } from '../../shared/api';
import { toast } from '../../shared/toast';
import { getCachedBlob, prefetchDriveFile, printBlob } from '../../shared/fileCache';
import { isCardType as isCardTag } from '@cybercontrol/media-tools';
import { formatPhoneDisplay, phonesMatch } from '../../shared/phone';
import { useReveal } from '../../shared/useReveal';
import { useAuthStore } from '../auth/store';
import PdfThumb from './PdfThumb';
import {
  MergePersonDialog, MoveToPersonDialog, RenamePersonDialog, UNSORTED, type PersonFolder,
} from './PersonFolderDialogs';
import { loadPeopleByPhone, moveFilesToPerson as apiMoveFilesToPerson } from './people';
import './files.css';

/** Where a file came from, in the operator's words (stored values are ids like "manual-upload"). */
function sourceLabel(source?: string) {
  const s = (source || 'whatsapp').toLowerCase();
  if (s === 'whatsapp') return 'WhatsApp';
  if (s === 'manual-upload' || s === 'upload') return 'Uploaded';
  if (s.includes('scan')) return 'Scanned';
  if (s.includes('extension')) return 'Extension';
  return s.replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function shortDate(ts?: string) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

type DriveFile = {
  id: string;
  fileName: string;
  fileUrl?: string;
  customerId?: string;
  customerName?: string;
  timestamp?: string;
  tag?: string;
  source?: string;
  mimeType?: string;
  driveFileId?: string;
  /** Person (profile) of this phone the file is filed under; null = Unsorted. */
  personId?: string | null;
};

type FolderRow = { phone: string; name: string; count: number };
type PersonRow = { id: string; name: string; count: number };
type TypeFilter = 'all' | 'photos' | 'pdfs';
type SortMode = 'newest' | 'name';

/** Cap visible folders so 500–600 customers stay usable; search finds the rest. */
const FOLDER_CAP = 50;
/** Cap Recent list (opened + newest received). */
const RECENT_CAP = 50;

const TYPE_FILTERS: { id: TypeFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'photos', label: 'Photos' },
  { id: 'pdfs', label: 'PDFs' },
];

const SORT_MODES: { id: SortMode; label: string }[] = [
  { id: 'newest', label: 'Newest' },
  { id: 'name', label: 'Name' },
];

function openedStorageKey(workspaceId: string | undefined | null) {
  return workspaceId ? `cc-fm-recent-opened:${workspaceId}` : null;
}

function readOpenedIds(workspaceId: string | undefined | null): string[] {
  const key = openedStorageKey(workspaceId);
  if (!key) return [];
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeOpenedIds(workspaceId: string | undefined | null, ids: string[]) {
  const key = openedStorageKey(workspaceId);
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(ids.slice(0, 40)));
  } catch { /* private mode */ }
}

function customerLabelOf(f: DriveFile) {
  const phone = (f.customerId || '').trim();
  if (!phone) return 'Unassigned';
  return folderLabel(phone, f.customerName || '');
}

function isImage(f: DriveFile) {
  const n = (f.fileName || '').toLowerCase();
  const m = (f.mimeType || '').toLowerCase();
  return m.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp)$/i.test(n);
}
function isPdf(f: DriveFile) {
  const n = (f.fileName || '').toLowerCase();
  const m = (f.mimeType || '').toLowerCase();
  return m.includes('pdf') || n.endsWith('.pdf');
}

/** Strip noisy WA prefixes like 9198…_1699…_ for display */
function displayName(fileName: string) {
  return mediaDisplayName(fileName);
}

function folderLabel(phone: string, name: string) {
  if (phone === '__unassigned__') return 'Unassigned';
  const nm = (name || '').trim();
  if (nm && nm !== phone && !/^\d{10,15}$/.test(nm)) return nm;
  return phone;
}

function FileGlyph({ f, size = 36 }: { f: DriveFile; size?: number }) {
  if (isPdf(f)) return <FilePdf size={size} weight="fill" style={{ color: 'hsl(0 65% 48%)' }} />;
  if (isImage(f)) return <ImageIcon size={size} weight="fill" style={{ color: 'hsl(200 65% 40%)' }} />;
  return <FileIcon size={size} weight="fill" style={{ color: 'hsl(var(--pt-muted))' }} />;
}

/** Authenticated tile thumbnail — Drive's small JPEG, not the full file. */
function authThumbUrl(fileId: string) {
  const token = useAuthStore.getState().accessToken || '';
  return `${API_URL}/drive/thumb/${fileId}?token=${encodeURIComponent(token)}`;
}

/** Full-file download URL — open / print / fallback if the thumb proxy is down. */
function authFileUrl(fileId: string) {
  const token = useAuthStore.getState().accessToken || '';
  return `${API_URL}/drive/download/${fileId}?token=${encodeURIComponent(token)}`;
}

/**
 * The shared link to one file: /app/files?file=<id> opens it in its folder. The AI's hub_* tools
 * give the same link (and take it as a fileId), so the operator and the AI name a file the same way.
 */
function fileLink(f: Pick<DriveFile, 'id'>, origin = window.location.origin) {
  return `${origin}/app/files?file=${encodeURIComponent(f.id)}`;
}

function driveIdOf(f: DriveFile) {
  return f.driveFileId || f.id;
}

function Thumb({ f }: { f: DriveFile }) {
  const [useFull, setUseFull] = useState(false);
  const [broken, setBroken] = useState(false);
  const id = driveIdOf(f);
  if (isPdf(f)) {
    return (
      <PdfThumb
        fileId={id}
        driveThumbUrl={f.fileUrl}
      />
    );
  }
  if (isImage(f) && !broken) {
    return (
      <img
        src={useFull ? authFileUrl(id) : authThumbUrl(id)}
        alt=""
        className="w-full h-full object-cover"
        loading="lazy"
        onError={() => {
          if (!useFull) setUseFull(true);
          else setBroken(true);
        }}
      />
    );
  }
  return <FileGlyph f={f} size={40} />;
}

export default function FileManager() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const workspaceId = useAuthStore((s) => s.user?.workspaceId);
  const { reveal, trigger } = useReveal({ auto: false });
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [folderPhone, setFolderPhone] = useState<string | null>(null);
  /** Inside a phone folder with people: null = the person folders; a person id or UNSORTED = its files. */
  const [folderPerson, setFolderPerson] = useState<string | null>(null);
  /** People of each phone (profiles), from /customers/households. */
  const [peopleByPhone, setPeopleByPhone] = useState<Map<string, PersonFolder[]>>(new Map());
  const [moveIds, setMoveIds] = useState<string[] | null>(null);
  const [renaming, setRenaming] = useState<PersonFolder | null>(null);
  const [merging, setMerging] = useState<PersonFolder | null>(null);
  /** Virtual “Recent” view (not a customer folder). */
  const [recentMode, setRecentMode] = useState(false);
  const [openedIds, setOpenedIds] = useState<string[]>(() => readOpenedIds(useAuthStore.getState().user?.workspaceId));
  const deepPhoneAppliedRef = useRef<string | null>(null);
  const deepRecentAppliedRef = useRef(false);
  const deepFileAppliedRef = useRef<string | null>(null);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  /** Type filter for folder / Recent file lists. */
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  /** Sort for folder / Recent: Newest = date desc; Name = A–Z. */
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    file: DriveFile;
    url: string;
    kind: 'image' | 'pdf';
    placeholderUrl?: string;
    ready?: boolean;
  } | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; file: DriveFile } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [isNarrow, setIsNarrow] = useState(false); // phone / small tablet portrait
  const [foldersOpen, setFoldersOpen] = useState(false); // phone folders drawer
  const [folderNavSearch, setFolderNavSearch] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const blobUrlCache = useRef<Map<string, string>>(new Map());
  const mainRef = useRef<HTMLElement>(null);
  const folderDrawerSearchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setOpenedIds(readOpenedIds(workspaceId));
  }, [workspaceId]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const apply = () => setIsNarrow(mq.matches);
    apply();
    // Older WebViews used addListener; phone Chrome supports addEventListener.
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
    mq.addListener(apply);
    return () => mq.removeListener(apply);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, people] = await Promise.all([
        api.get('/drive/files/ws'),
        // People are optional: without them every phone folder shows its files directly.
        loadPeopleByPhone(),
      ]);
      setFiles(Array.isArray(r.data) ? r.data : []);
      setPeopleByPhone(people);
    } catch (e: any) {
      toast.error(e.response?.data?.error || e.message || 'Failed to load files');
      setFiles([]);
    } finally {
      setLoading(false);
      trigger();
    }
  }, [trigger]);

  useEffect(() => { load(); }, [load]);

  // Revoke blob URLs on unmount
  useEffect(() => () => {
    blobUrlCache.current.forEach((url) => URL.revokeObjectURL(url));
    blobUrlCache.current.clear();
  }, []);

  useEffect(() => {
    const close = () => setCtx(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const folders: FolderRow[] = useMemo(() => {
    const map = new Map<string, FolderRow>();
    for (const f of files) {
      const phone = (f.customerId || '').trim() || '__unassigned__';
      const cur = map.get(phone);
      if (cur) {
        cur.count += 1;
        // Prefer a real name over phone digits when we see one
        if (f.customerName && f.customerName !== phone && !/^\d{10,15}$/.test(f.customerName)) {
          cur.name = f.customerName;
        }
      } else {
        map.set(phone, {
          phone,
          name: folderLabel(phone, f.customerName || ''),
          count: 1,
        });
      }
    }
    return [...map.values()].sort((a, b) => {
      if (a.phone === '__unassigned__') return 1;
      if (b.phone === '__unassigned__') return -1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  }, [files]);

  // Profile / Today deep-link: /app/files?phone=… opens that customer folder.
  useEffect(() => {
    const want = searchParams.get('phone');
    if (!want || folders.length === 0) return;
    if (deepPhoneAppliedRef.current === want) return;
    const match = folders.find(
      (f) => f.phone !== '__unassigned__' && phonesMatch(f.phone, want),
    );
    if (!match) return;
    deepPhoneAppliedRef.current = want;
    setRecentMode(false);
    setFolderPhone(match.phone);
  }, [searchParams, folders]);

  // Shared file link (fileLink): /app/files?file=� opens the file's folder and the file.
  useEffect(() => {
    const want = searchParams.get('file');
    if (!want || loading) return;
    if (deepFileAppliedRef.current === want) return;
    deepFileAppliedRef.current = want;
    const match = files.find((x) => x.id === want || driveIdOf(x) === want);
    if (!match) {
      toast.error('This file is not in your files. It may have been deleted.');
      return;
    }
    setRecentMode(false);
    setFolderPhone((match.customerId || '').trim() || '__unassigned__');
    setFolderPerson(null);
    void openFile(match);
  }, [searchParams, files, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // /app/files?view=recent
  useEffect(() => {
    if (searchParams.get('view') !== 'recent') return;
    if (deepRecentAppliedRef.current) return;
    deepRecentAppliedRef.current = true;
    setFolderPhone(null);
    setRecentMode(true);
  }, [searchParams]);

  const matchesFileSearch = useCallback((f: DriveFile, q: string) => {
    if (!q) return true;
    return (
      (f.fileName || '').toLowerCase().includes(q)
      || displayName(f.fileName || '').toLowerCase().includes(q)
      || (f.customerName || '').toLowerCase().includes(q)
      || (f.customerId || '').toLowerCase().includes(q)
      || (f.tag || '').toLowerCase().includes(q)
      || customerLabelOf(f).toLowerCase().includes(q)
    );
  }, []);

  const matchesTypeFilter = useCallback((f: DriveFile, filter: TypeFilter) => {
    if (filter === 'all') return true;
    if (filter === 'photos') return isImage(f);
    if (filter === 'pdfs') return isPdf(f);
    return true;
  }, []);

  // ── Per-person folders inside a phone folder ──
  const phonePeople = useMemo(
    () => (folderPhone && folderPhone !== '__unassigned__' ? peopleByPhone.get(folderPhone) || [] : []),
    [folderPhone, peopleByPhone],
  );
  const hasPeople = phonePeople.length > 0;
  const personIdSet = useMemo(() => new Set(phonePeople.map((p) => p.id)), [phonePeople]);
  /** A file's person folder on the open phone: a known person id, or null (Unsorted). */
  const personOf = useCallback(
    (f: DriveFile) => (f.personId && personIdSet.has(f.personId) ? f.personId : null),
    [personIdSet],
  );
  const inPersonScope = useCallback((f: DriveFile) => {
    if (!hasPeople || folderPerson === null) return true;
    const pid = personOf(f);
    return folderPerson === UNSORTED ? pid === null : pid === folderPerson;
  }, [hasPeople, folderPerson, personOf]);
  const activePerson = folderPerson && folderPerson !== UNSORTED
    ? phonePeople.find((p) => p.id === folderPerson) || null
    : null;
  /** Person folders of the open phone, with file counts; Unsorted last (only when it has files). */
  const personRows: PersonRow[] = useMemo(() => {
    if (!hasPeople || !folderPhone) return [];
    const counts = new Map<string, number>();
    let unsorted = 0;
    for (const f of files) {
      if (((f.customerId || '').trim() || '__unassigned__') !== folderPhone) continue;
      const pid = personOf(f);
      if (pid) counts.set(pid, (counts.get(pid) || 0) + 1);
      else unsorted += 1;
    }
    const rows = phonePeople
      .map((p) => ({ id: p.id, name: p.name, count: counts.get(p.id) || 0 }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    if (unsorted > 0) rows.push({ id: UNSORTED, name: 'Unsorted', count: unsorted });
    return rows;
  }, [files, folderPhone, hasPeople, phonePeople, personOf]);

  // A new phone opens at its person folders; a folder that no longer exists (merged) closes.
  useEffect(() => { setFolderPerson(null); }, [folderPhone]);
  useEffect(() => {
    if (folderPerson && folderPerson !== UNSORTED && !personIdSet.has(folderPerson)) setFolderPerson(null);
  }, [folderPerson, personIdSet]);

  const visibleFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    const byTs = (a: DriveFile, b: DriveFile) =>
      String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
    const byName = (a: DriveFile, b: DriveFile) =>
      displayName(a.fileName || '').localeCompare(displayName(b.fileName || ''), undefined, { sensitivity: 'base' });
    const sortFiles = (list: DriveFile[]) =>
      [...list].sort(sortMode === 'name' ? byName : byTs);

    const applyFilters = (list: DriveFile[]) =>
      list.filter((f) => matchesFileSearch(f, q) && matchesTypeFilter(f, typeFilter));

    if (recentMode && !folderPhone) {
      // Name: plain A–Z. Newest: files you opened first, then newest received.
      if (sortMode === 'name') {
        return sortFiles(applyFilters(files)).slice(0, RECENT_CAP);
      }
      const byId = new Map(files.map((f) => [f.id, f]));
      const remembered: DriveFile[] = [];
      const seen = new Set<string>();
      for (const id of openedIds) {
        const hit = byId.get(id);
        if (hit && !seen.has(hit.id)) {
          remembered.push(hit);
          seen.add(hit.id);
        }
      }
      const rest = files.filter((f) => !seen.has(f.id)).sort(byTs);
      return applyFilters([...remembered, ...rest]).slice(0, RECENT_CAP);
    }

    return sortFiles(
      applyFilters(
        files.filter((f) => {
          const phone = (f.customerId || '').trim() || '__unassigned__';
          if (folderPhone && phone !== folderPhone) return false;
          return inPersonScope(f);
        }),
      ),
    );
  }, [files, folderPhone, search, recentMode, openedIds, typeFilter, sortMode, matchesFileSearch, matchesTypeFilter, inPersonScope]);

  /** Counts for type chips (same scope as current view, before type filter). */
  const typeFilterCounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    let pool: DriveFile[];
    if (recentMode && !folderPhone) {
      pool = files;
    } else if (folderPhone) {
      pool = files.filter((f) => ((f.customerId || '').trim() || '__unassigned__') === folderPhone && inPersonScope(f));
    } else {
      pool = [];
    }
    const matched = pool.filter((f) => matchesFileSearch(f, q));
    return {
      all: recentMode && !folderPhone ? Math.min(matched.length, RECENT_CAP) : matched.length,
      photos: matched.filter(isImage).length,
      pdfs: matched.filter(isPdf).length,
    };
  }, [files, folderPhone, recentMode, search, matchesFileSearch, inPersonScope]);

  const folderMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return folders;
    return folders.filter(
      (f) => f.name.toLowerCase().includes(q) || f.phone.toLowerCase().includes(q),
    );
  }, [folders, search]);

  /** At root: search → autocomplete matches (capped). No search → first 50 only. */
  const filteredFolders = useMemo(() => {
    if (folderPhone) return folderMatches; // unused at folder level for grid
    const q = search.trim();
    const list = q ? folderMatches : folders.filter((f) => f.phone !== '__unassigned__');
    const capped = list.slice(0, FOLDER_CAP);
    // Keep Unassigned reachable when not searching
    if (!q) {
      const un = folders.find((f) => f.phone === '__unassigned__');
      if (un && !capped.some((f) => f.phone === un.phone)) capped.push(un);
    }
    return capped;
  }, [folders, folderMatches, folderPhone, search]);

  const activeFolder = folderPhone ? folders.find((f) => f.phone === folderPhone) : null;
  const atRecent = recentMode && !folderPhone;
  const atRoot = !folderPhone && !recentMode;
  /** Phone folder with people, not inside a person yet: shows the person folders. */
  const atPeople = !!folderPhone && hasPeople && folderPerson === null;
  const showingFiles = !atRoot && !atPeople; // folder, person folder or Recent
  const canUpload = !!folderPhone && folderPhone !== '__unassigned__';
  const totalFolders = folders.length;
  const personLabel = activePerson ? activePerson.name : folderPerson === UNSORTED ? 'Unsorted' : null;
  const visiblePersonRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? personRows.filter((p) => p.name.toLowerCase().includes(q)) : personRows;
  }, [personRows, search]);

  const autocompleteFolders = useMemo(() => {
    if (folderPhone || recentMode || search.trim().length < 1) return [];
    return folderMatches.slice(0, FOLDER_CAP);
  }, [folderPhone, recentMode, search, folderMatches]);

  const clearSelection = () => {
    setSelectedIds(new Set());
    setSelectedId(null);
    setAnchorId(null);
  };

  const selectOnly = (id: string) => {
    setSelectedIds(new Set([id]));
    setSelectedId(id);
    setAnchorId(id);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setSelectedId(id);
    setAnchorId(id);
  };

  const selectRange = (toId: string) => {
    const ids = visibleFiles.map((f) => f.id);
    const from = anchorId ? ids.indexOf(anchorId) : ids.indexOf(toId);
    const to = ids.indexOf(toId);
    if (from < 0 || to < 0) {
      selectOnly(toId);
      return;
    }
    const [a, b] = from < to ? [from, to] : [to, from];
    setSelectedIds(new Set(ids.slice(a, b + 1)));
    setSelectedId(toId);
  };

  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFired = useRef(false);

  /**
   * Desktop: plain click opens only (no select). Ctrl/Cmd toggles; Shift range-selects.
   * Phone: tap opens; long-press starts selection; once selecting, tap toggles more files.
   */
  const onFileActivate = (e: React.MouseEvent, f: DriveFile) => {
    e.stopPropagation();
    if (isNarrow && longPressFired.current) {
      longPressFired.current = false;
      return; // long-press already selected — ignore synthetic click
    }
    if (e.ctrlKey || e.metaKey) {
      toggleSelect(f.id);
      return;
    }
    if (e.shiftKey) {
      selectRange(f.id);
      return;
    }
    // Mobile selection mode: after long-press selected something, further taps toggle
    if (isNarrow && selectedIds.size > 0) {
      toggleSelect(f.id);
      return;
    }
    void openFile(f);
  };

  const onFilePointerDown = (f: DriveFile) => {
    if (!isNarrow) return;
    longPressFired.current = false;
    longPressTimer.current = setTimeout(() => {
      longPressFired.current = true;
      selectOnly(f.id);
      try { navigator.vibrate?.(12); } catch { /* ignore */ }
      toast.success('Selection mode — tap more files, then Delete / Open');
    }, 450);
  };

  const onFilePointerUpOrCancel = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const fetchBlob = async (f: DriveFile) => {
    const id = driveIdOf(f);
    return getCachedBlob(id, async () => {
      const res = await api.get(`/drive/download/${id}`, { responseType: 'blob' });
      // Axios may give JSON error body as blob on 4xx
      if (res.status >= 400) throw new Error('Download failed');
      const type = String(res.headers['content-type'] ?? 'application/octet-stream');
      if (type.includes('application/json')) {
        const text = await (res.data as Blob).text();
        let msg = 'Download failed';
        try { msg = JSON.parse(text).error || msg; } catch { /* ignore */ }
        throw new Error(msg);
      }
      return new Blob([res.data], { type });
    });
  };

  const ensureBlobUrl = async (f: DriveFile) => {
    const id = driveIdOf(f);
    const cached = blobUrlCache.current.get(id);
    if (cached) return cached;
    const blob = await fetchBlob(f);
    const url = URL.createObjectURL(blob);
    blobUrlCache.current.set(id, url);
    return url;
  };

  const rememberOpened = (id: string) => {
    setOpenedIds((prev) => {
      const next = [id, ...prev.filter((x) => x !== id)];
      writeOpenedIds(workspaceId, next);
      return next;
    });
  };

  const openFile = async (f: DriveFile) => {
    setCtx(null);
    setSelectedId(f.id);
    if (!isImage(f) && !isPdf(f)) {
      setOpeningId(f.id);
      try {
        const url = await ensureBlobUrl(f);
        rememberOpened(f.id);
        window.open(url, '_blank', 'noopener');
      } catch (e: any) {
        toast.error(e.message || 'Could not open file');
      } finally {
        setOpeningId(null);
      }
      return;
    }
    const id = driveIdOf(f);
    const placeholder = authThumbUrl(id);
    const cached = blobUrlCache.current.get(id);
    const kind = isImage(f) ? 'image' as const : 'pdf' as const;
    rememberOpened(f.id);
    setPreview({
      file: f,
      url: cached || placeholder,
      kind,
      placeholderUrl: placeholder,
      ready: !!cached,
    });
    if (!cached) {
      setOpeningId(f.id);
      void ensureBlobUrl(f)
        .then((url) => {
          setPreview((p) => (p && p.file.id === f.id ? { ...p, url, ready: true } : p));
        })
        .catch((e: any) => {
          toast.error(e.message || 'Could not open file');
        })
        .finally(() => {
          setOpeningId((cur) => (cur === f.id ? null : cur));
        });
    }
    const idx = visibleFiles.findIndex((x) => x.id === f.id);
    for (const n of [visibleFiles[idx - 1], visibleFiles[idx + 1]]) {
      if (!n || (!isImage(n) && !isPdf(n))) continue;
      const nid = driveIdOf(n);
      prefetchDriveFile(nid, async () => {
        const res = await api.get(`/drive/download/${nid}`, { responseType: 'blob' });
        return new Blob([res.data], {
          type: String(res.headers['content-type'] ?? 'application/octet-stream'),
        });
      });
    }
  };

  const closePreview = () => {
    setPreview(null);
    setOpeningId(null);
  };

  const openInPhotoEditor = (f: DriveFile) => {
    const q = new URLSearchParams();
    q.set('fileId', driveIdOf(f));
    if (f.customerId) q.set('phone', f.customerId);
    if (f.customerName) q.set('name', f.customerName);
    q.set('from', '/app/files');
    navigate(`/app/photos/portal?${q}`);
  };

  /** Photos → paper editor to fix them first; PDFs and anything else print directly. */
  const openDocumentPrint = (f: DriveFile) => {
    if (isImage(f)) {
      void (async () => {
        const q = new URLSearchParams();
        q.set('fileId', driveIdOf(f));
        if (f.customerId) q.set('phone', f.customerId);
        if (f.customerName) q.set('name', f.customerName);
        q.set('from', '/app/files');
        q.set('paper', 'a4');
        if (f.tag) q.set('docType', f.tag);
        // Card IDs: auto-pull the other side of the same physical card (same id-number). A side
        // matched by name only is not added here: Print Doc asks the operator when they press Print.
        if (f.tag && f.customerId && isCardTag(f.tag)) {
          try {
            const r = await api.get(
              `/customers/card-siblings/${encodeURIComponent(f.customerId)}/${encodeURIComponent(driveIdOf(f))}`,
              { skipErrorToast: true } as any,
            );
            const ids: string[] = Array.isArray(r.data?.orderedFileIds) ? r.data.orderedFileIds : [];
            const rest = r.data?.via === 'name' ? [] : ids.filter((id) => id && id !== driveIdOf(f));
            if (rest.length) q.set('fileIds', rest.join(','));
          } catch { /* fall back to the single card */ }
        }
        closePreview();
        navigate(`/app/photos/printdoc?${q}`);
      })();
      return;
    }
    void (async () => {
      try {
        const id = driveIdOf(f);
        const blob = await getCachedBlob(id, async () => {
          const res = await api.get(`/drive/download/${id}`, { responseType: 'blob' });
          return new Blob([res.data], {
            type: String(res.headers['content-type'] ?? 'application/pdf'),
          });
        });
        printBlob(blob);
      } catch (e: any) {
        toast.error(e?.message || 'Print failed');
      }
    })();
  };

  const previewIndex = preview
    ? visibleFiles.findIndex((f) => f.id === preview.file.id)
    : -1;

  const goPreviewDelta = async (delta: number) => {
    if (previewIndex < 0 || !visibleFiles.length) return;
    const next = visibleFiles[(previewIndex + delta + visibleFiles.length) % visibleFiles.length];
    if (next) void openFile(next);
  };

  const stripItems: MediaViewerStripItem[] = useMemo(
    () =>
      visibleFiles.map((f) => ({
        id: f.id,
        fileName: f.fileName,
        thumbUrl: isImage(f) || isPdf(f) ? authThumbUrl(driveIdOf(f)) : undefined,
        kind: isPdf(f) ? 'pdf' : isImage(f) ? 'image' : 'other',
      })),
    // authThumbUrl reads token from store; files identity is enough for strip
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleFiles],
  );

  const downloadFile = async (f: DriveFile) => {
    setCtx(null);
    try {
      const blob = await fetchBlob(f);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = f.fileName || 'file';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e: any) {
      toast.error(e.message || 'Download failed');
    }
  };

  const deleteFile = async (f: DriveFile) => {
    setCtx(null);
    if (!confirm(`Delete "${displayName(f.fileName)}"?`)) return;
    try {
      await api.delete(`/drive/files/${f.id}`);
      setFiles((prev) => prev.filter((x) => x.id !== f.id));
      if (selectedId === f.id) setSelectedId(null);
      if (preview?.file.id === f.id) {
        closePreview();
        // After delete, jump to neighbour if any remain
        const rest = visibleFiles.filter((x) => x.id !== f.id);
        if (rest.length) void openFile(rest[Math.max(0, previewIndex - 1)] || rest[0]);
      }
      toast.success('Deleted');
    } catch {
      toast.error('Delete failed');
    }
  };

  const goRoot = () => {
    setFolderPhone(null);
    setRecentMode(false);
    clearSelection();
    setSearch('');
    setFoldersOpen(false);
  };

  const openRecent = () => {
    setFolderPhone(null);
    setRecentMode(true);
    clearSelection();
    setSearch('');
    setFoldersOpen(false);
  };

  const openFolder = (phone: string) => {
    setFolderPhone(phone);
    setFolderPerson(null);
    setRecentMode(false);
    clearSelection();
    setSearch('');
    setFoldersOpen(false);
  };

  const openPersonFolder = (id: string) => {
    setFolderPerson(id);
    clearSelection();
    setSearch('');
  };

  /** Up one level: person folder → its phone's person folders → all customers. */
  const goUp = () => {
    if (folderPhone && hasPeople && folderPerson !== null) {
      setFolderPerson(null);
      clearSelection();
      setSearch('');
      return;
    }
    goRoot();
  };

  const peopleOfFile = (f: DriveFile) => peopleByPhone.get((f.customerId || '').trim()) || [];

  /** Move files (all of one phone) to a person of that phone, or to Unsorted. */
  const moveFilesToPerson = async (ids: string[], personId: string | null) => {
    await apiMoveFilesToPerson(ids, personId);
    const idSet = new Set(ids);
    setFiles((prev) => prev.map((f) => (idSet.has(f.id) ? { ...f, personId } : f)));
    clearSelection();
    const first = files.find((f) => idSet.has(f.id));
    const label = personId
      ? (first ? peopleOfFile(first) : []).find((p) => p.id === personId)?.name || 'person'
      : 'Unsorted';
    toast.success(`Moved ${ids.length} file${ids.length === 1 ? '' : 's'} to ${label}`);
  };

  const renamePerson = async (person: PersonFolder, name: string) => {
    await api.post(`/customers/persons/${person.id}/rename`, { name }, { skipErrorToast: true } as any);
    setPeopleByPhone((prev) => {
      const next = new Map(prev);
      for (const [phone, list] of next) {
        if (list.some((p) => p.id === person.id)) next.set(phone, list.map((p) => (p.id === person.id ? { ...p, name } : p)));
      }
      return next;
    });
    toast.success(`Renamed to ${name}`);
  };

  const mergePerson = async (person: PersonFolder, intoId: string) => {
    await api.post(`/customers/persons/${person.id}/merge`, { intoId }, { skipErrorToast: true } as any);
    setFiles((prev) => prev.map((f) => (f.personId === person.id ? { ...f, personId: intoId } : f)));
    setPeopleByPhone((prev) => {
      const next = new Map(prev);
      for (const [phone, list] of next) {
        if (list.some((p) => p.id === person.id)) next.set(phone, list.filter((p) => p.id !== person.id));
      }
      return next;
    });
    setFolderPerson(intoId);
    toast.success('Merged');
  };

  // Phone folders drawer: Esc closes; focus search when opened.
  useEffect(() => {
    if (!foldersOpen) return;
    const t = window.setTimeout(() => folderDrawerSearchRef.current?.focus(), 50);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFoldersOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [foldersOpen]);

  const navFolders = useMemo(() => {
    const q = folderNavSearch.trim().toLowerCase();
    const base = filteredFolders;
    if (!q) return base;
    return base.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        f.phone.toLowerCase().includes(q) ||
        formatPhoneDisplay(f.phone).toLowerCase().includes(q),
    );
  }, [filteredFolders, folderNavSearch]);

  /** Desktop folder pane. */
  const renderDesktopFolderNav = () => (
    <>
      <button type="button" onClick={goRoot} className="fm-navitem" aria-current={atRoot ? 'true' : undefined}>
        <FolderOpen size={18} weight={atRoot ? 'fill' : 'regular'} style={{ color: 'hsl(var(--marigold-deep))' }} aria-hidden />
        <span className="truncate">All customers</span>
        <span className="n">{totalFolders}</span>
      </button>
      <button type="button" onClick={openRecent} className="fm-navitem" aria-current={atRecent ? 'true' : undefined}>
        <Clock size={18} weight={atRecent ? 'fill' : 'regular'} style={{ color: 'hsl(var(--marigold-deep))' }} aria-hidden />
        <span className="truncate">Recent</span>
        <span className="n">{Math.min(files.length, RECENT_CAP)}</span>
      </button>
      <p className="fm-navlabel">
        Customers{totalFolders > FOLDER_CAP ? ` · first ${FOLDER_CAP}` : ''}
      </p>
      {filteredFolders.map((fol) => {
        const active = folderPhone === fol.phone;
        const unassigned = fol.phone === '__unassigned__';
        return (
          <button
            key={fol.phone}
            type="button"
            onClick={() => openFolder(fol.phone)}
            className="fm-navitem"
            aria-current={active ? 'true' : undefined}
            title={unassigned ? 'Files without a customer phone' : formatPhoneDisplay(fol.phone)}
          >
            <Folder
              size={18}
              weight={active ? 'fill' : 'regular'}
              style={{ color: unassigned ? 'hsl(var(--pt-muted))' : 'hsl(var(--marigold-deep))' }}
              aria-hidden
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{fol.name}</span>
              {!unassigned && fol.name !== fol.phone && (
                <span className="block truncate text-[11.5px] tabular-nums font-normal" style={{ color: 'hsl(var(--pt-muted))' }}>
                  {formatPhoneDisplay(fol.phone)}
                </span>
              )}
            </span>
            <span className="n">{fol.count}</span>
          </button>
        );
      })}
    </>
  );

  /** Phone drawer — clean file-manager rows (not Hub sidebar-item). */
  const renderPhoneFolderDrawer = () => (
    <>
      {/* Search + close — no Folders banner; more list height */}
      <div
        className="sticky top-0 z-10 flex items-center gap-2 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3"
        style={{ background: 'hsl(var(--pt-card))', borderBottom: '1px solid hsl(var(--pt-border-soft))' }}
      >
        <div className="relative flex-1 min-w-0">
          <MagnifyingGlass size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: 'hsl(var(--pt-muted))' }} />
          <input
            ref={folderDrawerSearchRef}
            className="input-field text-[15px] w-full pl-10 pr-3 py-3 rounded-2xl"
            placeholder="Search customers…"
            value={folderNavSearch}
            onChange={(e) => setFolderNavSearch(e.target.value)}
            autoComplete="off"
          />
        </div>
        <button
          type="button"
          className="w-11 h-11 rounded-full flex items-center justify-center shrink-0"
          style={{ background: 'hsl(var(--pt-secondary))', color: 'hsl(var(--ink-soft))' }}
          onClick={() => setFoldersOpen(false)}
          aria-label="Close folders"
        >
          <X size={18} weight="bold" />
        </button>
      </div>

      <button
        type="button"
        onClick={goRoot}
        className="w-full flex items-center gap-3.5 px-4 py-4 text-left active:opacity-80"
        style={{
          background: atRoot ? 'hsl(var(--marigold) / 0.12)' : 'transparent',
          borderBottom: '1px solid hsl(var(--pt-border-soft))',
        }}
      >
        <span
          className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0"
          style={{ background: atRoot ? 'hsl(var(--marigold) / 0.22)' : 'hsl(var(--pt-secondary))' }}
        >
          <FolderOpen size={22} weight="fill" style={{ color: 'hsl(var(--marigold-deep))' }} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold truncate" style={{ color: 'hsl(var(--ink))' }}>All customers</span>
          <span className="block text-[13px] truncate mt-0.5" style={{ color: 'hsl(var(--pt-muted))' }}>
            {totalFolders} folder{totalFolders === 1 ? '' : 's'}
          </span>
        </span>
        {atRoot && (
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full" style={{ background: 'hsl(var(--marigold) / 0.2)', color: 'hsl(var(--marigold-deep))' }}>
            Open
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={openRecent}
        className="w-full flex items-center gap-3.5 px-4 py-4 text-left active:opacity-80"
        style={{
          background: atRecent ? 'hsl(var(--marigold) / 0.12)' : 'transparent',
          borderBottom: '1px solid hsl(var(--pt-border-soft))',
        }}
      >
        <span
          className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0"
          style={{ background: atRecent ? 'hsl(var(--marigold) / 0.22)' : 'hsl(var(--pt-secondary))' }}
        >
          <Clock size={22} weight="fill" style={{ color: 'hsl(var(--marigold-deep))' }} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold truncate" style={{ color: 'hsl(var(--ink))' }}>Recent</span>
          <span className="block text-[13px] truncate mt-0.5" style={{ color: 'hsl(var(--pt-muted))' }}>
            Opened + newest files
          </span>
        </span>
        {atRecent && (
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full" style={{ background: 'hsl(var(--marigold) / 0.2)', color: 'hsl(var(--marigold-deep))' }}>
            Open
          </span>
        )}
      </button>

      <ul className="pb-8">
        {navFolders.map((fol) => {
          const active = folderPhone === fol.phone;
          const unassigned = fol.phone === '__unassigned__';
          return (
            <li key={fol.phone}>
              <button
                type="button"
                onClick={() => openFolder(fol.phone)}
                className="w-full flex items-center gap-3.5 px-4 py-4 text-left active:opacity-80"
                style={{
                  background: active ? 'hsl(var(--marigold) / 0.12)' : 'transparent',
                  borderBottom: '1px solid hsl(var(--pt-border-soft))',
                }}
                title={unassigned ? 'Files without a customer phone' : fol.phone}
              >
                <span
                  className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0"
                  style={{
                    background: unassigned
                      ? 'hsl(var(--pt-secondary))'
                      : active
                        ? 'hsl(var(--marigold) / 0.22)'
                        : 'hsl(var(--marigold) / 0.12)',
                  }}
                >
                  <Folder
                    size={22}
                    weight="fill"
                    style={{ color: unassigned ? 'hsl(var(--pt-muted))' : 'hsl(var(--marigold-deep))' }}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-semibold truncate" style={{ color: 'hsl(var(--ink))' }}>
                    {fol.name}
                  </span>
                  {!unassigned && (
                    <span className="block text-[13px] truncate tabular-nums mt-0.5" style={{ color: 'hsl(var(--pt-muted))' }}>
                      {formatPhoneDisplay(fol.phone)}
                    </span>
                  )}
                  {unassigned && (
                    <span className="block text-[13px] truncate mt-0.5" style={{ color: 'hsl(var(--pt-muted))' }}>
                      No customer phone
                    </span>
                  )}
                </span>
                <span
                  className="min-w-[1.75rem] h-7 px-2 rounded-full text-xs font-semibold tabular-nums flex items-center justify-center shrink-0"
                  style={{
                    background: active ? 'hsl(var(--marigold) / 0.22)' : 'hsl(var(--pt-secondary))',
                    color: active ? 'hsl(var(--marigold-deep))' : 'hsl(var(--pt-muted))',
                  }}
                >
                  {fol.count}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {navFolders.length === 0 && (
        <p className="px-6 py-14 text-[15px] text-center" style={{ color: 'hsl(var(--pt-muted))' }}>
          No customers match “{folderNavSearch.trim()}”.
        </p>
      )}
    </>
  );

  const deleteSelected = async () => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    if (!confirm(`Delete ${ids.length} selected file(s)?`)) return;
    let ok = 0;
    for (const id of ids) {
      try {
        await api.delete(`/drive/files/${id}`);
        ok += 1;
      } catch { /* continue */ }
    }
    setFiles((prev) => prev.filter((x) => !selectedIds.has(x.id)));
    clearSelection();
    if (preview && selectedIds.has(preview.file.id)) closePreview();
    toast.success(`Deleted ${ok} file(s)`);
  };

  // Folder view: Shift+Arrow extends selection; Delete removes; arrows move focus.
  // Not at the person folders level: its files are not on screen.
  useEffect(() => {
    if (preview || atRoot || atPeople) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const ids = visibleFiles.map((f) => f.id);
      if (!ids.length) return;
      const cur = selectedId && ids.includes(selectedId) ? ids.indexOf(selectedId) : 0;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.size) {
          e.preventDefault();
          void deleteSelected();
        }
        return;
      }

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const cols = view === 'grid' ? Math.max(2, Math.min(6, Math.floor((mainRef.current?.clientWidth || 800) / 140))) : 1;
        let next = cur;
        if (e.key === 'ArrowLeft') next = Math.max(0, cur - 1);
        if (e.key === 'ArrowRight') next = Math.min(ids.length - 1, cur + 1);
        if (e.key === 'ArrowUp') next = Math.max(0, cur - cols);
        if (e.key === 'ArrowDown') next = Math.min(ids.length - 1, cur + cols);
        const nextId = ids[next];
        if (e.shiftKey) {
          // Hold Shift + move = grow/shrink selection from anchor (Explorer-style)
          if (!anchorId) setAnchorId(selectedId || ids[0]);
          const from = ids.indexOf(anchorId || ids[0]);
          const [a, b] = from < next ? [from, next] : [next, from];
          setSelectedIds(new Set(ids.slice(a, b + 1)));
          setSelectedId(nextId);
        } else {
          selectOnly(nextId);
        }
        return;
      }

      if (e.key === 'Enter' && selectedId) {
        const f = visibleFiles.find((x) => x.id === selectedId);
        if (f) void openFile(f);
      }

      if (e.key === 'a' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        setSelectedIds(new Set(ids));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const uploadLocal = async (list: FileList | null) => {
    if (!list?.length) return;
    if (!folderPhone || folderPhone === '__unassigned__') {
      toast.error('Open a customer folder first, then upload into it');
      return;
    }
    setUploading(true);
    try {
      for (const file of Array.from(list)) {
        const fd = new FormData();
        fd.append('file', file, file.name);
        fd.append('phone', folderPhone);
        fd.append('personName', activePerson?.name || activeFolder?.name || '');
        if (activePerson) fd.append('personId', activePerson.id);
        fd.append('source', 'manual-upload');
        await api.post('/customers/upload', fd);
      }
      toast.success(`Uploaded ${list.length} file(s) to ${activePerson?.name || activeFolder?.name || folderPhone}`);
      await load();
    } catch (e: any) {
      toast.error(e.response?.data?.error || e.message || 'Upload failed');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const onContextMenu = (e: React.MouseEvent, f: DriveFile) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(f.id);
    const pad = 8;
    const menuW = 220;
    const menuH = 300;
    const x = Math.min(e.clientX, window.innerWidth - menuW - pad);
    const y = Math.min(e.clientY, window.innerHeight - menuH - pad);
    setCtx({ x, y, file: f });
  };

  /** The "⋯" button on a tile or row opens the same actions as a right-click (phones have no right-click). */
  const openMenuAt = (e: React.MouseEvent<HTMLElement>, f: DriveFile) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(f.id);
    const r = e.currentTarget.getBoundingClientRect();
    const pad = 8;
    const menuW = 220;
    const menuH = 300;
    const x = Math.max(pad, Math.min(r.right - menuW, window.innerWidth - menuW - pad));
    const below = r.bottom + 4;
    const y = below + menuH > window.innerHeight - pad ? Math.max(pad, r.top - menuH - 4) : below;
    setCtx({ x, y, file: f });
  };

  // Escape closes the actions menu.
  useEffect(() => {
    if (!ctx) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCtx(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ctx]);

  const headTitle = personLabel || (activeFolder ? activeFolder.name : atRecent ? 'Recent' : 'Files');
  const headSub = atPeople
    ? `${personRows.length} folder${personRows.length === 1 ? '' : 's'} · one per person on this phone`
    : showingFiles
      ? `${personLabel && activeFolder ? `${activeFolder.name} · ` : ''}${visibleFiles.length} file${visibleFiles.length === 1 ? '' : 's'}`
      : `${totalFolders} customer${totalFolders === 1 ? '' : 's'} · ${files.length} file${files.length === 1 ? '' : 's'}`;
  const selecting = selectedIds.size > 0;
  const backLabel = personLabel ? `← Back to ${activeFolder?.name || 'customer'}` : '← Back to all customers';

  return (
    /* Fills the Layout's full-bleed main (same as WhatsApp). */
    <div className="fm-page flex flex-col flex-1 h-full min-h-0 overflow-hidden" style={{ background: 'hsl(var(--paper))' }}>
      <header className="fm-head" style={reveal(0)}>
        <div className="flex items-center gap-2 min-w-0">
          {isNarrow ? (
            <button
              type="button"
              className="hub-btn icon"
              onClick={() => {
                setFolderNavSearch('');
                setFoldersOpen(true);
              }}
              title="Folders"
              aria-label="Open folders"
              aria-expanded={foldersOpen}
            >
              <List size={20} weight="bold" aria-hidden />
            </button>
          ) : null}
          {!atRoot && (
            <button
              type="button"
              className="hub-btn icon"
              onClick={goUp}
              title={personLabel ? `Back to ${activeFolder?.name || 'customer'}` : 'Back to customers'}
              aria-label={isNarrow ? 'Back' : 'Up'}
            >
              <CaretLeft size={18} weight="bold" aria-hidden />
            </button>
          )}
          <div className="min-w-0 flex-1">
            {!isNarrow && !atRoot ? (
              <nav className="fm-crumbs" aria-label="Folder path">
                <button type="button" onClick={goRoot}>Files</button>
                {atRecent && (<><CaretRight size={11} aria-hidden /><span aria-current="page" className="truncate">Recent</span></>)}
                {activeFolder && (
                  <>
                    <CaretRight size={11} aria-hidden />
                    {personLabel
                      ? <button type="button" onClick={goUp}>{activeFolder.name}</button>
                      : <span aria-current="page" className="truncate">{activeFolder.name}</span>}
                  </>
                )}
                {personLabel && (<><CaretRight size={11} aria-hidden /><span aria-current="page" className="truncate">{personLabel}</span></>)}
              </nav>
            ) : (
              <h1 className="fm-title truncate">{headTitle}</h1>
            )}
            <p className="text-[12.5px] truncate mt-0.5" style={{ color: 'hsl(var(--pt-muted))' }}>
              {headSub}
              {activeFolder && activeFolder.phone !== '__unassigned__' && activeFolder.name !== activeFolder.phone && !isNarrow
                ? ` · ${formatPhoneDisplay(activeFolder.phone)}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            className="hub-btn icon"
            onClick={load}
            disabled={loading}
            title="Refresh"
            aria-label="Refresh"
          >
            <ArrowsClockwise size={18} className={loading ? 'animate-spin' : ''} aria-hidden />
          </button>
          <button
            type="button"
            className={`hub-btn ${isNarrow ? 'icon' : ''} ${canUpload ? 'primary' : ''}`}
            disabled={uploading || !canUpload}
            title={canUpload ? 'Upload files into this folder' : 'Open a customer folder to upload into it'}
            aria-label="Upload"
            onClick={() => fileRef.current?.click()}
          >
            {uploading ? <SpinnerGap size={18} className="animate-spin" aria-hidden /> : <UploadSimple size={18} aria-hidden />}
            {!isNarrow && <span>Upload</span>}
          </button>
          <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => uploadLocal(e.target.files)} />
        </div>

        <div className="flex items-center gap-2">
          <label className="fm-search">
            <span className="sr-only">Search</span>
            <MagnifyingGlass size={16} aria-hidden />
            <input
              placeholder={atRoot ? 'Search name or phone…' : atRecent ? 'Search recent files…' : atPeople ? 'Search people…' : 'Search files…'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoComplete="off"
              type="search"
            />
            {atRoot && autocompleteFolders.length > 0 && search.trim().length > 0 && (
              <ul className="fm-suggest">
                {autocompleteFolders.map((fol) => (
                  <li key={fol.phone}>
                    <button
                      type="button"
                      onClick={() => {
                        openFolder(fol.phone);
                        setSearch('');
                      }}
                    >
                      <Folder
                        size={18}
                        weight="fill"
                        className="shrink-0"
                        style={{ color: fol.phone === '__unassigned__' ? 'hsl(var(--pt-muted))' : 'hsl(var(--marigold))' }}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{fol.name}</span>
                        {fol.phone !== '__unassigned__' && fol.name !== fol.phone && (
                          <span className="block truncate text-[12px] tabular-nums" style={{ color: 'hsl(var(--pt-muted))' }}>{formatPhoneDisplay(fol.phone)}</span>
                        )}
                      </span>
                      <span className="text-[12px] tabular-nums" style={{ color: 'hsl(var(--pt-muted))' }}>{fol.count}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </label>
          {showingFiles && (
            <div className="hub-seg" role="group" aria-label="View">
              <button type="button" aria-pressed={view === 'grid'} aria-label="Grid view" title="Grid view" onClick={() => setView('grid')}>
                <SquaresFour size={17} aria-hidden />
              </button>
              <button type="button" aria-pressed={view === 'list'} aria-label="List view" title="List view" onClick={() => setView('list')}>
                <ListBullets size={17} aria-hidden />
              </button>
            </div>
          )}
        </div>

        {showingFiles && (
          <div className="flex items-center gap-2 min-w-0">
            <div className="fm-chips" role="tablist" aria-label="File type filter">
              {TYPE_FILTERS.map((chip) => {
                const active = typeFilter === chip.id;
                const count =
                  chip.id === 'all'
                    ? typeFilterCounts.all
                    : chip.id === 'photos'
                      ? typeFilterCounts.photos
                      : typeFilterCounts.pdfs;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setTypeFilter(chip.id);
                      clearSelection();
                    }}
                    className="hub-chip"
                  >
                    {chip.label}
                    <span className="n">{count}</span>
                  </button>
                );
              })}
            </div>
            <div className="hub-seg" role="group" aria-label="Sort files">
              {SORT_MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  aria-pressed={sortMode === mode.id}
                  onClick={() => {
                    setSortMode(mode.id);
                    clearSelection();
                  }}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </header>

      <div className="flex-1 min-h-0 flex relative" style={reveal(1)}>
        {!isNarrow && (
          <aside className="fm-nav" aria-label="Folders">
            {renderDesktopFolderNav()}
          </aside>
        )}

        {/* Phone folders drawer */}
        {isNarrow && foldersOpen && (
          <>
            <button
              type="button"
              className="absolute inset-0 z-40 border-0 p-0 cursor-default"
              style={{ background: 'hsl(220 30% 8% / 0.4)' }}
              aria-label="Close folders"
              onClick={() => setFoldersOpen(false)}
            />
            <aside
              className="absolute inset-y-0 left-0 z-50 w-[min(22rem,92vw)] flex flex-col overflow-hidden"
              style={{
                background: 'hsl(var(--pt-card))',
                boxShadow: '12px 0 40px -16px hsl(220 30% 8% / 0.45)',
                borderRight: '1px solid hsl(var(--pt-border))',
              }}
              role="dialog"
              aria-modal="true"
              aria-label="Folders"
            >
              <div className="flex-1 min-h-0 overflow-y-auto" style={{ WebkitOverflowScrolling: 'touch' } as any}>
                {renderPhoneFolderDrawer()}
              </div>
            </aside>
          </>
        )}

        <main
          ref={mainRef as any}
          className="flex-1 min-w-0 overflow-y-auto p-3 sm:p-4"
          onClick={() => clearSelection()}
          aria-label={headTitle}
        >
          {loading && (
            <div className="fm-grid" aria-busy="true" aria-label="Loading files">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="rounded-2xl animate-pulse" style={{ height: '9rem', background: 'hsl(var(--pt-secondary) / 0.8)' }} />
              ))}
            </div>
          )}

          {/* ROOT: customer folders (capped — search for the rest) */}
          {!loading && atRoot && (
            <>
              {totalFolders > FOLDER_CAP && !search.trim() && (
                <p className="mb-3 px-1 text-[13px]" style={{ color: 'hsl(var(--pt-muted))' }}>
                  Showing {FOLDER_CAP} of {totalFolders} customers. Type a name or phone to find the others.
                </p>
              )}
              <div className="fm-grid">
                {filteredFolders.map((fol) => {
                  const unassigned = fol.phone === '__unassigned__';
                  return (
                    <button
                      key={fol.phone}
                      type="button"
                      onClick={(e) => { e.stopPropagation(); openFolder(fol.phone); setSearch(''); }}
                      className={`fm-folder ${unassigned ? 'dashed' : ''}`}
                      title={unassigned ? 'Files without a customer phone' : undefined}
                    >
                      <Folder
                        size={56}
                        weight="fill"
                        style={{
                          color: unassigned ? 'hsl(var(--pt-muted))' : 'hsl(var(--marigold))',
                          filter: unassigned ? undefined : 'drop-shadow(0 3px 6px hsl(var(--marigold) / 0.28))',
                        }}
                        aria-hidden
                      />
                      <span className="font-semibold truncate w-full leading-snug text-[14px]" style={{ color: 'hsl(var(--ink))' }}>
                        {fol.name}
                      </span>
                      <span className="tabular-nums text-[12px]" style={{ color: 'hsl(var(--pt-muted))' }}>
                        {unassigned ? 'No customer phone · ' : fol.name !== fol.phone ? `${formatPhoneDisplay(fol.phone)} · ` : ''}
                        {fol.count} item{fol.count === 1 ? '' : 's'}
                      </span>
                    </button>
                  );
                })}
                {filteredFolders.length === 0 && (
                  <div className="col-span-full flex flex-col items-center justify-center text-center py-16 px-4">
                    <FolderOpen size={40} className="mb-3" style={{ color: 'hsl(var(--pt-muted))', opacity: 0.45 }} aria-hidden />
                    <p className="text-[15px] font-semibold" style={{ color: 'hsl(var(--ink))' }}>
                      {search ? 'No customer matches' : 'No files yet'}
                    </p>
                    <p className="text-sm mt-1 max-w-sm" style={{ color: 'hsl(var(--pt-muted))' }}>
                      {search ? 'Try the last digits of the phone, or part of the name.' : 'Documents customers send on WhatsApp appear here, in a folder per phone.'}
                    </p>
                  </div>
                )}
              </div>
            </>
          )}

          {/* A phone with people: one folder per person (+ Unsorted) */}
          {!loading && atPeople && (
            <div className="fm-grid">
              {visiblePersonRows.map((p) => {
                const unsorted = p.id === UNSORTED;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={(e) => { e.stopPropagation(); openPersonFolder(p.id); }}
                    className={`fm-folder ${unsorted ? 'dashed' : ''}`}
                    title={unsorted ? 'Files the app could not place with a person' : p.name}
                  >
                    {unsorted
                      ? <FolderSimpleDashed size={56} style={{ color: 'hsl(var(--pt-muted))' }} aria-hidden />
                      : <Folder size={56} weight="fill" style={{ color: 'hsl(var(--marigold))', filter: 'drop-shadow(0 3px 6px hsl(var(--marigold) / 0.28))' }} aria-hidden />}
                    <span className="font-semibold truncate w-full leading-snug text-[14px]" style={{ color: 'hsl(var(--ink))' }}>
                      {p.name}
                    </span>
                    <span className="tabular-nums text-[12px]" style={{ color: 'hsl(var(--pt-muted))' }}>
                      {p.count} item{p.count === 1 ? '' : 's'}
                    </span>
                  </button>
                );
              })}
              {visiblePersonRows.length === 0 && (
                <div className="col-span-full text-center py-16 px-4 text-sm" style={{ color: 'hsl(var(--pt-muted))' }}>
                  No person matches “{search.trim()}”.
                </div>
              )}
            </div>
          )}

          {/* Inside a person folder: what it is, and its actions */}
          {!loading && showingFiles && personLabel && (
            <div className="flex flex-wrap items-center gap-2 mb-3">
              {activePerson ? (
                <>
                  <button type="button" className="hub-btn" onClick={(e) => { e.stopPropagation(); setRenaming(activePerson); }}>
                    <PencilSimple size={15} aria-hidden /> Rename
                  </button>
                  {phonePeople.length > 1 && (
                    <button type="button" className="hub-btn" onClick={(e) => { e.stopPropagation(); setMerging(activePerson); }}>
                      <ArrowsMerge size={15} aria-hidden /> Merge into…
                    </button>
                  )}
                </>
              ) : (
                <p className="text-[13px] rounded-xl px-3 py-2" style={{ color: 'hsl(var(--ink-soft))', background: 'hsl(var(--marigold) / 0.1)' }}>
                  Files the app could not place with one person, such as photos sent with several people's documents. Tick them, then Move to.
                </p>
              )}
            </div>
          )}

          {/* Folder or Recent: files */}
          {!loading && showingFiles && view === 'grid' && (
            <div className="fm-grid" data-selecting={selecting ? 'true' : undefined}>
              {visibleFiles.map((f) => {
                const isSel = selectedIds.has(f.id);
                const name = displayName(f.fileName);
                return (
                  <div key={f.id} className="fm-file" data-selected={isSel ? 'true' : undefined} data-opening={openingId === f.id ? 'true' : undefined}>
                    <button
                      type="button"
                      onClick={(e) => onFileActivate(e, f)}
                      onContextMenu={(e) => onContextMenu(e, f)}
                      onPointerDown={() => onFilePointerDown(f)}
                      onPointerUp={onFilePointerUpOrCancel}
                      onPointerLeave={onFilePointerUpOrCancel}
                      onPointerCancel={onFilePointerUpOrCancel}
                      className="fm-file-open"
                      title={isNarrow ? 'Tap to open · Long-press to select' : 'Click to open · Ctrl+click to select'}
                    >
                      <div className="fm-thumb">
                        <Thumb f={f} />
                        {openingId === f.id && (
                          <div className="absolute inset-0 flex items-center justify-center" style={{ background: 'hsl(var(--ink) / 0.35)' }}>
                            <SpinnerGap size={22} className="animate-spin text-white" aria-hidden />
                          </div>
                        )}
                      </div>
                      <span className="font-semibold truncate text-[13px] px-0.5" style={{ color: 'hsl(var(--ink))' }}>
                        {name}
                      </span>
                      <span className="truncate text-[11.5px] mt-0.5 px-0.5" style={{ color: 'hsl(var(--pt-muted))' }}>
                        {atRecent ? customerLabelOf(f) : sourceLabel(f.source)}
                        {f.timestamp ? ` · ${shortDate(f.timestamp)}` : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="fm-tilebtn check"
                      aria-pressed={isSel}
                      aria-label={isSel ? `Deselect ${name}` : `Select ${name}`}
                      title={isSel ? 'Deselect' : 'Select'}
                      onClick={(e) => { e.stopPropagation(); toggleSelect(f.id); }}
                    >
                      <Check size={15} weight="bold" aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="fm-tilebtn more"
                      aria-label={`Actions for ${name}`}
                      aria-haspopup="true"
                      title="Actions"
                      onClick={(e) => openMenuAt(e, f)}
                    >
                      <DotsThree size={18} weight="bold" aria-hidden />
                    </button>
                  </div>
                );
              })}
              {visibleFiles.length === 0 && (
                <div className="col-span-full flex flex-col items-center justify-center text-center py-16 px-4">
                  {atRecent
                    ? <Clock size={40} className="mb-3" style={{ color: 'hsl(var(--pt-muted))', opacity: 0.45 }} aria-hidden />
                    : <Folder size={40} className="mb-3" style={{ color: 'hsl(var(--pt-muted))', opacity: 0.45 }} aria-hidden />}
                  <p className="text-sm mb-3 max-w-sm" style={{ color: 'hsl(var(--pt-muted))' }}>
                    {search || typeFilter !== 'all'
                      ? (typeFilter === 'photos'
                        ? 'No photos match.'
                        : typeFilter === 'pdfs'
                          ? 'No PDFs match.'
                          : (atRecent ? 'No recent files match your search.' : 'No files match your search in this folder.'))
                      : (atRecent ? 'No files yet. Receive documents on WhatsApp or open a customer folder.' : 'This folder is empty.')}
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {typeFilter !== 'all' && !search && (
                      <button type="button" className="hub-btn" onClick={() => setTypeFilter('all')}>
                        Show all types
                      </button>
                    )}
                    <button type="button" className="hub-btn" onClick={goUp}>
                      {backLabel}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {!loading && showingFiles && view === 'list' && (
            <div className="fm-list">
              <div className="fm-cols fm-listhead" aria-hidden>
                <span>Name</span>
                <span className="hidden sm:block">{atRecent ? 'Customer' : 'Source'}</span>
                <span>Date</span>
                <span className="hidden sm:block">Type</span>
                <span />
              </div>
              {visibleFiles.map((f) => {
                const isSel = selectedIds.has(f.id);
                const name = displayName(f.fileName);
                return (
                  <div key={f.id} className="fm-rowwrap fm-cols" data-selected={isSel ? 'true' : undefined}>
                    <button
                      type="button"
                      onClick={(e) => onFileActivate(e, f)}
                      onContextMenu={(e) => onContextMenu(e, f)}
                      onPointerDown={() => onFilePointerDown(f)}
                      onPointerUp={onFilePointerUpOrCancel}
                      onPointerLeave={onFilePointerUpOrCancel}
                      onPointerCancel={onFilePointerUpOrCancel}
                      className="fm-rowcell flex items-center gap-2.5 py-2 pl-3 text-left rounded-lg min-h-[3rem] focus-visible:outline-2"
                      style={{ color: 'hsl(var(--ink))' }}
                    >
                      {openingId === f.id ? <SpinnerGap size={18} className="animate-spin shrink-0" style={{ color: 'hsl(var(--marigold-deep))' }} aria-hidden /> : (
                        <span className="w-9 h-9 rounded-lg overflow-hidden shrink-0 flex items-center justify-center relative" style={{ background: 'hsl(var(--pt-secondary))' }}>
                          <Thumb f={f} />
                          {isSel && (
                            <span className="absolute inset-0 flex items-center justify-center text-white" style={{ background: 'hsl(var(--marigold) / 0.85)' }}>
                              <Check size={16} weight="bold" aria-hidden />
                            </span>
                          )}
                        </span>
                      )}
                      <span className="truncate font-semibold">{name}</span>
                    </button>
                    <span className="fm-rowcell truncate hidden sm:block" style={{ color: 'hsl(var(--pt-muted))' }}>
                      {atRecent ? customerLabelOf(f) : sourceLabel(f.source)}
                    </span>
                    <span className="fm-rowcell" style={{ color: 'hsl(var(--pt-muted))' }}>{shortDate(f.timestamp) || '—'}</span>
                    <span className="fm-rowcell hidden sm:block" style={{ color: 'hsl(var(--pt-muted))' }}>{isPdf(f) ? 'PDF' : isImage(f) ? 'Photo' : 'File'}</span>
                    <button
                      type="button"
                      className="fm-rowmore"
                      aria-label={`Actions for ${name}`}
                      aria-haspopup="true"
                      title="Actions"
                      onClick={(e) => openMenuAt(e, f)}
                    >
                      <DotsThree size={18} weight="bold" aria-hidden />
                    </button>
                  </div>
                );
              })}
              {visibleFiles.length === 0 && (
                <div className="flex flex-col items-center justify-center text-center py-12 px-4">
                  {atRecent
                    ? <Clock size={36} className="mb-2" style={{ color: 'hsl(var(--pt-muted))', opacity: 0.45 }} aria-hidden />
                    : <Folder size={36} className="mb-2" style={{ color: 'hsl(var(--pt-muted))', opacity: 0.45 }} aria-hidden />}
                  <p className="text-sm mb-3" style={{ color: 'hsl(var(--pt-muted))' }}>
                    {atRecent ? 'No recent files yet.' : 'No files in this folder.'}
                  </p>
                  <button type="button" className="hub-btn" onClick={goUp}>
                    {backLabel}
                  </button>
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Selected files: actions */}
      {!preview && selecting && (
        <div className="fm-selbar" role="toolbar" aria-label="Selected files">
          <span className="text-[13.5px] font-semibold pr-1">{selectedIds.size} selected</span>
          <button type="button" onClick={() => {
            const first = visibleFiles.find((f) => selectedIds.has(f.id));
            if (first) void openFile(first);
          }}>
            Open
          </button>
          <button type="button" aria-label="Download selected" onClick={async () => {
            for (const id of selectedIds) {
              const f = files.find((x) => x.id === id);
              if (f) await downloadFile(f);
            }
          }}>
            <DownloadSimple size={15} aria-hidden /> <span className="hidden sm:inline">Download</span>
          </button>
          {hasPeople && (
            <button type="button" className="main" onClick={() => setMoveIds([...selectedIds])}>
              <ArrowBendUpRight size={15} aria-hidden /> Move to…
            </button>
          )}
          <button type="button" className="danger" aria-label="Delete selected" onClick={() => void deleteSelected()}>
            <Trash size={15} aria-hidden /> <span className="hidden sm:inline">Delete</span>
          </button>
          <button type="button" className="ml-auto" onClick={clearSelection}>
            Clear
          </button>
        </div>
      )}

      {/* Desktop status line only — the phone header already shows counts */}
      {!preview && !selecting && !isNarrow && showingFiles && (
        <div className="fm-status">
          <span className="truncate">
            {atRecent
              ? (sortMode === 'name' ? 'Recent files, A to Z.' : 'Files you opened last come first, then the newest.')
              : 'Tick files (or Ctrl+click) to download, move or delete several. Right-click or ⋯ for more.'}
          </span>
        </div>
      )}

      {ctx && (
        <div
          className="fm-menu"
          role="group"
          aria-label={`Actions for ${displayName(ctx.file.fileName)}`}
          style={{ left: ctx.x, top: ctx.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" onClick={() => openFile(ctx.file)}>
            <MagnifyingGlass size={16} aria-hidden /> Open
          </button>
          {atRecent && (
            <button
              type="button"
             
              onClick={() => {
                const phone = (ctx.file.customerId || '').trim() || '__unassigned__';
                setCtx(null);
                openFolder(phone);
              }}
            >
              <Folder size={16} aria-hidden /> Show in folder
            </button>
          )}
          <button type="button" onClick={() => downloadFile(ctx.file)}>
            <DownloadSimple size={16} aria-hidden /> Download
          </button>
          <button
            type="button"
            onClick={() => {
              const link = fileLink(ctx.file);
              setCtx(null);
              navigator.clipboard.writeText(link).then(
                () => toast.success('Link copied'),
                () => toast.error('Could not copy the link'),
              );
            }}
          >
            <LinkSimple size={16} aria-hidden /> Copy link
          </button>
          {isImage(ctx.file) && (
            <button
              type="button"
             
              onClick={() => {
                setCtx(null);
                const q = new URLSearchParams();
                q.set('fileId', driveIdOf(ctx.file));
                if (ctx.file.customerId) q.set('phone', ctx.file.customerId);
                if (ctx.file.customerName) q.set('name', ctx.file.customerName);
                q.set('from', '/app/files');
                navigate(`/app/photos/portal?${q}`);
              }}
            >
              <Camera size={16} aria-hidden /> Open in Photo Editor
            </button>
          )}
          {(isImage(ctx.file) || isPdf(ctx.file)) && (
            <button
              type="button"
             
              onClick={() => {
                setCtx(null);
                const q = new URLSearchParams();
                q.set('fileId', driveIdOf(ctx.file));
                if (ctx.file.fileName) q.set('fileName', ctx.file.fileName);
                if (ctx.file.customerId) q.set('phone', ctx.file.customerId);
                if (ctx.file.customerName) q.set('name', ctx.file.customerName);
                q.set('from', '/app/files');
                q.set('paper', 'a4');
                navigate(`/app/photos/printdoc?${q}`);
              }}
            >
              <Printer size={16} aria-hidden /> Open in Print Doc
            </button>
          )}
          {peopleOfFile(ctx.file).length > 0 && (
            <button
              type="button"
             
              onClick={() => {
                const phone = (ctx.file.customerId || '').trim();
                const many = selectedIds.has(ctx.file.id) && selectedIds.size > 1
                  ? files.filter((f) => selectedIds.has(f.id) && (f.customerId || '').trim() === phone).map((f) => f.id)
                  : [];
                const ids = many.length > 1 ? many : [ctx.file.id];
                setCtx(null);
                setMoveIds(ids);
              }}
            >
              <ArrowBendUpRight size={16} aria-hidden /> Move to…
            </button>
          )}
          <button
            type="button"
           
            onClick={() => { const id = ctx.file.id; setCtx(null); toggleSelect(id); }}
          >
            <CheckSquare size={16} aria-hidden /> {selectedIds.has(ctx.file.id) ? 'Deselect' : 'Select'}
          </button>
          <hr />
          <button type="button" className="danger" onClick={() => deleteFile(ctx.file)}>
            <Trash size={16} aria-hidden /> Delete
          </button>
        </div>
      )}

      {moveIds && (() => {
        const first = files.find((f) => f.id === moveIds[0]);
        const people = first ? peopleOfFile(first) : [];
        const ids = new Set(moveIds);
        const sameFolder = files.filter((f) => ids.has(f.id)).map((f) => (f.personId && people.some((p) => p.id === f.personId) ? f.personId : null));
        const currentId = sameFolder.every((x) => x === sameFolder[0]) ? sameFolder[0] ?? null : undefined;
        return (
          <MoveToPersonDialog
            people={people}
            currentId={currentId === undefined ? '__mixed__' : currentId}
            count={moveIds.length}
            onMove={(personId) => moveFilesToPerson(moveIds, personId)}
            onClose={() => setMoveIds(null)}
          />
        );
      })()}
      {renaming && (
        <RenamePersonDialog person={renaming} onRename={(name) => renamePerson(renaming, name)} onClose={() => setRenaming(null)} />
      )}
      {merging && (
        <MergePersonDialog
          person={merging}
          others={phonePeople.filter((p) => p.id !== merging.id)}
          onMerge={(intoId) => mergePerson(merging, intoId)}
          onClose={() => setMerging(null)}
        />
      )}

      <MediaViewer
        file={
          preview
            ? {
                id: preview.file.id,
                fileName: preview.file.fileName,
                url: preview.url,
                kind: preview.kind,
                placeholderUrl: preview.placeholderUrl,
                ready: preview.ready !== false,
              }
            : null
        }
        items={stripItems}
        index={previewIndex}
        opening={!!preview && preview.ready === false}
        onClose={closePreview}
        onPrev={() => void goPreviewDelta(-1)}
        onNext={() => void goPreviewDelta(1)}
        onSelectItem={(id) => {
          const f = visibleFiles.find((x) => x.id === id);
          if (f) void openFile(f);
        }}
        onDelete={preview ? () => void deleteFile(preview.file) : undefined}
        onDownload={preview ? () => void downloadFile(preview.file) : undefined}
        onOpenInPhotoEditor={preview ? () => openInPhotoEditor(preview.file) : undefined}
        onPrint={preview ? () => openDocumentPrint(preview.file) : undefined}
        showDelete
        showPhotoEditor
        showPrint={!!preview && (isImage(preview.file) || isPdf(preview.file))}
        renderStripThumb={(item) => {
          const f = visibleFiles.find((x) => x.id === item.id);
          return f ? <Thumb f={f} /> : null;
        }}
      />
    </div>
  );
}
