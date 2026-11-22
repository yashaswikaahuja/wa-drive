import { createHash } from 'node:crypto';

const AADHAAR = /\b\d{4}\s?\d{4}\s?\d{4}\b/;
const PAN = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const PHONE = /\b[6-9]\d{9}\b/;

export function normalizeToken(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function assertNoIdentityText(text: string, label = 'text'): void {
  if (AADHAAR.test(text) || PAN.test(text) || PHONE.test(text)) {
    throw new Error(`${label} contains identity data and cannot enter shared semantic memory`);
  }
}

export function assertSafeFieldContext(input: {
  label?: string;
  sectionLabel?: string;
  inputType?: string;
  optionLabels?: string[];
  canonicalKey?: string;
}): void {
  const blob = [
    input.label,
    input.sectionLabel,
    input.inputType,
    ...(input.optionLabels || []),
    input.canonicalKey,
  ].filter(Boolean).join('\n');
  assertNoIdentityText(blob, 'field context');
}

export function fieldSignature(input: {
  label: string;
  sectionLabel?: string | null;
  inputType?: string | null;
  optionLabels?: string[];
  mappingType: 'profile_attribute' | 'option';
}): string {
  const options = [...(input.optionLabels || [])].map(normalizeToken).filter(Boolean).sort();
  return [
    input.mappingType,
    normalizeToken(input.label),
    normalizeToken(input.sectionLabel),
    normalizeToken(input.inputType),
    options.join('|'),
  ].join('::');
}

export function fieldSourceText(input: {
  label: string;
  sectionLabel?: string | null;
  inputType?: string | null;
  optionLabels?: string[];
  canonicalKey?: string;
}): string {
  assertSafeFieldContext(input);
  const options = (input.optionLabels || []).map(normalizeToken).filter(Boolean).join(', ');
  return [
    `label: ${normalizeToken(input.label)}`,
    `section: ${normalizeToken(input.sectionLabel)}`,
    `type: ${normalizeToken(input.inputType)}`,
    options ? `options: ${options}` : '',
    input.canonicalKey ? `canonical: ${normalizeToken(input.canonicalKey)}` : '',
  ].filter(Boolean).join('\n');
}

export function addressSourceText(parts: Record<string, string | null | undefined>): string {
  const keys = ['village', 'post_office', 'police_station', 'block', 'sub_district', 'district', 'state', 'pin_code'];
  const lines = keys
    .map((key) => {
      const value = normalizeToken(parts[key]);
      return value ? `${key}: ${value}` : '';
    })
    .filter(Boolean);
  const text = lines.join('\n');
  assertNoIdentityText(text, 'address');
  return text;
}

export function sourceHash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
