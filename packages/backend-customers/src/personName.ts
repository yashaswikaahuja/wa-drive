/**
 * Text of a value sent as a person's name or a field: a string or a number, or a field object's
 * `value` (one level). Anything else (an object without a text value, an array, true) is ''.
 * `String(object)` stored "[object Object]" as a person's name (Dec 2026): the WhatsApp review
 * sent the whole name field when its value was empty.
 */
export function textOf(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (v && typeof v === 'object' && !Array.isArray(v) && 'value' in v) {
    const inner = (v as { value: unknown }).value;
    if (typeof inner === 'string') return inner.trim();
    if (typeof inner === 'number' && Number.isFinite(inner)) return String(inner);
  }
  return '';
}
