/**
 * In-memory fixed-window rate limits (one backend instance today; ADR-0015 Consequences).
 * Per MCP session 60 calls a minute (20 of them hub_view_file, 10 of them write tools, of which at
 * most 5 a minute and 30 an hour are messages to customers), per
 * workspace 300. The write cap bounds a runaway AI to 10 x 50 = 500 file moves a minute.
 * Tools that call the paid AI reader (hub_set_document_type, hub_reread_file) also have an hourly
 * cap: 30 per session and 120 per workspace.
 */
export const SESSION_PER_MIN = 60;
export const SESSION_VIEW_PER_MIN = 20;
export const SESSION_WRITE_PER_MIN = 10;
/** Messages to customers (hub_send_whatsapp, hub_send_file): also writes, and capped harder. */
export const SESSION_MESSAGE_PER_MIN = 5;
export const SESSION_MESSAGE_PER_HOUR = 30;
export const MESSAGE_TOOLS = new Set(['hub_send_whatsapp', 'hub_send_file']);
/** Messages to customers from one workspace in an hour, across its sessions. */
export const WORKSPACE_MESSAGE_PER_HOUR = 100;
export const WORKSPACE_PER_MIN = 300;
export const SESSION_READER_PER_HOUR = 30;
export const WORKSPACE_READER_PER_HOUR = 120;
/** Tools that send the file to the paid AI reader. */
export const READER_TOOLS = new Set(['hub_set_document_type', 'hub_reread_file']);
/** Tools that change data: their own, lower per-session limit. */
export const WRITE_TOOLS = new Set([
  'hub_move_files', 'hub_delete_person', 'hub_set_document_type', 'hub_set_tag', 'hub_reread_file',
  'hub_create_person', 'hub_update_person', 'hub_rename_person', 'hub_merge_people',
  'hub_send_whatsapp', 'hub_send_file', 'hub_create_job', 'hub_update_job', 'hub_make_print_doc',
  'hub_edit_image',
]);

export class RateLimiter {
  private windows = new Map<string, { start: number; count: number }>();
  constructor(private limit: number, private windowMs = 60_000, private now: () => number = Date.now) {}

  private current(key: string) {
    const t = this.now();
    let w = this.windows.get(key);
    if (!w || t - w.start >= this.windowMs) {
      w = { start: t, count: 0 };
      this.windows.set(key, w);
      if (this.windows.size > 10_000) this.sweep(t);
    }
    return { w, t };
  }

  /** Whether one more call fits, without counting it. */
  check(key: string): { ok: true } | { ok: false; retryAfterSec: number } {
    const { w, t } = this.current(key);
    if (w.count >= this.limit) {
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((w.start + this.windowMs - t) / 1000)) };
    }
    return { ok: true };
  }

  /** Counts the call when allowed. */
  take(key: string): { ok: true } | { ok: false; retryAfterSec: number } {
    const c = this.check(key);
    if (c.ok) this.current(key).w.count++;
    return c;
  }

  private sweep(t: number) {
    for (const [k, w] of this.windows) if (t - w.start >= this.windowMs) this.windows.delete(k);
  }
}

export function createLimits(now: () => number = Date.now) {
  const session = new RateLimiter(SESSION_PER_MIN, 60_000, now);
  const view = new RateLimiter(SESSION_VIEW_PER_MIN, 60_000, now);
  const write = new RateLimiter(SESSION_WRITE_PER_MIN, 60_000, now);
  const message = new RateLimiter(SESSION_MESSAGE_PER_MIN, 60_000, now);
  const messageHour = new RateLimiter(SESSION_MESSAGE_PER_HOUR, 3_600_000, now);
  const messageWorkspace = new RateLimiter(WORKSPACE_MESSAGE_PER_HOUR, 3_600_000, now);
  const workspace = new RateLimiter(WORKSPACE_PER_MIN, 60_000, now);
  const reader = new RateLimiter(SESSION_READER_PER_HOUR, 3_600_000, now);
  const readerWorkspace = new RateLimiter(WORKSPACE_READER_PER_HOUR, 3_600_000, now);
  return {
    /** All limits are checked first; a call is counted against them only when every one passes,
     *  so a session over its own limit cannot use up the workspace's quota. */
    take(workspaceId: string, sessionId: string, tool: string) {
      const checks: Array<[RateLimiter, string]> = [[workspace, workspaceId], [session, sessionId]];
      if (tool === 'hub_view_file') checks.push([view, sessionId]);
      if (WRITE_TOOLS.has(tool)) checks.push([write, sessionId]);
      if (READER_TOOLS.has(tool)) checks.push([reader, sessionId], [readerWorkspace, workspaceId]);
      if (MESSAGE_TOOLS.has(tool)) checks.push([message, sessionId], [messageHour, sessionId], [messageWorkspace, workspaceId]);
      for (const [lim, key] of checks) {
        const c = lim.check(key);
        if (!c.ok) return c;
      }
      for (const [lim, key] of checks) lim.take(key);
      return { ok: true as const };
    },
  };
}
