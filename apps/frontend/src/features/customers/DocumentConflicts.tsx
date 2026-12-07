import { useEffect, useState } from 'react';
import { WarningCircle } from '@phosphor-icons/react';
import api from '../../shared/api';

/**
 * Roadmap 2.1: warn when a person's documents disagree on name, father's name, mother's name
 * or DOB, before the operator fills a form. Data: GET /customers/persons/:id/conflicts
 * (docs/contracts/person-document-conflicts.md).
 */

interface ConflictSource { documentId: string; documentType: string; label: string }
interface ConflictValue { value: string; sources: ConflictSource[] }
interface DocumentConflict { field: string; kind: 'differs' | 'order'; closeSpelling?: boolean; values: ConflictValue[] }

const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  father_name: "Father's name",
  mother_name: "Mother's name",
  dob: 'Date of birth',
};

/** After an upload, extraction runs in the background. The route reports `pending` (this
 * person's extraction jobs still running); keep re-checking while it is above 0, up to
 * RECHECK_FOR_MS. A server without `pending` gets RECHECK_FALLBACK checks. */
const RECHECK_FOR_MS = 15 * 60 * 1000;
const RECHECK_FALLBACK = 4;
const recheckDelay = (n: number) => (n < 2 ? 5000 : 10000);

export function DocumentConflicts({ personId, version, uploadCount = 0 }: { personId: string; version?: unknown; uploadCount?: number }) {
  const [conflicts, setConflicts] = useState<DocumentConflict[]>([]);
  // A failed lookup is not "documents agree": keep what was shown and say the check did not run.
  const [failed, setFailed] = useState(false);
  // Extraction outlasted the re-check window: say the new document is not compared yet.
  const [stillReading, setStillReading] = useState(false);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const started = Date.now();
    let rechecks = 0;
    const load = async () => {
      let pending: number | undefined;
      try {
        const r = await api.get(`/customers/persons/${personId}/conflicts`);
        if (!alive) return;
        if (Array.isArray(r.data?.conflicts)) {
          setConflicts(r.data.conflicts);
          setFailed(false);
          if (typeof r.data.pending === 'number') pending = r.data.pending;
        } else setFailed(true);
      } catch {
        if (!alive) return;
        setFailed(true);
      }
      if (pending === 0) setStillReading(false);
      if (uploadCount === 0) return;
      if (Date.now() - started > RECHECK_FOR_MS) {
        if (pending !== undefined && pending > 0) setStillReading(true);
        return;
      }
      // Always look twice after an upload: the job may not be visible on the first answer.
      const more = rechecks < 2 || (pending === undefined ? rechecks < RECHECK_FALLBACK : pending > 0);
      if (!more) return;
      timer = setTimeout(load, recheckDelay(rechecks));
      rechecks++;
    };
    load();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [personId, version, uploadCount]);

  const readingNote = stillReading ? (
    <p data-doc-conflicts-reading className="text-[11px] mb-2" style={{ color: 'hsl(var(--pt-muted))' }}>
      A new document is still being read, so it is not compared yet. Reload the page in a few minutes.
    </p>
  ) : null;
  if (failed && !conflicts.length) {
    return (
      <p data-doc-conflicts-unavailable className="text-[12px] mb-5 rounded-xl px-3 py-2"
        style={{ color: 'hsl(var(--pt-muted))', border: '1px dashed hsl(var(--pt-muted) / 0.5)' }}>
        Could not check whether this person's documents agree. Reload the page to try again.
      </p>
    );
  }
  if (!conflicts.length) return readingNote ? <div className="mb-5">{readingNote}</div> : null;
  return (
    <section
      data-doc-conflicts
      className="rounded-2xl p-4 sm:p-5 mb-5"
      style={{ background: 'hsl(var(--saffron) / 0.08)', border: '1px solid hsl(var(--saffron) / 0.45)' }}
    >
      <div className="flex items-center gap-2 mb-2">
        <WarningCircle size={18} weight="fill" style={{ color: 'hsl(var(--saffron))' }} />
        <h2 className="text-[13px] font-semibold" style={{ color: 'hsl(var(--ink))' }}>
          Documents disagree: check before filling
        </h2>
      </div>
      <p className="text-[12px] mb-3" style={{ color: 'hsl(var(--pt-muted))' }}>
        Portals reject a form when these details differ between documents. Confirm the right value with the customer.
      </p>
      {failed && (
        <p data-doc-conflicts-stale className="text-[11px] mb-2" style={{ color: 'hsl(var(--pt-muted))' }}>
          Could not refresh this check. The list below may be out of date.
        </p>
      )}
      {readingNote}
      <ul className="space-y-2.5">
        {conflicts.map((c) => (
          <li key={c.field + c.kind + c.values.map((v) => v.value).join('|')} data-conflict-field={c.field}>
            <p className="text-[12px] font-semibold" style={{ color: 'hsl(var(--ink))' }}>{FIELD_LABELS[c.field] || c.field}</p>
            <ul className="mt-1 space-y-0.5">
              {c.values.map((v) => (
                <li key={v.value} className="text-[12px] flex flex-wrap gap-x-1.5" style={{ color: 'hsl(var(--ink))' }}>
                  <span className="font-mono">{v.value}</span>
                  <span style={{ color: 'hsl(var(--pt-muted))' }}>· {v.sources.map((s) => s.label).join(', ')}</span>
                </li>
              ))}
            </ul>
            {c.kind === 'order' && (
              <p className="text-[11px] mt-1" style={{ color: 'hsl(var(--pt-muted))' }}>Same words in a different order.</p>
            )}
            {c.closeSpelling && (
              <p className="text-[11px] mt-1" style={{ color: 'hsl(var(--pt-muted))' }}>
                Only a letter or two apart. Check the document: it may be a reading error.
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
