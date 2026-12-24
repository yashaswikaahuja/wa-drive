/**
 * Sort files: one file at a time, large, with two questions: what is it, and whose is it.
 * Answering both moves to the next file. This replaces tagging and moving files one menu at a time.
 */
import { useEffect, useMemo, useState } from 'react';
import { Plus } from '@phosphor-icons/react';
import { DOC_KINDS, type DocKind } from '../data';
import { ago, familyOf } from '../model';
import { useDemo } from '../store';
import { Dialog, DocArt, docLabel } from '../ui';
import { PersonPicker } from '../shared/PersonPicker';

export function SortDialog({ phone, open, onClose }: { phone: string; open: boolean; onClose: () => void }) {
  const docs = useDemo((s) => s.docs);
  const persons = useDemo((s) => s.persons);
  const setKind = useDemo((s) => s.setKind);
  const fileTo = useDemo((s) => s.fileTo);
  const toast = useDemo((s) => s.toast);
  // The files to sort are fixed when the dialog opens, so a sorted file does not jump away under the click.
  const [queue, setQueue] = useState<string[]>([]);
  const [i, setI] = useState(0);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (!open) return;
    setQueue(docs.filter((d) => d.phone === phone && (d.kind === 'unknown' || !d.personId)).sort((a, b) => b.at - a.at).map((d) => d.id));
    setI(0);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const doc = docs.find((d) => d.id === queue[i]);
  const family = familyOf(persons, phone);
  const done = useMemo(() => queue.filter((id) => { const d = docs.find((x) => x.id === id); return d && d.kind !== 'unknown' && d.personId; }).length, [queue, docs]);

  const next = () => {
    if (i + 1 < queue.length) setI(i + 1);
    else { toast(`Sorted ${done + 1} of ${queue.length} files`); onClose(); }
  };
  const pickKind = (k: DocKind) => { if (!doc) return; setKind([doc.id], k); if (doc.personId) setTimeout(next, 150); };
  const pickPerson = (pid: string) => { if (!doc) return; fileTo([doc.id], pid); if (doc.kind !== 'unknown') setTimeout(next, 150); };

  return (
    <>
      <Dialog open={open && !adding} onClose={onClose} wide
        title={queue.length ? `Sort files · ${Math.min(i + 1, queue.length)} of ${queue.length}` : 'Nothing to sort'}
        description={queue.length ? 'Pick what it is and whose it is. The next file opens by itself.' : 'Every file here has a type and a person.'}
        footer={queue.length > 0 && (
          <>
            <button type="button" className="ui-btn" disabled={i === 0} onClick={() => setI(i - 1)}>Back</button>
            <button type="button" className="ui-btn" onClick={next}>{i + 1 < queue.length ? 'Skip' : 'Finish'}</button>
          </>
        )}>
        {doc && (
          <div className="grid gap-4 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
            <div>
              <div className="rounded-xl overflow-hidden border" style={{ borderColor: 'hsl(var(--pt-border))' }}><DocArt kind={doc.kind} /></div>
              <p className="text-[12px] ui-muted mt-1">Received {ago(doc.at)}</p>
            </div>
            <div className="space-y-4">
              <div>
                <h3 className="text-[14px] font-semibold mb-1.5">1. What is it?</h3>
                <div className="ui-chips flex-wrap" role="group" aria-label="Document type">
                  {DOC_KINDS.map((k) => <button key={k} type="button" className="ui-chip" aria-pressed={doc.kind === k} onClick={() => pickKind(k)}>{docLabel(k)}</button>)}
                </div>
              </div>
              <div>
                <h3 className="text-[14px] font-semibold mb-1.5">2. Whose is it?</h3>
                <div className="ui-chips flex-wrap" role="group" aria-label="Person">
                  {family.map((p) => <button key={p.id} type="button" className="ui-chip" aria-pressed={doc.personId === p.id} onClick={() => pickPerson(p.id)}>{p.name} <span className="n">{p.relation}</span></button>)}
                  <button type="button" className="ui-chip" onClick={() => setAdding(true)}><Plus size={14} aria-hidden /> New person</button>
                </div>
              </div>
            </div>
          </div>
        )}
      </Dialog>
      <PersonPicker open={adding} phone={phone} startNew title="Someone new on this phone"
        onClose={() => setAdding(false)} onPick={(pid) => { setAdding(false); if (pid) pickPerson(pid); }} />
    </>
  );
}
