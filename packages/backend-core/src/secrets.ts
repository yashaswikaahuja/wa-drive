/**
 * Shared secrets (JWT signing keys, the WhatsApp worker secret) must never fall back to a value that
 * is printed in this repo. Outside production a dev default keeps local runs and tests working.
 * With NODE_ENV=production a missing or published value stops the process at startup, so a
 * forgotten env var cannot silently turn into a guessable secret.
 */

/** Values that appear in source, docs or `.env.example`. Anyone can read them. */
export const PUBLISHED_SECRETS: ReadonlySet<string> = new Set([
  'dev-secret-change-me',
  'dev-refresh-secret',
  'wa-service-secret-2024',
  'wa-service-secret',
  'worker-secret',
  'cybercontrol-worker-secret-2024',
  'change-me',
  'change-me-too',
]);

/**
 * Returns the first non-empty env var in `names`. In production it throws when none is set or
 * the value is published; otherwise it falls back to `devDefault`. The error never contains the value.
 */
export function resolveSecret(
  names: string | readonly string[],
  devDefault: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const list = typeof names === 'string' ? [names] : names;
  const found = list.find((n) => (env[n] || '').trim() !== '');
  const value = found ? (env[found] as string) : '';
  if (env.NODE_ENV === 'production') {
    if (!value) {
      throw new Error(`[config] ${list.join(' or ')} is not set. Refusing to start in production.`);
    }
    if (PUBLISHED_SECRETS.has(value.trim())) {
      throw new Error(
        `[config] ${found} is a default value published in the repo. Set a random secret ` +
          '(openssl rand -hex 32). Refusing to start in production.',
      );
    }
    return value;
  }
  return value || devDefault;
}
