/**
 * Documents as a grid of tiles, newest first, grouped by day. Tick to select, tap to open.
 * The selection bar sets the type, files to a person, reads details or prints, for many at once.
 * "Read details" on unsorted files first asks who they belong to (as the real Build Profile does).
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Printer, Tag, TextAa, UserSwitch } from '@phosphor-icons/react';
import type { Doc } from '../data';
import { ago, dayLabel, isImageOnly } from '../model';
import { useDemo } from '../store';
import { DocArt, docLabel } from '../ui';
import { DocViewer, TypePicker } from './DocDialogs';
import { PersonPicker } from './PersonPicker';
import { ReviewDialog } from './ReviewDialog';

export function DocGrid({ docs, phone, showOwner = true, empty }: { docs: Doc[]; phone?: string; showOwner?: boolean; empty?: string }) {
  const persons = useDemo((s) => s.persons);
  const fileTo = useDemo((s) => s.fileTo);
  const toast = useDemo((s) => s.toast);
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState<Doc | null>(null);
  const [typing, setTyping] = useState<string[] | null>(null);
  const [filing, setFiling] = useState<{ ids: string[]; thenRead: boolean } | null>(null);
  const [reading, setReading] = useState<{ personId: string; ids: string[] } | null>(null);

  const groups = useMemo(() => {
    const g: { day: string; items: Doc[] }[] = [];
    [...docs].sort((a, b) => b.at - a.at).forEach((d) => {
      const day = dayLabel(d.at);
      const last = g[g.length - 1];
      if (last?.day === day) last.items.push(d); else g.push({ day, items: [d] });
    });
    return g;
  }, [docs]);

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const byId = (ids: string[]) => docs.filter((d) => ids.includes(d.id));
  const startRead = (ids: string[]) => {
    const list = byId(ids).filter((d) => !isImageOnly(d));
    if (list.some((d) => d.kind === 'unknown')) { setTyping(list.filter((d) => d.kind === 'unknown').map((d) => d.id)); toast('Set the type first, then read details'); return; }
    const owners = [...new Set(list.map((d) => d.personId))];
    if (owners.length === 1 && owners[0]) setReading({ personId: owners[0], ids: list.map((d) => d.id) });
    else setFiling({ ids: list.map((d) => d.id), thenRead: true });
  };

  if (docs.length === 0) return <div className="ui-card p-6 text-center text-[14px] ui-muted">{empty || 'No documents here.'}</div>;

  const sel = byId(selected);
  return (
    <section aria-label="Documents">
      {groups.map((g) => (
        <div key={g.day} className="mb-4">
          <h3 className="ui-eyebrow mb-2">{g.day}</h3>
          <ul className="docs">
            {g.items.map((d) => {
              const isSel = selected.includes(d.id);
              const owner = persons.find((p) => p.id === d.personId);
              return (
                <li key={d.id} className="doc" data-selected={isSel}>
                  <button type="button" className="block w-full text-left" onClick={() => (selected.length ? toggle(d.id) : setOpen(d))} aria-label={`Open ${docLabel(d.kind)}`}>
                    <DocArt kind={d.kind} />
                  </button>
                  <button type="button" className="doc-check" role="checkbox" aria-checked={isSel} aria-label={`Select ${docLabel(d.kind)}`} onClick={() => toggle(d.id)}>
                    <Check size={14} weight="bold" aria-hidden />
                  </button>
                  {d.unseen && <span className="doc-new ui-badge new">New</span>}
                  <div className="px-3 py-2">
                    <p className={`text-[13.5px] font-semibold truncate ${d.kind === 'unknown' ? 'ui-warn' : ''}`}>{docLabel(d.kind)}</p>
                    <p className="text-[12px] ui-muted truncate">
                      {showOwner ? (owner ? owner.name : 'Unsorted') : d.kind === 'unknown' ? 'Tap to set type' : isImageOnly(d) ? 'For forms' : d.read ? 'Details saved' : 'Not read yet'} · {ago(d.at)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {selected.length > 0 && (
        <div className="ui-selbar" role="toolbar" aria-label="Selected documents">
          <span className="text-[14px] font-semibold px-1 whitespace-nowrap">{selected.length} selected</span>
          <button type="button" className="ui-btn sm" onClick={() => setTyping(selected)}><Tag size={14} aria-hidden /> Type</button>
          <button type="button" className="ui-btn sm" onClick={() => setFiling({ ids: selected, thenRead: false })}><UserSwitch size={14} aria-hidden /> File to</button>
          {sel.some((d) => !isImageOnly(d)) && <button type="button" className="ui-btn sm primary" onClick={() => startRead(selected)}><TextAa size={14} aria-hidden /> Read details</button>}
          <button type="button" className="ui-btn sm" onClick={() => navigate(`/demo/tools?tool=print&doc=${selected[0]}`)}><Printer size={14} aria-hidden /> Print</button>
          <button type="button" className="ui-btn sm ghost" style={{ color: '#fff' }} onClick={() => setSelected([])}>Clear</button>
        </div>
      )}

      <DocViewer doc={open} onClose={() => setOpen(null)}
        onRead={(d) => { setOpen(null); startRead([d.id]); }}
        onType={(d) => { setOpen(null); setTyping([d.id]); }}
        onFile={(d) => { setOpen(null); setFiling({ ids: [d.id], thenRead: false }); }} />
      <TypePicker ids={typing} onClose={() => setTyping(null)} />
      <PersonPicker open={!!filing} phone={phone || docs.find((d) => d.id === filing?.ids[0])?.phone || ''} allowUnsorted={!filing?.thenRead}
        title={filing?.thenRead ? 'Whose details are these?' : `File ${filing?.ids.length === 1 ? 'this document' : `${filing?.ids.length} documents`} to…`}
        onClose={() => setFiling(null)}
        onPick={(pid) => {
          if (!filing) return;
          fileTo(filing.ids, pid);
          if (filing.thenRead && pid) setReading({ personId: pid, ids: filing.ids });
          else toast(pid ? `Filed to ${persons.find((p) => p.id === pid)?.name || 'the new person'}` : 'Moved to Unsorted');
          setFiling(null);
          setSelected([]);
        }} />
      <ReviewDialog personId={reading?.personId ?? null} docIds={reading?.ids ?? null} onClose={() => { setReading(null); setSelected([]); }} />
    </section>
  );
}
