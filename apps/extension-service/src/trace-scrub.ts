/**
 * Redaction for run traces (#466 S39): typed or planned values and screenshots are replaced by their
 * length, long strings and lists are cut. Pure, so it can be tested without a database.
 */
const VALUE_KEYS = new Set(['value', 'currentValue', 'typed', 'plannedValue', 'actualValue', 'image', 'dataUrl', 'screenshot']);

/** Copy of `v` with values and images replaced by their length, long strings and lists cut. */
export function scrub(v: any, depth = 0, parent = ''): any {
  if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.length > 6000 ? v.slice(0, 6000) + `...<${v.length} chars>` : v;
  if (depth > 14) return '<deep>';
  if (Array.isArray(v)) return v.slice(0, 600).map((x) => scrub(x, depth + 1, parent));
  if (typeof v === 'object') {
    const out: Record<string, any> = {};
    for (const [k, x] of Object.entries(v)) {
      // Option lists and relations carry a `value` that belongs to the form or the plan, not to the customer.
      const keep = parent === 'options' || parent === 'relation';
      if (VALUE_KEYS.has(k) && typeof x === 'string' && !keep) out[k] = x ? `<${x.length} chars>` : '';
      else out[k] = scrub(x, depth + 1, k);
    }
    return out;
  }
  return String(v);
}
