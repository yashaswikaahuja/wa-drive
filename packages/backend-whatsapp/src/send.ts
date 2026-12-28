/**
 * Send a WhatsApp text or file to a customer from the cafe's linked number, through the
 * workspace's whatsapp-service instance. Used by POST /api/whatsapp/send and the Hub tools
 * hub_send_whatsapp / hub_send_file (backend-operator-mcp, injected by apps/backend).
 * Logs carry masked phones only, never the text or the file name.
 */
import { createHash } from 'node:crypto';
import { WA_SECRET, maskPhone } from '@cybercontrol/backend-core';

export const MAX_TEXT_LENGTH = 2000;
export const MAX_FILE_BYTES = 16 * 1024 * 1024;

/** How long a send may take before it is reported as send_unknown (it may still have gone). */
export const SEND_TIMEOUT_MS = 20_000;
/** The same text (or file) to the same number again within this time is refused as duplicate. */
export const DUPLICATE_WINDOW_MS = 10 * 60_000;

export type SendOutcome =
  | { ok: true }
  | { ok: false; code: 'not_connected' | 'not_on_whatsapp' | 'send_failed' | 'send_unknown' | 'duplicate' | 'too_large' | 'invalid_arguments' };

type Base = (workspaceId: string) => Promise<string>;

/** Digits of a phone; WhatsApp needs the country code (Indian 10-digit numbers get 91). With
 *  exact, a number without its country code is refused instead (the Hub tools: no guessing). */
export function waNumber(phone: string, opts: { exact?: boolean } = {}): string | null {
  const d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10) return opts.exact ? null : '91' + d;
  return d.length >= 11 && d.length <= 13 ? d : null;
}

/** The WhatsApp service's error text as it may be logged: digit runs masked, at most 160 characters. */
export function safeDetail(v: unknown): string {
  return String(v ?? '').replace(/\d{5,}/g, (d) => '***' + d.slice(-4)).slice(0, 160);
}

/** Why a send failed, for the log (never the text or the file): the instance host, HTTP status and reason. */
function logFailure(base: string, number: string, code: string, detail: string) {
  let host = base;
  try { host = new URL(base).host; } catch {}
  console.warn(`[WhatsApp] send to ${maskPhone(number)} via ${host} not sent: ${code}${detail ? ` (${detail})` : ''}`);
}

async function post(base: string, path: string, body: unknown, timeoutMs: number, number = ''): Promise<SendOutcome> {
  let r: Response;
  try {
    r = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-service-secret': WA_SECRET },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e: any) {
    // A timeout (or a dropped connection) after the request left: it may have been sent.
    const code = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'send_unknown' : 'send_failed';
    logFailure(base, number, code, safeDetail(e?.cause?.code || e?.code || e?.message));
    return { ok: false, code };
  }
  const out: any = await r.json().catch(() => ({}));
  if (r.ok && out?.ok) return { ok: true };
  const err = String(out?.error || '');
  const code = /not connected/i.test(err) ? 'not_connected' : /not on whatsapp/i.test(err) ? 'not_on_whatsapp' : 'send_failed';
  logFailure(base, number, code, `HTTP ${r.status}${out?.error ? ': ' + safeDetail(out.error) : ''}`);
  return { ok: false, code };
}

/**
 * Senders. opts.exact: no 91 guessing for a 10-digit number. opts.guardDuplicates: the same text
 * or file to the same number within DUPLICATE_WINDOW_MS is refused (duplicate), so a retry after a
 * timeout can't send twice; a failed send does not count, a send_unknown does. Kept in memory
 * (one backend instance), keyed by a hash, never the text.
 */
export function createSender(waBase: Base, opts: { exact?: boolean; guardDuplicates?: boolean; timeoutMs?: number; now?: () => number } = {}) {
  const now = opts.now ?? Date.now;
  const timeoutMs = opts.timeoutMs ?? SEND_TIMEOUT_MS;
  const recent = new Map<string, number>();
  const keyOf = (ws: string, number: string, what: string) => createHash('sha256').update(`${ws}|${number}|${what}`).digest('hex');
  function seen(key: string): boolean {
    if (!opts.guardDuplicates) return false;
    const t = now();
    for (const [k, at] of recent) if (t - at >= DUPLICATE_WINDOW_MS) recent.delete(k);
    return recent.has(key);
  }
  function remember(key: string, out: SendOutcome) {
    if (opts.guardDuplicates && (out.ok || out.code === 'send_unknown')) recent.set(key, now());
  }

  async function sendText(workspaceId: string, phone: string, message: string): Promise<SendOutcome> {
    const number = waNumber(phone, opts);
    const text = String(message ?? '');
    if (!number || !text.trim() || text.length > MAX_TEXT_LENGTH) return { ok: false, code: 'invalid_arguments' };
    const key = keyOf(workspaceId, number, 'text:' + text);
    if (seen(key)) return { ok: false, code: 'duplicate' };
    const out = await post(await waBase(workspaceId), `/sessions/${workspaceId}/send`, { phone: number, message: text }, timeoutMs, number);
    remember(key, out);
    return out;
  }

  async function sendFile(
    workspaceId: string,
    phone: string,
    file: { buffer: Buffer; fileName: string; mimeType: string; caption?: string | null },
  ): Promise<SendOutcome> {
    const number = waNumber(phone, opts);
    if (!number || !file.buffer?.length) return { ok: false, code: 'invalid_arguments' };
    if (file.buffer.length > MAX_FILE_BYTES) return { ok: false, code: 'too_large' };
    const caption = file.caption ? String(file.caption).slice(0, MAX_TEXT_LENGTH) : undefined;
    const key = keyOf(workspaceId, number, 'file:' + createHash('sha256').update(file.buffer).digest('hex') + ':' + (caption ?? ''));
    if (seen(key)) return { ok: false, code: 'duplicate' };
    const out = await post(await waBase(workspaceId), `/sessions/${workspaceId}/send-file`, {
      phone: number,
      fileName: String(file.fileName || 'document').slice(0, 120),
      mimeType: String(file.mimeType || 'application/octet-stream').slice(0, 100),
      dataBase64: file.buffer.toString('base64'),
      ...(caption ? { caption } : {}),
    }, timeoutMs, number);
    remember(key, out);
    return out;
  }

  return { sendText, sendFile };
}
