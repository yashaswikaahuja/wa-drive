/**
 * In-process counters for #367 observability. They reset on restart, so a
 * scraper should read snapshot() periodically. No identity data is recorded.
 */
class SemanticMetrics {
  private counters = new Map<string, number>();
  private timings = new Map<string, { n: number; total: number; max: number }>();

  count(name: string, by = 1): void {
    this.counters.set(name, (this.counters.get(name) ?? 0) + by);
  }

  observe(name: string, ms: number): void {
    const t = this.timings.get(name) ?? { n: 0, total: 0, max: 0 };
    t.n += 1;
    t.total += ms;
    t.max = Math.max(t.max, ms);
    this.timings.set(name, t);
  }

  reset(): void {
    this.counters.clear();
    this.timings.clear();
  }

  snapshot() {
    const c = (k: string) => this.counters.get(k) ?? 0;
    const resolutions = c('mapping_resolutions');
    const timing: Record<string, { count: number; avgMs: number; maxMs: number }> = {};
    for (const [k, v] of this.timings) {
      timing[k] = { count: v.n, avgMs: v.n ? v.total / v.n : 0, maxMs: v.max };
    }
    return {
      counters: Object.fromEntries(this.counters),
      timing,
      mapping: {
        resolutions,
        exactHitRate: resolutions ? c('mapping_exact_hits') / resolutions : 0,
        vectorHitRate: resolutions ? c('mapping_vector_hits') / resolutions : 0,
        aiFallbackRate: resolutions ? c('mapping_ai_fallbacks') / resolutions : 0,
        // Reused mappings later reported as failed fills.
        falseReuseRate: c('mapping_reused') ? c('mapping_reuse_failures') / c('mapping_reused') : 0,
      },
      address: {
        suggestionRequests: c('address_suggestion_requests'),
        accepted: c('address_suggestions_accepted'),
        corrected: c('address_suggestions_corrected'),
      },
    };
  }
}

export const semanticMetrics = new SemanticMetrics();
