/**
 * Vision calls: Mistral (Pixtral) first, Groq as the fallback.
 *
 * When no provider answers (every model rate-limited, retired or failing) the call throws
 * VisionUnavailableError. It used to return '', which the classifier then saved as "other,
 * Needs type": an outage looked like an unknown document and was never retried.
 */

/** Groq's vision model. llama-4-scout was retired; override with GROQ_VISION_MODEL. */
export const DEFAULT_GROQ_VISION_MODEL = 'qwen/qwen3.8-27b';
/** Longest wait for one Mistral rate-limit retry. */
const MAX_RATE_LIMIT_WAIT_MS = 20_000;

export class VisionUnavailableError extends Error {
  constructor(detail: string) {
    super(`Vision AI unavailable: ${detail}`);
    this.name = 'VisionUnavailableError';
  }
}

/** Vision/text LLM keys: AI_API_KEY / LLM_API_KEY first; GROQ_* kept as aliases (comma-separated ok). */
export function llmKeys(): string[] {
  const raw = [
    process.env['AI_API_KEY'],
    process.env['LLM_API_KEY'],
    process.env['GROQ_API_KEY'],
    process.env['GROQ_API_KEY_2'],
  ].filter(Boolean).join(',');
  return raw.split(',').map(k => k.trim()).filter(Boolean);
}

export function mistralKey(): string {
  return process.env['MISTRAL_API_KEY'] || '';
}

/**
 * Wait before retry `attempt` (0-based) after a 429: the provider's Retry-After (seconds) when
 * given, at least 2 s, 4 s, 6 s..., never more than 20 s.
 */
export function rateLimitWaitMs(attempt: number, retryAfter: string | null | undefined): number {
  const floor = 2000 * (attempt + 1);
  const secs = Number(retryAfter);
  const asked = Number.isFinite(secs) && secs > 0 ? secs * 1000 : 0;
  return Math.min(MAX_RATE_LIMIT_WAIT_MS, Math.max(floor, asked));
}

type Fetch = typeof fetch;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function callVision(
  base64s: string | string[],
  prompt: string,
  maxTokens: number,
  deps: { fetch?: Fetch; sleep?: (ms: number) => Promise<unknown> } = {},
): Promise<string> {
  const doFetch = deps.fetch ?? fetch;
  const wait = deps.sleep ?? sleep;
  const images = (Array.isArray(base64s) ? base64s : [base64s]).slice(0, 3);
  const content: any[] = [
    { type: 'text', text: prompt },
    ...images.map((b) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b}` } })),
  ];
  const failures: string[] = [];

  // Pixtral reads Indian IDs best; mistral-small is vision-capable too.
  const mistralModels = [
    process.env['MISTRAL_VISION_MODEL'] || 'pixtral-12b-2409',
    'mistral-small-latest',
    'mistral-small-2603',
  ];
  const mKey = mistralKey();
  const keys = llmKeys();
  if (!keys.length && !mKey) {
    throw new Error('No vision API key configured (MISTRAL_API_KEY or AI_API_KEY/LLM_API_KEY/GROQ_API_KEY)');
  }
  if (mKey) {
    models: for (const model of mistralModels) {
      for (let attempt = 0; attempt < 3; attempt++) {
        let response: Response;
        try {
          response = await doFetch('https://api.mistral.ai/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${mKey}`, 'Content-Type': 'application/json' },
            // temperature 0: the same image gets the same type (Mistral's default is 0.7).
            body: JSON.stringify({ model, messages: [{ role: 'user', content }], max_tokens: maxTokens, temperature: 0 }),
          });
        } catch (e: any) {
          failures.push(`mistral ${model} network`);
          console.warn(`[Extract] Mistral ${model} unreachable:`, e?.message);
          continue models;
        }
        if (response.ok) {
          const data = (await response.json()) as any;
          const text = data?.choices?.[0]?.message?.content || '';
          return text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
        }
        const errText = await response.text().catch(() => '');
        if (response.status === 429) {
          if (attempt === 2) {
            // The limit is per key, so the other Mistral models are limited too: go to Groq.
            failures.push('mistral rate-limited');
            console.warn(`[Extract] Mistral ${model} still rate-limited, trying Groq`);
            break models;
          }
          const waitMs = rateLimitWaitMs(attempt, response.headers.get('retry-after'));
          console.warn(`[Extract] Mistral ${model} rate-limited, retry in ${waitMs}ms`);
          await wait(waitMs);
          continue;
        }
        failures.push(`mistral ${model} ${response.status}`);
        console.warn(`[Extract] Mistral ${model} failed:`, response.status, errText.slice(0, 200));
        continue models;
      }
    }
  }

  if (!keys.length) throw new VisionUnavailableError(`${failures.join(', ')}; no Groq key`);
  const groqModel = process.env['GROQ_VISION_MODEL'] || DEFAULT_GROQ_VISION_MODEL;
  for (let i = 0; i < keys.length; i++) {
    let response: Response;
    try {
      response = await doFetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${keys[i]}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: groqModel,
          messages: [{ role: 'user', content }],
          max_tokens: maxTokens,
          temperature: 0,
        }),
      });
    } catch (e: any) {
      failures.push('groq network');
      console.warn('[Extract] Groq unreachable:', e?.message);
      continue;
    }
    const data = (await response.json().catch(() => ({}))) as any;
    if (!response.ok || data?.error) {
      failures.push(`groq ${response.status}`);
      console.warn('[Extract] Groq failed:', response.status, String(data?.error?.message || '').slice(0, 200));
      continue;
    }
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text === 'string') return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    failures.push('groq empty');
  }
  throw new VisionUnavailableError(failures.join(', ') || 'no answer');
}
