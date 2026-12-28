import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * PDF → JPEG pages with poppler's `pdftoppm`, without blocking the event loop.
 *
 * The old code used `execSync`, so every PDF a cafe sent froze the whole hub (all cafes, sockets,
 * health checks) until pdftoppm finished, with no time limit. Here the process runs async with a
 * timeout, arguments are passed as an array (no shell), each call gets its own temp directory,
 * and at most MAX_PARALLEL conversions run at once so a burst of PDFs cannot exhaust CPU/RAM.
 */

export const PDF_RENDER_TIMEOUT_MS = 30_000;
const MAX_PARALLEL = 2;

let running = 0;
const queue: Array<() => void> = [];

async function acquire(): Promise<void> {
  if (running < MAX_PARALLEL) { running++; return; }
  await new Promise<void>((resolve) => queue.push(resolve));
  running++;
}

function release(): void {
  running--;
  queue.shift()?.();
}

export interface RenderOptions {
  dpi?: number;
  maxPages?: number;
  timeoutMs?: number;
  /** Longest side of a rendered page in pixels (pdftoppm -scale-to): bounds a huge page, which at
   *  the dpi alone could be any size. Unset: the dpi decides. */
  maxPx?: number;
  /** Executable and leading args; tests swap in a fake renderer. */
  command?: { bin: string; prefixArgs?: string[] };
}

function run(bin: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, killSignal: 'SIGKILL', windowsHide: true }, (err, _stdout, stderr) => {
      if (!err) return resolve();
      if ((err as any).killed) return reject(new Error(`pdftoppm timed out after ${Math.round(timeoutMs / 1000)}s`));
      const detail = String(stderr || err.message).trim().split('\n')[0].slice(0, 200);
      reject(new Error(`pdftoppm failed: ${detail}`));
    });
  });
}

/** Rendered pages in page order. Throws on a failed or timed-out conversion. */
export async function renderPdfPages(buffer: Buffer, opts: RenderOptions = {}): Promise<Buffer[]> {
  const { dpi = 150, maxPages = 3, timeoutMs = PDF_RENDER_TIMEOUT_MS } = opts;
  const bin = opts.command?.bin ?? 'pdftoppm';
  const prefixArgs = opts.command?.prefixArgs ?? [];
  await acquire();
  const dir = await mkdtemp(join(tmpdir(), 'cc-pdf-'));
  try {
    const pdf = join(dir, 'in.pdf');
    await writeFile(pdf, buffer);
    const out = join(dir, 'page');
    const size = opts.maxPx ? ['-scale-to', String(Math.floor(opts.maxPx))] : ['-r', String(dpi)];
    await run(bin, [...prefixArgs, '-jpeg', ...size, '-f', '1', '-l', String(maxPages), pdf, out], timeoutMs);
    // pdftoppm writes page-1.jpg … or page-01.jpg when it zero-pads.
    const pages = (await readdir(dir))
      .map((f) => ({ f, n: Number(/^page-(\d+)\.jpg$/.exec(f)?.[1]) }))
      .filter((p) => Number.isInteger(p.n))
      .sort((a, b) => a.n - b.n)
      .slice(0, maxPages);
    return await Promise.all(pages.map((p) => readFile(join(dir, p.f))));
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    release();
  }
}
