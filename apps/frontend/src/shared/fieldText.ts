/**
 * Text of an extracted field (`{ value, source, ... }`) or a plain value: a trimmed string, a
 * number as text, or ''. Never the field object itself: sending it as a person's `name` made
 * the server store "[object Object]" (Dec 2026, WhatsApp review with an empty name value).
 */
export function fieldText(field: unknown): string {
  const v = field && typeof field === 'object' && !Array.isArray(field) && 'value' in field
    ? (field as { value: unknown }).value
    : field;
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}
