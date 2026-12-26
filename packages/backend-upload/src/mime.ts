/**
 * The worker often sends WhatsApp media as `application/octet-stream`. Read the real type from the
 * file's first bytes when the declared type is missing or generic; a specific declared type is kept.
 */
const GENERIC = new Set(['', 'application/octet-stream', 'binary/octet-stream', 'application/binary']);

export function sniffMime(buffer: Buffer | null | undefined, declared: unknown): string {
  const given = String(declared || '').trim().toLowerCase();
  if (!GENERIC.has(given)) return given;
  const b = buffer;
  if (b && b.length >= 12) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
    if (b.slice(0, 4).toString('latin1') === '%PDF') return 'application/pdf';
    if (b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
    if (b.slice(0, 3).toString('latin1') === 'GIF') return 'image/gif';
    if (b.slice(4, 8).toString('latin1') === 'ftyp') {
      const brand = b.slice(8, 12).toString('latin1');
      if (/^(heic|heix|mif1|msf1)$/.test(brand)) return 'image/heic';
      if (/^M4[ABP] $/.test(brand)) return 'audio/mp4';
      return 'video/mp4';
    }
    if (b.slice(0, 4).toString('latin1') === 'OggS') return 'audio/ogg';
  }
  return 'application/octet-stream';
}

/** Undeclared files are extracted only when the vision step can read them (it sends bytes as JPEG):
 *  JPEG, PNG and PDF, the same rule autoExtractInBackground used before the sniff. */
const EXTRACTABLE = new Set(['image/jpeg', 'image/png', 'application/pdf']);
export function isUnextractable(sniffed: string, declared: unknown): boolean {
  const d = String(declared || '').trim().toLowerCase();
  if (!GENERIC.has(d)) return false; // the sender's own type: unchanged behaviour
  return !EXTRACTABLE.has(sniffed);
}
