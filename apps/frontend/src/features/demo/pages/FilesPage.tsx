/** All files: every document of every customer in one searchable list, for finding an old file fast. */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { DOC_KINDS, DOC_LABEL, type DocKind } from '../data';
import { ago, useDemo } from '../store';
import { DocArt } from '../ui';

export default function FilesPage() {
  const customers = useDemo((s) => s.customers);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<DocKind | 'all'>('all');
  const rows = useMemo(() => customers.flatMap((c) => c.docs.map((d) => ({ c, d })))
    .filter(({ c, d }) => (kind === 'all' || d.kind === kind) && (!q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()) || DOC_LABEL[d.kind].toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => b.d.at - a.d.at), [customers, q, kind]);

  return (
    <div className="ui-page">
      <h1 className="ui-title text-[24px]">All files</h1>
      <p className="text-[13px] ui-muted mb-4">Every document, newest first. Open one to go to its customer.</p>
      <input className="ui-input max-w-xl mb-3" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Customer name or document type" aria-label="Search files" />
      <div className="ui-chips mb-4" role="group" aria-label="Type">
        <button type="button" className="ui-chip" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>All</button>
        {DOC_KINDS.map((k) => <button key={k} type="button" className="ui-chip" aria-pressed={kind === k} onClick={() => setKind(kind === k ? 'all' : k)}>{DOC_LABEL[k]}</button>)}
      </div>
      <ul className="ui-card overflow-hidden ui-list">
        {rows.map(({ c, d }) => (
          <li key={d.id}>
            <Link to={`/demo/c/${c.id}?tab=docs`} className="ui-row">
              <span className="w-16 shrink-0 rounded-lg overflow-hidden border" style={{ borderColor: 'hsl(var(--pt-border))' }}><DocArt kind={d.kind} small /></span>
              <span className="flex-1 min-w-0">
                <span className="block text-[14px] font-semibold truncate">{DOC_LABEL[d.kind]}</span>
                <span className="block text-[12px] ui-muted truncate">{c.name} · {ago(d.at)}</span>
              </span>
            </Link>
          </li>
        ))}
        {rows.length === 0 && <li className="p-6 text-center text-[14px] ui-muted">No file matches.</li>}
      </ul>
    </div>
  );
}
