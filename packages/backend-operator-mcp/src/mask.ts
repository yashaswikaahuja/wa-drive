/**
 * Masking for tool results without a review grant (ADR-0015 item 6). Pure functions.
 * ID numbers and phones keep their last four characters, names become initials, every other
 * value is replaced by its shape. Nothing here ever returns a full customer value.
 */

const digitsOf = (v: unknown) => String(v ?? '').replace(/\D/g, '');

export function maskAadhaar(v: unknown): string {
  const d = digitsOf(v);
  return d.length >= 4 ? `XXXX XXXX ${d.slice(-4)}` : 'XXXX XXXX XXXX';
}

export function maskPan(v: unknown): string {
  const s = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s.length >= 4 ? `XXXXXX${s.slice(-4)}` : 'XXXXXXXXXX';
}

export function maskPhone(v: unknown): string {
  const d = digitsOf(v);
  return d.length >= 4 ? `******${d.slice(-4)}` : '******';
}

/** "Ram Kumar Singh" -> "R. K. S."; Devanagari keeps its first letter too. */
export function initials(v: unknown): string {
  const words = String(v ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  return words.map((w) => `${Array.from(w)[0]!.toUpperCase()}.`).join(' ');
}

/** What a value looks like, never what it is. */
export function shapeOf(v: unknown): string {
  const s = String(v ?? '').trim();
  if (!s) return 'empty';
  if (/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(s) || /^\d{4}-\d{2}-\d{2}/.test(s)) return 'date';
  if (/^\d+$/.test(s)) return `${s.length} digits`;
  if (/^[\d.,]+%?$/.test(s)) return 'number';
  const words = s.split(/\s+/).filter(Boolean).length;
  return `text, ${words} word${words === 1 ? '' : 's'}`;
}

const AADHAAR_KEYS = /^(aadhaar|aadhar)(_number|_no)?$/;
const PAN_KEYS = /^pan(_number|_no)?$/;
const PHONE_KEYS = /(^|_)(phone|mobile|contact_number|whatsapp)(_|$)/;
const NAME_KEYS = /(^|_)name(_|$)|^name_devanagari$|^(first|middle|last)_name$/;
/** Name-like keys that are not a person's name: keep as shape. */
const NOT_A_PERSON = /^(bank|branch|school|college|university|exam|board|course|scheme|post_office|village|district|state|block|police_station|document)_name$/;

export type Masked = { value: string } | { shape: string };

/** One extracted field, masked by its key. */
export function maskField(key: string, value: unknown): Masked {
  const k = String(key).toLowerCase();
  if (AADHAAR_KEYS.test(k)) return { value: maskAadhaar(value) };
  if (PAN_KEYS.test(k)) return { value: maskPan(value) };
  if (PHONE_KEYS.test(k)) return { value: maskPhone(value) };
  if (NAME_KEYS.test(k) && !NOT_A_PERSON.test(k)) return { value: initials(value) };
  return { shape: shapeOf(value) };
}
