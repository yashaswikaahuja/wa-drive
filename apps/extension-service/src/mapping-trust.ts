/**
 * Which saved form_mappings rows a Fill may trust (#466 S7 S8 S9 S11 S26).
 *
 * A row is trusted only when a person set it: source `manual` (owner panel edit) or `confirmed`.
 * Rows written by the runtime sync after a fill (`agent`, from fuzzy or AI guesses), `seed`
 * catalog rows and anything else are proposals. They are kept in the document so the owner can
 * still see and confirm them, but planning ignores their profileKey, and they never switch the
 * AI off. This also neutralises the wrong rows already saved on IBPS `s_kpqbpc` and UKSSSC
 * `s_43isit` without deleting anything.
 */
export const TRUSTED_SOURCES = new Set(['manual', 'confirmed']);

export function isTrustedRow(row: any): boolean {
  return !!(row && typeof row === 'object' && row.profileKey && TRUSTED_SOURCES.has(String(row.source || '')));
}

/** The form entry with only trusted rows (plus `_meta` and other `_` keys). */
export function trustedEntry(entry: any): Record<string, any> {
  if (!entry || typeof entry !== 'object') return {};
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(entry)) {
    if (k.startsWith('_') || isTrustedRow(v)) out[k] = v;
  }
  return out;
}

/** Every form entry reduced to its trusted rows. */
export function trustedMappings(all: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [fk, entry] of Object.entries(all || {})) out[fk] = trustedEntry(entry);
  return out;
}

/**
 * True when a saved entry may be reused on this host. An entry without `_meta.hostname` is never
 * reused across forms: it could belong to any website (#466 S21).
 */
export function sameHost(entry: any, hostname: string): boolean {
  const metaHost = String((entry && entry._meta && entry._meta.hostname) || '');
  return !!hostname && !!metaHost && metaHost === hostname;
}
