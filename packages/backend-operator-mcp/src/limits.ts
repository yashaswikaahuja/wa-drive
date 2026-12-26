/**
 * In-memory fixed-window rate limits (one backend instance today; ADR-0015 Consequences).
 * Per MCP session 60 calls a minute (20 of them hub_view_file), per workspace 300.
 */
export const SESSION_PER_MIN = 60;
export const SESSION_VIEW_PER_MIN = 20;
export const WORKSPACE_PER_MIN = 300;

export class RateLimiter {
  private windows = new Map<string, { start: number; count: number }>();
  constructor(private limit: number, private windowMs = 60_000, private now: () => number = Date.now) {}

  /** Counts the call when allowed. */
  take(key: string): { ok: true } | { ok: false; retryAfterSec: number } {
    const t = this.now();
    let w = this.windows.get(key);
    if (!w || t - w.start >= this.windowMs) {
      w = { start: t, count: 0 };
      this.windows.set(key, w);
    }
    if (w.count >= this.limit) {
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((w.start + this.windowMs - t) / 1000)) };
    }
    w.count++;
    if (this.windows.size > 10_000) this.sweep(t);
    return { ok: true };
  }

  private sweep(t: number) {
    for (const [k, w] of this.windows) if (t - w.start >= this.windowMs) this.windows.delete(k);
  }
}

export function createLimits(now: () => number = Date.now) {
  const session = new RateLimiter(SESSION_PER_MIN, 60_000, now);
  const view = new RateLimiter(SESSION_VIEW_PER_MIN, 60_000, now);
  const workspace = new RateLimiter(WORKSPACE_PER_MIN, 60_000, now);
  return {
    take(workspaceId: string, sessionId: string, tool: string) {
      const w = workspace.take(workspaceId);
      if (!w.ok) return w;
      const s = session.take(sessionId);
      if (!s.ok) return s;
      if (tool === 'hub_view_file') return view.take(sessionId);
      return { ok: true as const };
    },
  };
}
