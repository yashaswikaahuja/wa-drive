export interface MappingCandidate {
  id: string;
  canonicalKey: string;
  mappingType: 'profile_attribute' | 'option';
  validationState: 'candidate' | 'validated' | 'rejected';
  similarity: number;
  successCount?: number;
  failureCount?: number;
}

export interface JudgmentOptions {
  minSimilarity?: number;
  minMargin?: number;
}

export type Judgment =
  | { action: 'reuse'; candidate: MappingCandidate; reason: string }
  | { action: 'fallback'; reason: string; candidates: MappingCandidate[] };

const DEFAULTS = { minSimilarity: 0.86, minMargin: 0.06 };

/**
 * Similarity is a rank signal, not a probability.
 * Reuse only a validated winner that clears the score and the gap to the runner-up.
 */
export function judgeMappingCandidates(
  candidates: MappingCandidate[],
  options: JudgmentOptions = {},
): Judgment {
  const minSimilarity = options.minSimilarity ?? DEFAULTS.minSimilarity;
  const minMargin = options.minMargin ?? DEFAULTS.minMargin;
  const ranked = [...candidates]
    .filter((c) => c.validationState !== 'rejected')
    .sort((a, b) => b.similarity - a.similarity || (b.successCount || 0) - (a.successCount || 0));

  const top = ranked[0];
  if (!top) return { action: 'fallback', reason: 'no_candidates', candidates: [] };
  if (top.validationState !== 'validated') {
    return { action: 'fallback', reason: 'not_validated', candidates: ranked };
  }
  if (top.similarity < minSimilarity) {
    return { action: 'fallback', reason: 'below_similarity', candidates: ranked };
  }
  const second = ranked[1];
  if (second && second.canonicalKey !== top.canonicalKey && top.similarity - second.similarity < minMargin) {
    return { action: 'fallback', reason: 'ambiguous', candidates: ranked };
  }
  return { action: 'reuse', candidate: top, reason: 'validated_margin' };
}
