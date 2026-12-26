/**
 * Wait before the next try after a session start failed before it had a socket (the saved login
 * could not be loaded: Postgres down or the box overloaded). 10 s, 20 s, 40 s, ... capped at 5 min,
 * so one database hiccup costs a cafe minutes, not the day it used to (23-25 Dec 2026).
 */
export const START_RETRY_BASE_MS = 10_000;
export const START_RETRY_MAX_MS = 5 * 60_000;

export function startRetryDelayMs(failures: number): number {
  const n = Math.max(1, Math.floor(failures || 1));
  return Math.min(START_RETRY_BASE_MS * 2 ** Math.min(n - 1, 10), START_RETRY_MAX_MS);
}

type Timer = ReturnType<typeof setTimeout>;

/**
 * Retry scheduler for failed session starts, one per worker. `retryLater` waits
 * startRetryDelayMs(failures) and calls `start` again until it works. `cancel` (stopSession,
 * shutdown) drops the pending timer and bumps the workspace's generation: an attempt that was
 * already running when the cafe stopped WhatsApp then fails without scheduling another retry,
 * so a stopped workspace never starts again on its own.
 */
export function createStartRetrier(deps: {
  start: (workspaceId: string) => Promise<unknown>;
  isShuttingDown: () => boolean;
  log?: (line: string) => void;
  setTimer?: (fn: () => void, ms: number) => Timer;
  clearTimer?: (t: Timer) => void;
}) {
  const { start, isShuttingDown } = deps;
  const log = deps.log ?? ((line: string) => console.error(line));
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t));
  const pending = new Map<string, { timer: Timer; failures: number }>();
  const gens = new Map<string, number>();
  const genOf = (workspaceId: string) => gens.get(workspaceId) || 0;

  function cancel(workspaceId: string) {
    const p = pending.get(workspaceId);
    if (p) clearTimer(p.timer);
    pending.delete(workspaceId);
    gens.set(workspaceId, genOf(workspaceId) + 1);
  }

  /** `gen`: the generation when the failed attempt began; a stop since then ends the chain. */
  function retryLater(workspaceId: string, label: string, e: any, gen = genOf(workspaceId)) {
    if (isShuttingDown() || gen !== genOf(workspaceId)) return;
    const prev = pending.get(workspaceId);
    if (prev) clearTimer(prev.timer);
    const failures = (prev?.failures || 0) + 1;
    const delay = startRetryDelayMs(failures);
    log(`[WA:${workspaceId.slice(0, 8)}] ${label}: ${e?.message || e} (retry ${failures} in ${Math.round(delay / 1000)}s)`);
    const timer = setTimer(() => {
      if (gen !== genOf(workspaceId)) return;
      start(workspaceId)
        .then(() => { if (gen === genOf(workspaceId)) pending.delete(workspaceId); })
        .catch((err: any) => retryLater(workspaceId, label, err, gen));
    }, delay);
    pending.set(workspaceId, { timer, failures });
  }

  /** Start now; a failure is retried, not lost (boot resume, reconnect). */
  function startRetrying(workspaceId: string, label = 'Start failed') {
    const gen = genOf(workspaceId);
    return start(workspaceId).catch((e: any) => retryLater(workspaceId, label, e, gen));
  }

  return { retryLater, cancel, startRetrying, pendingIds: () => [...pending.keys()] };
}