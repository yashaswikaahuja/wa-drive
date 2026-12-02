/**
 * The worker secret authenticates every call between the hub, this service and the resolver.
 * Outside production a dev default keeps local runs working. With NODE_ENV=production a missing
 * value, or one printed in the repo, stops the service at startup.
 * (Same rule as backend-core's resolveSecret; whatsapp packages do not import backend ones.)
 */
export const PUBLISHED_SECRETS: ReadonlySet<string> = new Set([
  'wa-service-secret-2024',
  'wa-service-secret',
  'worker-secret',
  'change-me',
]);

export const DEV_WORKER_SECRET = 'wa-service-secret-2024';

/** First non-empty of `names` (e.g. SERVICE_SECRET, then WA_SECRET). Errors never include the value. */
export function resolveWorkerSecret(env: NodeJS.ProcessEnv, names: readonly string[]): string {
  const found = names.find((n) => (env[n] || '').trim() !== '');
  const value = found ? (env[found] as string) : '';
  if (env.NODE_ENV === 'production') {
    if (!value) throw new Error(`[config] ${names.join(' or ')} is not set. Refusing to start in production.`);
    if (PUBLISHED_SECRETS.has(value.trim())) {
      throw new Error(
        `[config] ${found} is a default value published in the repo. Set a random secret ` +
          '(openssl rand -hex 32) on the hub and every worker. Refusing to start in production.',
      );
    }
    return value;
  }
  return value || DEV_WORKER_SECRET;
}
