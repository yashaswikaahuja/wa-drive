/**
 * Run trace (#466 S39): what the extractor sent, what went to the AI, what the AI answered,
 * and what went between the extension and the server, for the last runs of each workspace.
 *
 * A trace is opened around a pipeline run, a /semantic-map or /fill-plan call, or a WSS
 * fill_request / fill_session. Everything recorded inside it is kept in order and written to
 * `pipeline_traces` when the run ends. Typed or planned values and screenshots are replaced
 * by their length before anything is stored. The newest KEEP traces per workspace are kept.
 *
 * Read with: SELECT events FROM pipeline_traces WHERE workspace_id = ... ORDER BY id DESC LIMIT 1;
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { pool } from './db/db.js';
import { setAiTap } from '@cybercontrol/svc-ai-mapper';
import { scrub } from './trace-scrub.js';

export { scrub };

const KEEP = 20;
const MAX_EVENT_CHARS = 700_000;

type TraceEvent = { ms: number; step: string; data: any };
type Active = { workspaceId: string; kind: string; started: number; events: TraceEvent[]; host: string };

const store = new AsyncLocalStorage<Active>();

function asJson(text: any) {
  if (typeof text !== 'string') return text;
  try { return JSON.parse(text); } catch { return text; }
}

let ready: Promise<void> | null = null;
function ensureSchema() {
  if (ready) return ready;
  ready = pool.query(`
    CREATE TABLE IF NOT EXISTS pipeline_traces (
      id           bigserial   PRIMARY KEY,
      workspace_id uuid        NOT NULL,
      kind         text        NOT NULL,
      host         text        NOT NULL DEFAULT '',
      ms           integer     NOT NULL DEFAULT 0,
      events       jsonb       NOT NULL DEFAULT '[]'::jsonb,
      created_at   timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS pipeline_traces_ws_idx ON pipeline_traces (workspace_id, id DESC);
  `).then(() => undefined).catch((e: any) => { ready = null; throw e; });
  return ready;
}

async function flush(t: Active) {
  try {
    await ensureSchema();
    const events = t.events.map((e) => {
      const size = JSON.stringify(e.data === undefined ? null : e.data).length;
      return size > MAX_EVENT_CHARS ? { ...e, data: { truncated: true, chars: size } } : e;
    });
    await pool.query(
      'INSERT INTO pipeline_traces (workspace_id, kind, host, ms, events) VALUES ($1, $2, $3, $4, $5::jsonb)',
      [t.workspaceId, t.kind, t.host.slice(0, 120), Date.now() - t.started, JSON.stringify(events)],
    );
    await pool.query(
      'DELETE FROM pipeline_traces WHERE workspace_id = $1 AND id NOT IN (SELECT id FROM pipeline_traces WHERE workspace_id = $1 ORDER BY id DESC LIMIT $2)',
      [t.workspaceId, KEEP],
    );
  } catch (e: any) {
    console.warn('[trace] not saved:', e && e.message);
  }
}

/** Record one step of the active trace; does nothing outside a trace. */
export function traceEvent(step: string, data?: any) {
  const t = store.getStore();
  if (!t) return;
  try {
    const d = scrub(data);
    if (step === 'ext.request' && d && typeof d.url === 'string') {
      try { t.host = t.host || new URL(d.url).hostname; } catch { /* keep */ }
    }
    t.events.push({ ms: Date.now() - t.started, step, data: d });
  } catch { /* a trace never breaks a run */ }
}

export function traceHost(host: string) {
  const t = store.getStore();
  if (t && host && !t.host) t.host = host;
}

/** Run `fn` inside a new trace and save it when `fn` ends, also when it throws. */
export async function withTrace<T>(workspaceId: string, kind: string, fn: () => Promise<T>): Promise<T> {
  if (!workspaceId || store.getStore()) return fn();
  const t: Active = { workspaceId, kind, started: Date.now(), events: [], host: '' };
  try {
    return await store.run(t, fn);
  } catch (e: any) {
    t.events.push({ ms: Date.now() - t.started, step: 'error', data: String((e && e.message) || e).slice(0, 500) });
    throw e;
  } finally {
    await flush(t);
  }
}

/** A task runner that records each request to the extension and its answer. */
export function tracedTask<F extends (body: any) => Promise<any>>(task: F): F {
  return (async (body: any) => {
    const at = Date.now();
    traceEvent('ext.request', body);
    try {
      const out = await task(body);
      traceEvent('ext.response', { task: body && body.task, status: out && out.status, ms: Date.now() - at, payload: out && out.payload });
      return out;
    } catch (e: any) {
      traceEvent('ext.response', { task: body && body.task, error: String((e && e.message) || e).slice(0, 300), ms: Date.now() - at });
      throw e;
    }
  }) as F;
}

/** Express: record the request body and the JSON answer of this route in a trace. */
export function traceHttp(kind: string) {
  return (req: any, res: any, next: any) => {
    const ws = req.user && req.user.workspaceId;
    if (!ws) return next();
    withTrace(String(ws), kind, () => new Promise<void>((done) => {
      traceEvent('http.request', { path: req.originalUrl, body: req.body });
      const json = res.json.bind(res);
      res.json = (body: any) => { traceEvent('http.response', { status: res.statusCode, body }); return json(body); };
      res.on('close', () => done());
      next();
    })).catch(() => { /* trace only */ });
  };
}

// Every workspace AI call made inside a trace is recorded with its request and answer.
setAiTap((e) => {
  const r = e.response || {};
  traceEvent('ai', {
    maxTokens: e.maxTokens,
    system: e.systemPrompt,
    user: asJson(e.userPrompt),
    ok: !!r.ok,
    model: r.model || null,
    ms: r.latencyMs ?? null,
    tokensUsed: r.tokensUsed ?? null,
    finishReason: r.finishReason || null,
    error: r.error ? String(r.error).slice(0, 800) : null,
    answer: asJson(r.content),
  });
});
