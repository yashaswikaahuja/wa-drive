type DownloadFn = (msg: any, type: 'buffer', options: object, ctx?: any) => Promise<Buffer>;

/** Chats that are never a customer sending a document: WhatsApp channels and status updates. */
export function isIgnoredChat(remoteJid: unknown): boolean {
  const jid = String(remoteJid ?? '');
  return jid.endsWith('@newsletter') || jid.endsWith('@broadcast');
}

export interface MediaDownload {
  buffer: Buffer | null;
  /** Why the last attempt failed, without URLs or long digit runs; null on success. */
  error: string | null;
  attempts: number;
}

const NO_OP_LOGGER = {
  level: 'silent',
  child() {
    return NO_OP_LOGGER;
  },
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
};

/** Error text safe for `docker compose logs`: media URLs carry tokens, digit runs may be phones. */
export function describeDownloadError(error: any): string {
  const status = error?.response?.status ?? error?.output?.statusCode ?? error?.data?.statusCode;
  const text = String(error?.message ?? error ?? 'unknown error')
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/\d{7,}/g, (d) => `***${d.slice(-4)}`)
    .slice(0, 200);
  return status ? `${text} (HTTP ${status})` : text;
}

/**
 * Download a message's media. Passing the socket's `updateMediaMessage` as `reuploadRequest` lets
 * Baileys ask the sender's phone to upload the file again when WhatsApp's CDN answers 404/410
 * (an expired link, common for media that arrives while the worker was reconnecting). Without
 * it those messages failed and were dropped. Three attempts, 2 s and 4 s apart; an empty buffer
 * counts as a failure.
 */
export async function downloadMedia(
  sock: any,
  msg: any,
  opts: { download?: DownloadFn; delayMs?: number; attempts?: number } = {},
): Promise<MediaDownload> {
  const download: DownloadFn = opts.download ?? ((await import('baileys')).downloadMediaMessage as DownloadFn);
  const ctx =
    typeof sock?.updateMediaMessage === 'function'
      ? { reuploadRequest: sock.updateMediaMessage, logger: sock.logger ?? NO_OP_LOGGER }
      : undefined;
  const attempts = opts.attempts ?? 3;
  const delayMs = opts.delayMs ?? 2000;
  let error: string | null = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const buffer = await download(msg, 'buffer', {}, ctx);
      if (buffer && buffer.length > 0) return { buffer, error: null, attempts: attempt };
      error = 'empty download';
    } catch (e) {
      error = describeDownloadError(e);
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, delayMs * attempt));
  }
  return { buffer: null, error, attempts };
}

function unwrapMessage(message: any) {
  let current = message || {};
  for (let i = 0; i < 6; i++) {
    const inner =
      current.ephemeralMessage?.message ||
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message ||
      current.documentWithCaptionMessage?.message ||
      current.editedMessage?.message ||
      current.associatedChildMessage?.message ||
      null;
    if (!inner) break;
    current = inner;
  }
  return current;
}

export function getExtFromMsg(msg: any) {
  const m = unwrapMessage(msg.message);
  if (m.imageMessage) return 'jpg';
  if (m.videoMessage) return 'mp4';
  if (m.audioMessage) return 'ogg';
  if (m.documentMessage) {
    const name = m.documentMessage.fileName || '';
    return name.split('.').pop() || 'pdf';
  }
  return 'bin';
}

const KEPT_DOC_EXT = /\.(pdf|jpe?g|png|webp|heic)$/i;
/**
 * A WhatsApp document message worth keeping: a PDF or an image sent as a file. Word, Excel, zip,
 * apk and other types are skipped. The extension decides when the mimetype is missing or generic.
 */
export function isImageOrPdfDocument(doc: any): boolean {
  if (!doc) return false;
  const mime = String(doc.mimetype || '').toLowerCase().split(';')[0].trim();
  if (mime === 'application/pdf' || mime.startsWith('image/')) return true;
  if (mime && mime !== 'application/octet-stream') return false;
  return KEPT_DOC_EXT.test(String(doc.fileName || ''));
}

/** Largest WhatsApp preview passed on (bytes). They are usually 1 to 10 KB. */
export const MAX_THUMB_BYTES = 24 * 1024;

/**
 * The small JPEG preview WhatsApp sends inside the message (`jpegThumbnail`, page 1 for a
 * PDF), as base64, so the Hub can show a blurred card before the file is downloaded.
 * Null when there is none or it is larger than MAX_THUMB_BYTES.
 */
export function getThumbFromMsg(msg: any): string | null {
  const m = unwrapMessage(msg?.message);
  const raw = (m.imageMessage || m.documentMessage || m.videoMessage)?.jpegThumbnail;
  if (!raw) return null;
  let buf: Buffer;
  if (typeof raw === 'string') buf = Buffer.from(raw, 'base64');
  else if (raw instanceof Uint8Array) buf = Buffer.from(raw);
  else return null;
  // JPEG magic bytes; anything else is not shown.
  if (buf.length < 4 || buf.length > MAX_THUMB_BYTES || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  return buf.toString('base64');
}
