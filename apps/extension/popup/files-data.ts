/** Customer files (images and PDFs) from Drive, grouped by tag, with small thumbnails. */
import { apiBase, creds } from './hub';
import { getPhone } from './dom';

export const FILES_KEEP_MAX = 1000;
export const FILES_RENDER_MAX = 200;
const THUMB_CONCURRENCY = 3;
const THUMB_MAX_PX = 160;
const FILE_TAGS = ['Aadhaar', 'PAN', 'Passport', 'Voter ID', 'Driving License', 'Ration Card', 'Ayushman', '10th Marksheet', '12th Marksheet', 'Graduation', 'Post-Grad', 'Admit Card', 'Certificate', 'Bank'];
const FILE_MIME: Record<string, string> = { 'image/jpeg': 'image', 'image/png': 'image', 'image/webp': 'image', 'image/gif': 'image', 'application/pdf': 'pdf' };

export interface DriveFile { id: string; fileName: string; tag: string; kind: 'image' | 'pdf'; mimeType: string; personId: string | null }

const filesCache = new Map<string, DriveFile[]>();
export const thumbUrls = new Map<string, string>();

function kindOf(row: any): { kind: 'image' | 'pdf'; mimeType: string } | null {
  let mime = String(row?.mimeType || '').toLowerCase();
  if (mime === 'image/jpg') mime = 'image/jpeg';
  const name = String(row?.fileName || '').toLowerCase();
  if (FILE_MIME[mime]) return { kind: FILE_MIME[mime] as any, mimeType: mime };
  if (/\.pdf$/.test(name)) return { kind: 'pdf', mimeType: 'application/pdf' };
  if (/\.jpe?g$/.test(name)) return { kind: 'image', mimeType: 'image/jpeg' };
  if (/\.png$/.test(name)) return { kind: 'image', mimeType: 'image/png' };
  if (/\.webp$/.test(name)) return { kind: 'image', mimeType: 'image/webp' };
  if (/\.gif$/.test(name)) return { kind: 'image', mimeType: 'image/gif' };
  return null;
}

export function cachedFiles(id: string): DriveFile[] | null { return filesCache.get(id) || null; }

/** Files are stored by phone number. */
export async function loadFiles(profile: any): Promise<DriveFile[]> {
  const phone = getPhone(profile);
  if (!phone) return [];
  const c = await creds();
  if (!c.accessToken || !c.backendUrl) throw new Error('signed_out');
  const res = await fetch(apiBase(c.backendUrl) + '/drive/files/ws?customerId=' + encodeURIComponent(phone), {
    headers: { Authorization: 'Bearer ' + c.accessToken },
  });
  if (!res.ok) throw new Error('files_fetch_' + res.status);
  const rows = await res.json();
  const files: DriveFile[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !row.id) continue;
    const typed = kindOf(row);
    if (!typed) continue;
    files.push({
      id: String(row.id).slice(0, 80),
      fileName: String(row.fileName || 'file').slice(0, 80),
      tag: row.tag ? String(row.tag).slice(0, 40) : '',
      kind: typed.kind,
      mimeType: typed.mimeType,
      personId: row.personId ? String(row.personId).slice(0, 80) : null,
    });
    if (files.length >= FILES_KEEP_MAX) break;
  }
  filesCache.set(profile.id, files);
  return files;
}

export function groupByTag(files: DriveFile[]): { title: string; items: DriveFile[] }[] {
  const buckets = new Map<string, DriveFile[]>();
  for (const t of FILE_TAGS) buckets.set(t, []);
  buckets.set('Other', []);
  for (const f of files) buckets.get(FILE_TAGS.includes(f.tag) ? f.tag : 'Other')!.push(f);
  return [...buckets].filter(([, items]) => items.length).map(([title, items]) => ({ title, items }));
}

/** People (profiles) sharing this profile's phone. Files filed under someone else are "not sorted". */
export function peopleIds(profile: any, all: any[]): Set<string> {
  const phone = getPhone(profile || {});
  const ids = new Set<string>();
  if (phone) for (const p of all) if (getPhone(p) === phone && p.id) ids.add(String(p.id));
  if (profile?.id) ids.add(String(profile.id));
  return ids;
}

// ── Thumbnails: fetched only when a tile scrolls into view, 3 at a time ──

