/** Types and helpers for the Find Form page. Data: `GET /forms/search?q=` (existing route). */

export interface FormSpec { width: number; height: number; minKB: number; maxKB: number; format: string; bg: string }

export interface Form {
  id: string;
  name: string;
  short_name: string;
  portal: string;
  url: string;
  required_documents: string[] | null;
  fee: Record<string, number> | null;
  photo_specs: FormSpec | null;
  signature_specs: FormSpec | null;
  fill_count: number;
  confidence?: number | null;
  /** 'live': the portal takes the photo with the camera inside its own form (SSC). */
  photo_capture?: 'live' | null;
}

/** "general" → "General", "obc_ews" → "OBC / EWS", "sc_st_female" → "SC / ST / Female". */
export function feeLabel(key: string): string {
  return key.split('_').map((p) => (p.length <= 3 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join(' / ');
}

export const feeText = (v: number) => (v === 0 ? 'Free' : `₹${v}`);

/** Lowest and highest fee, for the one-line summary on a row ("₹100" or "Free–₹100"). */
export function feeRange(fee: Form['fee']): string {
  const vals = Object.values(fee || {}).filter((v) => typeof v === 'number');
  if (!vals.length) return '';
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  return lo === hi ? feeText(lo) : `${feeText(lo)}–${feeText(hi)}`;
}

export function portalInitials(portal: string): string {
  const words = portal.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0].length <= 4 ? words[0].toUpperCase() : words[0].slice(0, 2).toUpperCase();
  return words.slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}
