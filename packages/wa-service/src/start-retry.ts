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
