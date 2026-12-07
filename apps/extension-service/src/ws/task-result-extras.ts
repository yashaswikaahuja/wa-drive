/**
 * Bounded copies of browser_task_result fields that MCP callers need:
 *  - list_files: unsortedCount, otherPeopleCount (roadmap 0.1, docs/contracts/person-folders.md)
 *  - upload_file: uploadRule (the box's printed rule) and fit (X-CC-Fit, docs/contracts/drive-download-fit.md)
 * The extension's reply is untrusted input: only known keys, numbers and short strings pass.
 * Pure, no imports, so it is unit-tested on its own.
 */

const RULE_FORMATS = new Set(['jpg', 'png', 'pdf', 'gif', 'webp', 'image', 'tiff', 'bmp']);
const FIT_NOTE = /^[a-z_]{1,40}$/;

function num(v: unknown, max: number): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
}

export function slimCount(v: unknown): number | null {
  const n = num(v, 100000);
  return n == null ? null : Math.floor(n);
}

/** CcUploadRule: { formats?, minKb?, maxKb?, widthPx?, heightPx?, widthCm?, heightCm?, hint } */
export function slimUploadRule(rule: unknown): Record<string, unknown> | null {
  if (!rule || typeof rule !== 'object') return null;
  const r = rule as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (Array.isArray(r.formats)) {
    const f = r.formats.map((x) => String(x).toLowerCase()).filter((x) => RULE_FORMATS.has(x)).slice(0, 8);
    if (f.length) out.formats = f;
  }
  for (const [k, max] of [['minKb', 100000], ['maxKb', 100000], ['widthPx', 20000], ['heightPx', 20000], ['widthCm', 100], ['heightCm', 100]] as const) {
    const n = num(r[k], max);
    if (n != null) out[k] = n;
  }
  if (typeof r.hint === 'string' && r.hint.trim()) out.hint = r.hint.trim().slice(0, 160);
  return Object.keys(out).length ? out : null;
}

/** X-CC-Fit: { changed, ok, kb, width?, height?, format, notes[] } */
export function slimFit(fit: unknown): Record<string, unknown> | null {
  if (!fit || typeof fit !== 'object') return null;
  const f = fit as Record<string, unknown>;
  const out: Record<string, unknown> = { changed: f.changed === true, ok: f.ok === true };
  const kb = num(f.kb, 1000000);
  if (kb != null) out.kb = kb;
  const w = num(f.width, 50000);
  const h = num(f.height, 50000);
  if (w != null) out.width = w;
  if (h != null) out.height = h;
  if (typeof f.format === 'string' && f.format) out.format = f.format.slice(0, 40);
  out.notes = Array.isArray(f.notes) ? f.notes.map(String).filter((n) => FIT_NOTE.test(n)).slice(0, 12) : [];
  return out;
}
