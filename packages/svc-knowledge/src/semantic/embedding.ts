import { sourceHash } from './text.js';
import { semanticMetrics } from './metrics.js';

/**
 * Provider-agnostic embedder. Business logic only sees this interface, so the
 * model and its dimension can change without touching retrieval code.
 */
export interface Embedder {
  modelId: string;
  modelVersion: string;
  embed(text: string): Promise<number[]>;
  /** Optional provider batch call. Falls back to sequential embed(). */
  embedBatch?(texts: string[]): Promise<number[][]>;
}

export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function withRetry<T>(run: () => Promise<T>, options: RetryOptions): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const sleep = options.sleep ?? defaultSleep;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      semanticMetrics.count('embedding_failures');
      if (attempt < attempts) await sleep((options.baseDelayMs ?? 250) * 2 ** (attempt - 1));
    }
  }
  throw lastError;
}

function validateVector(vector: number[]): number[] {
  if (!Array.isArray(vector) || vector.length === 0 || vector.some((n) => !Number.isFinite(n))) {
    throw new Error('embedder returned an invalid vector');
  }
  return vector;
}

export async function embedWithRetry(
  embedder: Embedder,
  text: string,
  options: RetryOptions = {},
): Promise<number[]> {
  const started = Date.now();
  const vector = await withRetry(async () => validateVector(await embedder.embed(text)), options);
  semanticMetrics.count('embedding_calls');
  semanticMetrics.observe('embedding_latency_ms', Date.now() - started);
  return vector;
}

export async function embedBatchWithRetry(
  embedder: Embedder,
  texts: string[],
  options: RetryOptions = {},
): Promise<number[][]> {
  if (!texts.length) return [];
  const started = Date.now();
  const vectors = await withRetry(async () => {
    const out = embedder.embedBatch
      ? await embedder.embedBatch(texts)
      : await Promise.all(texts.map((t) => embedder.embed(t)));
    if (out.length !== texts.length) throw new Error('embedder returned a wrong batch size');
    return out.map(validateVector);
  }, options);
  semanticMetrics.count('embedding_calls', texts.length);
  semanticMetrics.observe('embedding_latency_ms', Date.now() - started);
  return vectors;
}

/** pgvector text literal, for use with a `$n::vector` cast. */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(',')}]`;
}

/** Stale = no row for this model/version, or source text changed since embedding. */
export function isStale(
  existing: { source_hash: string } | undefined,
  currentSourceText: string,
): boolean {
  return !existing || existing.source_hash !== sourceHash(currentSourceText);
}
