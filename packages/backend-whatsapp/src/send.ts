/**
 * Send a WhatsApp text or file to a customer from the cafe's linked number, through the
 * workspace's whatsapp-service instance. Used by POST /api/whatsapp/send and the Hub tools
 * hub_send_whatsapp / hub_send_file (backend-operator-mcp, injected by apps/backend).
 * Logs carry masked phones only, never the text or the file name.
 */
import { WA_SECRET, maskPhone } from '@cybercontrol/backend-core';

export const MAX_TEXT_LENGTH = 2000;
export const MAX_FILE_BYTES = 16 * 1024 * 1024;

export type SendOutcome = { ok: true } | { ok: false; code: 'not_connected' | 'send_failed' | 'too_large' | 'invalid_arguments' };

type Base = (workspaceId: string) => Promise<string>;

/** Digits of a phone; WhatsApp needs the country code (Indian 10-digit numbers get 91). */
export function waNumber(phone: string): string | null {
  const d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10) return '91' + d;
  return d.length >= 11 && d.length <= 13 ? d : null;
}

async function post(base: string, path: string, body: unknown): Promise<SendOutcome> {
  const r = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-service-secret': WA_SECRET },
    body: JSON.stringify(body),
  });
  const out: any = await r.json().catch(() => ({}));
  if (r.ok && out?.ok) return { ok: true };
  if (/not connected/i.test(String(out?.error || ''))) return { ok: false, code: 'not_connected' };
  return { ok: false, code: 'send_failed' };
}

export function createSender(waBase: Base) {
  async function sendText(workspaceId: string, phone: string, message: string): Promise<SendOutcome> {
    const number = waNumber(phone);
    const text = String(message ?? '');
    if (!number || !text.trim() || text.length > MAX_TEXT_LENGTH) return { ok: false, code: 'invalid_arguments' };
    const out = await post(await waBase(workspaceId), `/sessions/${workspaceId}/send`, { phone: number, message: text });
    if (!out.ok) console.warn(`[WhatsApp] text to ${maskPhone(number)} not sent: ${out.code}`);
    return out;
  }

  async function sendFile(
    workspaceId: string,
    phone: string,
    file: { buffer: Buffer; fileName: string; mimeType: string; caption?: string | null },
  ): Promise<SendOutcome> {
    const number = waNumber(phone);
    if (!number || !file.buffer?.length) return { ok: false, code: 'invalid_arguments' };
    if (file.buffer.length > MAX_FILE_BYTES) return { ok: false, code: 'too_large' };
    const caption = file.caption ? String(file.caption).slice(0, MAX_TEXT_LENGTH) : undefined;
    const out = await post(await waBase(workspaceId), `/sessions/${workspaceId}/send-file`, {
      phone: number,
      fileName: String(file.fileName || 'document').slice(0, 120),
      mimeType: String(file.mimeType || 'application/octet-stream').slice(0, 100),
      dataBase64: file.buffer.toString('base64'),
      ...(caption ? { caption } : {}),
    });
    if (!out.ok) console.warn(`[WhatsApp] file to ${maskPhone(number)} not sent: ${out.code}`);
    return out;
  }

  return { sendText, sendFile };
}
