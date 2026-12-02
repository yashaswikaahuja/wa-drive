/**
 * Log helpers that keep customer phone numbers, LIDs and names out of `docker compose logs`.
 * Log the masked forms below, or ids, never the raw values.
 */

/** `917209372901` or `917209372901@s.whatsapp.net` → `***2901`. Fewer than 4 digits → `***`. */
export function maskPhone(value: unknown): string {
  const digits = String(value ?? '').replace(/@.*$/, '').replace(/\D/g, '');
  return digits.length >= 4 ? `***${digits.slice(-4)}` : '***';
}

/** `1234567890123@lid` → `***0123@lid`. Keeps the JID kind so format problems can still be debugged. */
export function maskJid(jid: unknown): string {
  const s = String(jid ?? '');
  if (!s) return '-';
  const at = s.indexOf('@');
  const domain = at >= 0 ? s.slice(at) : '';
  return `${maskPhone(at >= 0 ? s.slice(0, at) : s)}${domain}`;
}
