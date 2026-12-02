export interface ResolverConfig {
  PORT: number;
  SECRET: string;
  SESSION_PATH: string;
}

/** Printed in the repo or `.env.example`; never valid in production. */
const PUBLISHED_SECRETS = new Set(['wa-service-secret-2024', 'wa-service-secret', 'worker-secret', 'change-me']);
const DEV_SECRET = 'wa-service-secret-2024';

/**
 * The resolver can send WhatsApp messages and OTPs from the platform number, so its secret must be
 * real in production: a missing or published value stops startup. Outside production the dev
 * default keeps local runs working. Errors never include the value.
 */
function resolveSecret(env: NodeJS.ProcessEnv): string {
  // Compose / AWS MVP pass WA_SECRET; local docker-compose uses SERVICE_SECRET.
  const names = ['SERVICE_SECRET', 'WA_SECRET'];
  const found = names.find((n) => (env[n] || '').trim() !== '');
  const value = found ? (env[found] as string) : '';
  if (env.NODE_ENV === 'production') {
    if (!value) throw new Error('[resolver] SERVICE_SECRET or WA_SECRET is not set. Refusing to start in production.');
    if (PUBLISHED_SECRETS.has(value.trim())) {
      throw new Error(
        `[resolver] ${found} is a default value published in the repo. Set a random secret ` +
          '(openssl rand -hex 32). Refusing to start in production.',
      );
    }
    return value;
  }
  return value || DEV_SECRET;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ResolverConfig {
  return {
    PORT: Number(env.PORT || env.RESOLVER_PORT || 3200),
    SECRET: resolveSecret(env),
    SESSION_PATH: env.RESOLVER_SESSION_PATH || './session',
  };
}