function sniff(bytes: Uint8Array, fallback: string): string {
  if (bytes.length >= 4) {
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf';
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image';
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image';
    if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'image';
    if (bytes[0] === 0x52 && bytes[1] === 0x49) return 'image';
  }
  return fallback || 'image';
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('thumb_blob'))), 'image/jpeg', 0.72));
}

async function imageThumb(blob: Blob): Promise<string> {
  const bmp = await createImageBitmap(blob);
  try {
    const scale = Math.min(THUMB_MAX_PX / bmp.width, THUMB_MAX_PX / bmp.height, 1);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return URL.createObjectURL(await canvasBlob(canvas));
  } finally { try { bmp.close(); } catch { /* stay */ } }
}

let pdfjs: any = null;
async function pdfThumb(data: Uint8Array): Promise<string> {
  if (!pdfjs) {
    pdfjs = await import(/* @vite-ignore */ chrome.runtime.getURL('vendor/pdfjs/pdf.min.mjs'));
    pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdfjs/pdf.worker.min.mjs');
  }
  const pdf = await pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true, verbosity: 0 }).promise;
  try {
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 0.4 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    await page.render({ canvasContext: canvas.getContext('2d'), viewport, canvas }).promise;
    return URL.createObjectURL(await canvasBlob(canvas));
  } finally { try { await pdf.destroy(); } catch { /* stay */ } }
}

const queued = new Set<string>();
const waiting: { file: DriveFile; done: (url: string | null) => void }[] = [];
let inflight = 0;
/** Bumped when the Files screen closes or changes customer: late thumbnails are dropped. */
let generation = 0;
export function cancelThumbs() { generation++; waiting.length = 0; queued.clear(); }

export function requestThumb(file: DriveFile, done: (url: string | null) => void) {
  if (thumbUrls.has(file.id)) { done(thumbUrls.get(file.id)!); return; }
  if (queued.has(file.id)) return;
  queued.add(file.id);
  waiting.push({ file, done });
  pump();
}

function pump() {
  while (inflight < THUMB_CONCURRENCY && waiting.length) {
    const job = waiting.shift()!;
    inflight++;
    const gen = generation;
    void makeThumb(job.file).then((url) => {
      queued.delete(job.file.id);
      if (gen !== generation) { if (url) URL.revokeObjectURL(url); return; }
      if (url) thumbUrls.set(job.file.id, url);
      job.done(url);
    }).finally(() => { inflight--; pump(); });
  }
}

async function makeThumb(file: DriveFile): Promise<string | null> {
  try {
    const c = await creds();
    if (!c.accessToken || !c.backendUrl) return null;
    const res = await fetch(apiBase(c.backendUrl) + '/drive/download/' + encodeURIComponent(file.id), {
      headers: { Authorization: 'Bearer ' + c.accessToken },
    });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.byteLength) return null;
    if (sniff(bytes, file.kind) === 'pdf') return await pdfThumb(bytes);
    const mime = file.mimeType.startsWith('image/') ? file.mimeType : 'image/jpeg';
    try { return await imageThumb(new Blob([bytes], { type: mime })); } catch { return URL.createObjectURL(new Blob([bytes], { type: mime })); }
  } catch { return null; }
}

export function revokeThumbs() {
  cancelThumbs();
  for (const url of thumbUrls.values()) { try { URL.revokeObjectURL(url); } catch { /* stay */ } }
  thumbUrls.clear();
}

/** Arm a file: the page highlights upload boxes; a click (autoPlace) or a drop places it. */
export async function armFile(tabId: number | null, file: DriveFile, autoPlace: boolean): Promise<string | null> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({
      type: 'cc_file_drag_start', tabId, fileId: file.id, fileName: file.fileName, mimeType: file.mimeType, autoPlace,
    }, (r) => {
      if (chrome.runtime.lastError || !r || r.ok) { resolve(null); return; }
      if (r.error === 'open_a_form_page' || r.error === 'no_tab') resolve('Open a form page to place this file');
      else resolve(r.error || 'Could not get the page ready for this file');
    });
  });
}

export function disarmFile() {
  try { chrome.runtime.sendMessage({ type: 'cc_file_drag_end' }, () => void chrome.runtime.lastError); } catch { /* sw gone */ }
}
