import pg from 'pg';
import type { Pool } from 'pg';
import { resolveWorkerSecret } from './secret.js';

export interface WaServiceConfig {
  PORT: number;
  PARENT_URL: string;
  SERVICE_SECRET: string;
  WA_SECRET: string;
  AUTH_DIR: string;
  RESOLVER_URL: string;
  WA_AUTH_BACKEND: string;
  WA_INSTANCE_NAME: string;
  HEARTBEAT_MS: number;
  WA_ACCEPT_THRESHOLD_PCT: number;
  pgPool: Pool | null;
  /** Disk queue for media the hub has not accepted yet (outbox.ts). */
  UPLOAD_OUTBOX_DIR: string;
  UPLOAD_OUTBOX_MAX_MB: number;
  UPLOAD_OUTBOX_MAX_DAYS: number;
}

/**
 * Load runtime config from environment (HTTP/env contracts stay identical to the old monolith).
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): WaServiceConfig {
  // The hub sends WA_SECRET and checks it on our calls, so SERVICE_SECRET falls back to it.
  // Before, an unset SERVICE_SECRET silently became the published default (AWS sets only WA_SECRET).
  const SERVICE_SECRET = resolveWorkerSecret(env, ['SERVICE_SECRET', 'WA_SECRET']);
  const WA_AUTH_BACKEND = env.WA_AUTH_BACKEND || 'files';
  const DATABASE_URL = env.DATABASE_URL || '';

  const pgPool =
    WA_AUTH_BACKEND === 'postgres' && DATABASE_URL
      ? new pg.Pool({ connectionString: DATABASE_URL })
      : null;
  // An idle client that loses its connection (Postgres restart, deploy) emits 'error' on the pool.
  // Without a listener that is an uncaught exception and takes every session down. The pool
  // replaces the client on the next query.
  pgPool?.on('error', (err) => console.error('[WhatsApp Service] idle DB client error:', err.message));

  return {
    PORT: Number(env.WA_PORT || 3100),
    // Require PARENT_URL / API_ORIGIN in env — no baked-in prod host.
    PARENT_URL: env.PARENT_URL || env.API_ORIGIN || '',
    SERVICE_SECRET,
    WA_SECRET: resolveWorkerSecret(env, ['WA_SECRET', 'SERVICE_SECRET']),
    AUTH_DIR: env.AUTH_DIR || './sessions',
    RESOLVER_URL: env.RESOLVER_URL || 'http://localhost:3200',
    WA_AUTH_BACKEND,
    WA_INSTANCE_NAME: env.WA_INSTANCE_NAME || '',
    HEARTBEAT_MS: Number(env.WA_HEARTBEAT_MS || 20_000),
    WA_ACCEPT_THRESHOLD_PCT: Number(env.WA_ACCEPT_THRESHOLD_PCT || 80),
    pgPool,
    // The image declares /app/upload_queue as a volume (WORKDIR /app), so the queue survives restarts.
    UPLOAD_OUTBOX_DIR: env.UPLOAD_OUTBOX_DIR || './upload_queue',
    UPLOAD_OUTBOX_MAX_MB: Number(env.UPLOAD_OUTBOX_MAX_MB || 1024),
    UPLOAD_OUTBOX_MAX_DAYS: Number(env.UPLOAD_OUTBOX_MAX_DAYS || 7),
  };
}
