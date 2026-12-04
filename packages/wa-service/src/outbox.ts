import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Disk outbox for WhatsApp media the hub did not accept yet.
 *
 * Baileys acks a message before our handler runs, so WhatsApp never redelivers it. Before this,
 * a failed upload (hub restarting, a timeout, a 5xx, or 401 "Not connected to Drive" while the
 * cafe had not linked Drive yet) dropped the customer's file with only a log line.
 *
 * Now a retryable failure writes the file and its metadata to `dir` and a drain loop retries with
 * backoff. Files are given up after `maxAgeMs`, and the oldest are dropped when the queue would
 * pass `maxBytes`. The hub de-duplicates on the file name, which is stable per WhatsApp message,
 * so a retry after a lost response does not create a second copy.
 *
 * Self-contained (no relative imports) so `node --experimental-strip-types` can test it directly.
 */

export interface OutboxJob {
  /** Stable per WhatsApp message; also the spool file name. */
  id: string;
  workspaceId: string;
  phone: string;
  senderName: string;
  profilePicUrl: string | null;
  fileName: string;
  receivedAt: number;
  attempts: number;
  nextAt: number;
  lastStatus?: number | null;
}

export type Uploader = (job: OutboxJob, buffer: Buffer) => Promise<void>;
export type DeliverResult = 'sent' | 'queued' | 'dropped';

/** Errors from the uploader may carry the hub's HTTP status. No status = network error/timeout. */
export function isRetryable(err: unknown): boolean {
  const status = Number((err as any)?.status || 0);
  if (!status) return true;
  // 401: Drive not linked yet, or the worker secret is being rotated. 408/425/429: try later.
  return status === 401 || status === 408 || status === 425 || status === 429 || status >= 500;
}

export function backoffMs(attempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 30 * 60_000);
}

export interface OutboxOptions {
  dir: string;
  upload: Uploader;
  maxAgeMs?: number;
  maxBytes?: number;
  now?: () => number;
  log?: Pick<Console, 'log' | 'warn' | 'error'>;
  /** Called when a queued file is given up for good (age, queue full, hub refused, file lost). */
  onDrop?: (job: OutboxJob) => void;
}

const safeId = (id: string) => String(id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) || `job${Date.now()}`;
const tag = (job: OutboxJob) => `[Outbox:${String(job.workspaceId).slice(0, 8)}] ${job.id.slice(-10)}`;

export function createOutbox(opts: OutboxOptions) {
  const {
    dir,
    upload,
    maxAgeMs = 7 * 24 * 60 * 60_000,
    maxBytes = 1024 * 1024 * 1024,
    now = Date.now,
    log = console,
    onDrop,
  } = opts;
  const dropped = (job: OutboxJob) => {
    try { onDrop?.(job); } catch { /* reporting only */ }
  };
  let draining: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  const binPath = (id: string) => join(dir, `${id}.bin`);
  const metaPath = (id: string) => join(dir, `${id}.json`);

  async function remove(id: string) {
    await rm(metaPath(id), { force: true });
    await rm(binPath(id), { force: true });
  }

  async function writeMeta(job: OutboxJob) {
    const tmp = metaPath(job.id) + '.tmp';
    await writeFile(tmp, JSON.stringify(job));
    await rename(tmp, metaPath(job.id)); // the .json appearing is the commit point
  }

  async function list(): Promise<OutboxJob[]> {
    let names: string[] = [];
    try { names = await readdir(dir); } catch { return []; }
    const jobs: OutboxJob[] = [];
    for (const n of names) {
      if (!n.endsWith('.json')) continue;
      try { jobs.push(JSON.parse(await readFile(join(dir, n), 'utf8'))); }
      catch { await rm(join(dir, n), { force: true }); } // half-written metadata
    }
    return jobs.sort((a, b) => a.receivedAt - b.receivedAt);
  }

  /** Make room for `incoming` bytes by dropping the oldest queued files. */
  async function makeRoom(incoming: number): Promise<boolean> {
    if (incoming > maxBytes) return false;
    const jobs = await list();
    const sizes = await Promise.all(jobs.map((j) => stat(binPath(j.id)).then((s) => s.size).catch(() => 0)));
    let total = sizes.reduce((a, b) => a + b, 0);
    for (let i = 0; total + incoming > maxBytes && i < jobs.length; i++) {
      log.error(`${tag(jobs[i])} outbox full: dropping the oldest queued file`);
      await remove(jobs[i].id);
      dropped(jobs[i]);
      total -= sizes[i];
    }
    return true;
  }

  async function spool(job: OutboxJob, buffer: Buffer): Promise<boolean> {
    await mkdir(dir, { recursive: true });
    if (!(await makeRoom(buffer.length))) return false;
    await writeFile(binPath(job.id), buffer);
    await writeMeta(job);
    return true;
  }

  /** Upload now; on a retryable failure keep the file for the drain loop. Never throws. */
  async function deliver(input: Omit<OutboxJob, 'attempts' | 'nextAt'>, buffer: Buffer): Promise<DeliverResult> {
    const job: OutboxJob = { ...input, id: safeId(input.id), attempts: 1, nextAt: 0 };
    try {
      await upload(job, buffer);
      return 'sent';
    } catch (e: any) {
      if (!isRetryable(e)) {
        log.error(`${tag(job)} hub refused the file (HTTP ${e?.status}); not retried`);
        return 'dropped';
      }
      job.lastStatus = e?.status ?? null;
      job.nextAt = now() + backoffMs(1);
      try {
        if (!(await spool(job, buffer))) {
          log.error(`${tag(job)} file larger than the outbox; dropped`);
          return 'dropped';
        }
      } catch (w: any) {
        log.error(`${tag(job)} could not queue file: ${w?.message}`);
        return 'dropped';
      }
      log.warn(`${tag(job)} hub upload failed (${e?.status ? `HTTP ${e.status}` : 'no response'}); queued for retry`);
      return 'queued';
    }
  }

  async function drainOnce(): Promise<void> {
    for (const job of await list()) {
      if (now() - job.receivedAt > maxAgeMs) {
        log.error(`${tag(job)} not accepted by the hub for ${Math.round(maxAgeMs / 86_400_000)} days; dropped`);
        await remove(job.id);
        dropped(job);
        continue;
      }
      if (job.nextAt > now()) continue;
      let buffer: Buffer;
      try { buffer = await readFile(binPath(job.id)); } catch { await remove(job.id); dropped(job); continue; }
      try {
        await upload(job, buffer);
        await remove(job.id);
        log.log(`${tag(job)} delivered after ${job.attempts} failed attempt(s)`);
      } catch (e: any) {
        if (!isRetryable(e)) {
          log.error(`${tag(job)} hub refused the file (HTTP ${e?.status}); dropped`);
          await remove(job.id);
          dropped(job);
          continue;
        }
        job.attempts += 1;
        job.lastStatus = e?.status ?? null;
        job.nextAt = now() + backoffMs(job.attempts);
        await writeMeta(job);
        // Hub unreachable: the rest would wait for the same timeout. Try again next round.
        if (!e?.status) return;
      }
    }
  }

  /** One drain pass at a time. */
  function drain(): Promise<void> {
    if (!draining) draining = drainOnce().catch((e) => log.error(`[Outbox] drain failed: ${e?.message}`)).finally(() => { draining = null; });
    return draining;
  }

  function start(intervalMs = 30_000) {
    if (timer) return;
    void drain();
    timer = setInterval(() => void drain(), intervalMs);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { deliver, drain, start, stop, list };
}

export type Outbox = ReturnType<typeof createOutbox>;
