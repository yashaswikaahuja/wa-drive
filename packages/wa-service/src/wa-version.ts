/**
 * The WhatsApp Web client version sent on connect.
 *
 * WhatsApp closes a connection from a client it considers too old with status 405, on every
 * attempt. Baileys' fetchLatestBaileysVersion() reads a file in the Baileys repo that now
 * returns 404, and on any failure it returns the version bundled with the installed Baileys
 * (isLatest false) without throwing. That stale version took every session down (Dec 2026).
 *
 * Order: WA_WEB_VERSION env override, then web.whatsapp.com (what WhatsApp expects now), then
 * the Baileys repo, then the last version that worked, then Baileys' bundled default.
 */

export type WaVersion = [number, number, number];
type FetchResult = { version: WaVersion; isLatest: boolean; error?: unknown };
export type VersionFetcher = () => Promise<FetchResult>;

/** A fetched version is reused this long, so 14 sessions reconnecting share one request. */
export const VERSION_TTL_MS = 60 * 60_000;
/** After a 405, fetch again no sooner than this (all sessions fail at once). */
export const REFRESH_MIN_GAP_MS = 60_000;

/** "2.3000.1057588976" -> [2, 3000, 1057588976]; anything else -> null. */
export function parseVersion(raw: string | undefined | null): WaVersion | null {
  const m = String(raw ?? '').trim().match(/^(\d+)[.,](\d+)[.,](\d+)$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function createVersionResolver(opts: {
  sources: { name: string; fetch: VersionFetcher }[];
  override?: string;
  now?: () => number;
  log?: (line: string) => void;
}) {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((line: string) => console.log(line));
  const override = parseVersion(opts.override);
  if (opts.override && !override) log(`[WA] WA_WEB_VERSION ignored: expected like 2.3000.1057588976`);
  let cached: { version: WaVersion; at: number } | null = null;
  let lastGood: WaVersion | null = null;
  let lastRefreshAt = -Infinity;
  let inFlight: Promise<WaVersion | undefined> | null = null;

  async function fetchFresh(): Promise<WaVersion | undefined> {
    for (const s of opts.sources) {
      try {
        const r = await s.fetch();
        if (r?.isLatest && parseVersion(r.version?.join('.'))) {
          if (!lastGood || lastGood.join('.') !== r.version.join('.')) {
            log(`[WA] WhatsApp Web version ${r.version.join('.')} (from ${s.name})`);
          }
          lastGood = r.version;
          cached = { version: r.version, at: now() };
          return r.version;
        }
        const why = (r?.error as any)?.message || 'not latest';
        log(`[WA] version source ${s.name} failed: ${String(why).slice(0, 120)}`);
      } catch (e) {
        log(`[WA] version source ${s.name} failed: ${String((e as any)?.message || e).slice(0, 120)}`);
      }
    }
    if (lastGood) {
      log(`[WA] all version sources failed; reusing ${lastGood.join('.')}`);
      return lastGood;
    }
    log(`[WA] all version sources failed; using the version bundled with Baileys (may be rejected with 405)`);
    return undefined;
  }

  return {
    /** The version to pass to makeWASocket; undefined means "let Baileys use its default". */
    async get(): Promise<WaVersion | undefined> {
      if (override) return override;
      if (cached && now() - cached.at < VERSION_TTL_MS) return cached.version;
      if (!inFlight) {
        lastRefreshAt = now();
        inFlight = fetchFresh().finally(() => { inFlight = null; });
      }
      return inFlight;
    },
    /** WhatsApp rejected the version (405): fetch again on the next connect, throttled. */
    markRejected(): void {
      if (override) return;
      if (now() - lastRefreshAt < REFRESH_MIN_GAP_MS) return;
      cached = null;
    },
  };
}
