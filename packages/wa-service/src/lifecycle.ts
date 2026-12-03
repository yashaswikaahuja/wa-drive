/**
 * Process-level error and signal handling for the WhatsApp worker. Call once, from the app entry.
 *
 * - unhandledRejection: log and keep running. Baileys 6.7.24 decodes WhatsApp frames in a promise
 *   nobody awaits (Socket/socket.js onMessageReceived). A frame that failed to decrypt
 *   ("Unsupported state or unable to authenticate data") rejected unhandled, Node 20 exited, and
 *   every cafe's session dropped (three times on 2026-12-03). The one broken socket recovers by
 *   itself: no frame arrives, so Baileys' keep-alive ends it as connectionLost and session.ts
 *   reconnects it.
 * - uncaughtException: log and exit 1. After a synchronous throw nobody caught, the process state
 *   is unknown. Docker (restart: unless-stopped) starts a clean one.
 * - SIGTERM / SIGINT: run `stop`, exit 0. Node as PID 1 ignores SIGTERM without a handler, so
 *   `docker stop` waited 10 s and then killed the process mid-write.
 */
export interface ProcessHandlerOptions {
  /** Close servers and pools. Awaited, but cut off after graceMs. */
  stop: () => Promise<void> | void;
  graceMs?: number;
  logger?: Pick<Console, 'log' | 'error'>;
}

const TAG = '[WhatsApp Service]';
/** The same rejection is logged once per window; repeats are counted. */
const REPEAT_WINDOW_MS = 60_000;

function describe(reason: unknown): string {
  if (reason instanceof Error) return reason.stack || reason.message;
  return String(reason);
}

export function installProcessHandlers({ stop, graceMs = 8000, logger = console }: ProcessHandlerOptions) {
  let stopping = false;
  const recent = new Map<string, { at: number; repeats: number }>();

  function shutdown(reason: string, code: number) {
    if (stopping) return;
    stopping = true;
    logger.log(`${TAG} ${reason}: shutting down`);
    setTimeout(() => process.exit(code), graceMs).unref();
    Promise.resolve()
      .then(stop)
      .catch((e) => logger.error(`${TAG} shutdown error:`, describe(e)))
      .finally(() => process.exit(code));
  }

  process.on('unhandledRejection', (reason) => {
    const key = (reason instanceof Error ? reason.message : String(reason)).slice(0, 200);
    const now = Date.now();
    const seen = recent.get(key);
    if (seen && now - seen.at < REPEAT_WINDOW_MS) {
      seen.repeats++;
      return;
    }
    if (seen?.repeats) {
      logger.error(`${TAG} unhandled rejection "${key}" repeated ${seen.repeats} more times`);
    }
    recent.set(key, { at: now, repeats: 0 });
    if (recent.size > 50) recent.delete(recent.keys().next().value as string);
    logger.error(`${TAG} unhandled rejection (still running):`, describe(reason));
  });

  process.on('uncaughtException', (err) => {
    logger.error(`${TAG} uncaught exception, restarting:`, describe(err));
    shutdown('uncaughtException', 1);
  });

  process.on('SIGTERM', () => shutdown('SIGTERM', 0));
  process.on('SIGINT', () => shutdown('SIGINT', 0));
}
