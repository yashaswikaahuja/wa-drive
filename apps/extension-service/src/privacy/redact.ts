/**
 * Value redaction at the edges where customer values leave the fill path (#466 F30, F55, S20).
 *
 * maskValue      - "XXXXXXXX0106" / "R******": for MCP results; the agent only needs to know
 *                  whether a box took a value and roughly which one.
 * shapeOf        - "99/99/9999" / "Aaaaa Aaaaa": for stored fill sessions; keeps the format, so
 *                  a date-format or length mismatch stays debuggable, but no character survives.
 * redactRecords  - applies one of them to plannedValue, actualValue, value and typedValue of
 *                  every record, leaves everything else untouched.
 */

const VALUE_KEYS = ['plannedValue', 'actualValue', 'value', 'typedValue', 'planned', 'actual'];

export function maskValue(v: unknown): string {
  const s = String(v == null ? '' : v);
  if (!s) return '';
  const c = s.replace(/[\s\-./]/g, '');
  if (/^\d{6,}$/.test(c)) return 'X'.repeat(c.length - 4) + c.slice(-4);
  if (s.length <= 2) return '*'.repeat(s.length);
  return s[0] + '*'.repeat(Math.min(6, s.length - 1));
}

export function shapeOf(v: unknown): string {
  const s = String(v == null ? '' : v);
  if (!s) return '';
  return s.slice(0, 120).replace(/[0-9]/g, '9').replace(/[A-Z]/g, 'A').replace(/[a-z]/g, 'a').replace(/[^\s9Aa\-./:,@()_+#&]/g, '*');
}

export function redactRecords<T>(records: T, fn: (v: unknown) => string): T {
  if (!Array.isArray(records)) return records;
  return records.map((r: any) => {
    if (!r || typeof r !== 'object') return r;
    const out: any = { ...r };
    for (const k of VALUE_KEYS) {
      if (out[k] != null && typeof out[k] !== 'object' && typeof out[k] !== 'boolean') out[k] = fn(out[k]);
    }
    return out;
  }) as any;
}

/** Redact the records of a browser-task payload ({ result: { records } } or { records }). */
export function redactTaskPayload(payload: any, fn: (v: unknown) => string = maskValue): any {
  if (!payload || typeof payload !== 'object') return payload;
  const out: any = { ...payload };
  if (Array.isArray(out.records)) out.records = redactRecords(out.records, fn);
  if (out.result && typeof out.result === 'object') {
    out.result = { ...out.result };
    if (Array.isArray(out.result.records)) out.result.records = redactRecords(out.result.records, fn);
    if (Array.isArray(out.result.fields)) out.result.fields = redactRecords(out.result.fields, fn);
  }
  return out;
}

const VALUE_TASKS = new Set(['fill', 'fill_form']);

/**
 * Wrap a browser-task runner so fill and fill_form payloads come back masked. Used at the MCP
 * route only: the server pipeline calls the runner directly because it needs the read-back values.
 */
export function redactingRun<R extends { status: number; payload: any }>(run: (workspaceId: string, body: any) => Promise<R>) {
  return async (workspaceId: string, body: any): Promise<R> => {
    const out = await run(workspaceId, body);
    if (!out || !body || !VALUE_TASKS.has(String(body.task))) return out;
    return { ...out, payload: redactTaskPayload(out.payload, maskValue) };
  };
}