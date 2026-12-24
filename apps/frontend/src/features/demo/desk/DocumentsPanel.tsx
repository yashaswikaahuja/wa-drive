/**
 * The customer's documents as they arrived on WhatsApp (newest first). Tick to select, tap to open.
 * Selected documents can be read into the profile in one go. A document without a type asks for one.
 */
import { useState } from 'react';
import { Check, Tag } from '@phosphor-icons/react';
import type { Customer, Doc } from '../data';
import { ago } from '../store';
import { DocArt, docLabel } from '../ui';
import { DocViewer, TypePicker } from './DocViewer';
import { ReviewDialog } from './ReviewDialog';

export function DocumentsPanel({ customer: c }: { customer: Customer }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState<Doc | null>(null);
  const [typing, setTyping] = useState<Doc | null>(null);
  const [reading, setReading] = useState<string[] | null>(null);
  const docs = [...c.docs].sort((a, b) => b.at - a.at);
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const selectedDocs = docs.filter((d) => selected.includes(d.id));
  const untyped = selectedDocs.filter((d) => d.kind === 'unknown');

  if (docs.length === 0) {
    return (
      <div className="ui-card p-6 text-center">
        <p className="text-[15px] font-semibold">No documents yet</p>
        <p className="text-[13px] ui-muted mt-1">Ask the customer on WhatsApp, or upload a photo.</p>
      </div>
    );
  }

  return (
    <section aria-label="Documents">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 className="ui-eyebrow">Documents · {docs.length}</h3>
        {selected.length > 0
          ? <button type="button" className="ui-btn sm ghost" onClick={() => setSelected([])}>Clear selection</button>
          : <span className="text-[12px] ui-muted hidden sm:inline">Tick documents to read them together</span>}
      </div>
      <ul className="docs">
        {docs.map((d) => {
          const isSel = selected.includes(d.id);
          return (
            <li key={d.id} className="doc" data-selected={isSel}>
              <button type="button" className="block w-full text-left" onClick={() => setOpen(d)} aria-label={`Open ${docLabel(d.kind)}`}>
                <DocArt kind={d.kind} />
              </button>
              <button type="button" className="doc-check" role="checkbox" aria-checked={isSel} aria-label={`Select ${docLabel(d.kind)}`} onClick={() => toggle(d.id)}>
                <Check size={14} weight="bold" aria-hidden />
              </button>
              {d.unseen && <span className="doc-new ui-badge new">New</span>}
              <div className="px-3 py-2">
                <p className="text-[13.5px] font-semibold truncate">{docLabel(d.kind)}</p>
                <p className="text-[12px] ui-muted truncate">
                  {d.kind === 'unknown' ? 'Type not set' : ['photo', 'signature'].includes(d.kind) ? 'For forms' : d.read ? 'Details saved' : 'Not read yet'} · {ago(d.at)}
                </p>
                {d.kind === 'unknown' && (
                  <button type="button" className="ui-btn sm mt-2 w-full" onClick={() => setTyping(d)}><Tag size={14} aria-hidden /> Set type</button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {selected.length > 0 && (
        <div className="sticky bottom-3 mt-4 z-10 flex items-center gap-2 rounded-full px-3 py-2 mx-auto w-fit max-w-full" style={{ background: 'hsl(var(--chrome))', color: '#fff', boxShadow: 'var(--shadow-lift)' }}>
          <span className="text-[14px] font-semibold px-1 whitespace-nowrap">{selected.length} selected</span>
          {untyped.length > 0
            ? <button type="button" className="ui-btn sm" onClick={() => setTyping(untyped[0])}><Tag size={14} aria-hidden /> Set type first</button>
            : <button type="button" className="ui-btn sm primary" onClick={() => setReading(selected)}>Read details</button>}
        </div>
      )}

      <DocViewer customer={c} doc={open} onClose={() => setOpen(null)} onRead={(id) => { setOpen(null); setReading([id]); }} onType={(d) => { setOpen(null); setTyping(d); }} />
      <TypePicker customer={c} doc={typing} onClose={() => setTyping(null)} />
      <ReviewDialog customer={c} docIds={reading} onClose={() => { setReading(null); setSelected([]); }} />
    </section>
  );
}
