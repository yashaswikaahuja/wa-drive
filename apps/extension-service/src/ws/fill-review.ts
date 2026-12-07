/**
 * Roadmap 2.2: decide which planned writes the operator should check after a fill.
 * Pure (no DB) so it is unit-tested on its own. Contract: docs/contracts/fill-review-marks.md.
 *
 * Inputs the server trusts:
 *  - profileMeta: per profile key, the confidence and needsReview flag the extraction left on
 *    the stored value (`{ dob: { confidence: 0.55, needsReview: true } }`). Values never travel
 *    here, only these two numbers/flags.
 *  - the source of each mapping entry (taught map, conditional decision, DOB split).
 */

/** A stored value below this confidence is shown to the operator to check. */
export const REVIEW_CONFIDENCE = 0.7;

export type ReviewReason = 'profile_flagged' | 'conditional_guess';

/** Profile keys whose stored value is flagged or below REVIEW_CONFIDENCE. */
export function profileReviewKeys(profileMeta: unknown): string[] {
  if (!profileMeta || typeof profileMeta !== 'object') return [];
  const out: string[] = [];
  for (const [key, meta] of Object.entries(profileMeta as Record<string, any>)) {
    if (!key || !meta || typeof meta !== 'object') continue;
    const c = typeof meta.confidence === 'number' && Number.isFinite(meta.confidence) ? meta.confidence : null;
    if (meta.needsReview === true || (c !== null && c < REVIEW_CONFIDENCE)) out.push(key);
  }
  return out.sort();
}

/** dob__day, dob__month, dob__year come from dob. */
function baseKey(pk: string): string {
  const i = pk.indexOf('__');
  return i > 0 ? pk.slice(0, i) : pk;
}

/**
 * Adds needsReview + reviewReason to each mapping entry (and its filledBySource row) that the
 * operator should check. Entries that are fine are left untouched. Returns the count marked.
 */
export function markForReview(
  mapping: Record<string, any>,
  filledBySource: Record<string, any>,
  reviewKeys: string[],
): number {
  const flagged = new Set(reviewKeys);
  let marked = 0;
  for (const [sel, entry] of Object.entries(mapping)) {
    if (!entry) continue;
    const src = filledBySource[sel] || {};
    const pk = String(entry.profileKey || src.profileKey || (entry.matchBy === 'split-dob' ? 'dob' : '') || '');
    let reason: ReviewReason | null = null;
    if (pk && (flagged.has(pk) || flagged.has(baseKey(pk)))) reason = 'profile_flagged';
    else if (src.source === 'wss-conditional') reason = 'conditional_guess';
    if (!reason) continue;
    entry.needsReview = true;
    entry.reviewReason = reason;
    if (filledBySource[sel]) {
      filledBySource[sel].needsReview = true;
      filledBySource[sel].reviewReason = reason;
    }
    marked++;
  }
  return marked;
}
