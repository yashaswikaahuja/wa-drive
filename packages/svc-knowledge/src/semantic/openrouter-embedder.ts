import type { Embedder } from './embedding.js';

export const DEFAULT_EMBEDDING_MODEL = 'openai/text-embedding-3-small';
export const DEFAULT_EMBEDDING_ENDPOINT = 'https://openrouter.ai/api/v1/embeddings';

export interface OpenRouterEmbedderOptions {
  apiKey: string;
  model?: string;
  /** Bump when the source text format changes, so old rows count as stale. */
  modelVersion?: string;
  /** Optional output size. Only some models accept it (text-embedding-3-*). */
  dimensions?: number;
  endpoint?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * OpenAI-compatible /embeddings client. Works with OpenRouter and with any
 * endpoint that speaks the same format (OpenAI, Azure via proxy, local).
 */
export function createOpenRouterEmbedder(options: OpenRouterEmbedderOptions): Embedder {
  if (!options.apiKey) throw new Error('embedding API key is required');
  const model = options.model || DEFAULT_EMBEDDING_MODEL;
  const endpoint = options.endpoint || DEFAULT_EMBEDDING_ENDPOINT;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const doFetch = options.fetchImpl ?? fetch;

  async function call(input: string[]): Promise<number[][]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const body: Record<string, unknown> = { model, input };
      if (options.dimensions) body.dimensions = options.dimensions;
      const response = await doFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${options.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`embedding request failed: ${response.status} ${text.slice(0, 200)}`);
      }
      const json: any = await response.json();
      const rows: any[] = Array.isArray(json?.data) ? json.data : [];
      if (rows.length !== input.length) {
        throw new Error(`embedding response had ${rows.length} vectors for ${input.length} inputs`);
      }
      // Providers may return rows out of order; index is authoritative.
      return [...rows]
        .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
        .map((row) => row.embedding);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    modelId: model,
    modelVersion: options.modelVersion || (options.dimensions ? `1:d${options.dimensions}` : '1'),
    async embed(text: string) {
      return (await call([text]))[0];
    },
    embedBatch(texts: string[]) {
      return call(texts);
    },
  };
}

export interface SemanticMemoryConfig {
  enabled: boolean;
  /** Set when enabled but misconfigured, for logs. */
  reason?: string;
  embedder: Embedder | null;
  /** Reuse a semantic (non-exact) hit without operator confirmation. */
  autoAcceptSemantic: boolean;
  minSimilarity?: number;
  minMargin?: number;
}

function numberOrUndefined(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Reads semantic memory settings from env. Off unless SEMANTIC_MEMORY_ENABLED=1,
 * so databases without pgvector keep the existing AI-only path.
 *
 *   SEMANTIC_MEMORY_ENABLED=1
 *   SEMANTIC_EMBEDDING_API_KEY   (falls back to OPENROUTER_API_KEY)
 *   SEMANTIC_EMBEDDING_MODEL     (default openai/text-embedding-3-small)
 *   SEMANTIC_EMBEDDING_ENDPOINT  (default OpenRouter)
 *   SEMANTIC_EMBEDDING_DIMENSIONS
 *   SEMANTIC_MIN_SIMILARITY, SEMANTIC_MIN_MARGIN
 *   SEMANTIC_AUTO_ACCEPT=1       (default: semantic hits need operator confirmation)
 */
export function semanticMemoryFromEnv(
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch,
): SemanticMemoryConfig {
  const base = {
    autoAcceptSemantic: env.SEMANTIC_AUTO_ACCEPT === '1',
    minSimilarity: numberOrUndefined(env.SEMANTIC_MIN_SIMILARITY),
    minMargin: numberOrUndefined(env.SEMANTIC_MIN_MARGIN),
  };
  if (env.SEMANTIC_MEMORY_ENABLED !== '1') {
    return { ...base, enabled: false, embedder: null };
  }
  const apiKey = env.SEMANTIC_EMBEDDING_API_KEY || env.OPENROUTER_API_KEY || '';
  if (!apiKey) {
    return { ...base, enabled: false, embedder: null, reason: 'no embedding API key' };
  }
  return {
    ...base,
    enabled: true,
    embedder: createOpenRouterEmbedder({
      apiKey,
      model: env.SEMANTIC_EMBEDDING_MODEL || undefined,
      endpoint: env.SEMANTIC_EMBEDDING_ENDPOINT || undefined,
      dimensions: numberOrUndefined(env.SEMANTIC_EMBEDDING_DIMENSIONS),
      fetchImpl,
    }),
  };
}

let cached: SemanticMemoryConfig | null = null;

/** Process-wide config, read once. */
export function getSemanticMemory(): SemanticMemoryConfig {
  if (!cached) cached = semanticMemoryFromEnv();
  return cached;
}

/** For tests. */
export function _setSemanticMemory(config: SemanticMemoryConfig | null): void {
  cached = config;
}
