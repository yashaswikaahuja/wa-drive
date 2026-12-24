/**
 * Photo & Print: the existing tools (Photo Editor, Print Doc, PDF tools, Scan, Aadhaar print) as
 * one page of big buttons. A document sent from a customer arrives preselected (?doc=).
 */
import { useSearchParams, Link } from 'react-router-dom';
import { Camera, FilePdf, IdentificationCard, Printer, Scan } from '@phosphor-icons/react';
import { useDemo } from '../store';
import { DocArt, docLabel } from '../ui';

const TOOLS = [
  { id: 'photo', label: 'Passport photo', sub: 'Crop, white background, size for a form', icon: Camera },
  { id: 'print', label: 'Print a document', sub: 'A4 page, fit to paper, both sides', icon: Printer },
  { id: 'aadhaar', label: 'Aadhaar print', sub: 'Front and back on one card', icon: IdentificationCard },
  { id: 'pdf', label: 'PDF tools', sub: 'Merge, split, compress, resize', icon: FilePdf },
  { id: 'scan', label: 'Scan to PDF', sub: 'Phone camera to a clean PDF', icon: Scan },
];

export default function ToolsPage() {
  const [params, setParams] = useSearchParams();
  const docId = params.get('doc');
  const found = useDemo((s) => {
    for (const c of s.customers) { const d = c.docs.find((x) => x.id === docId); if (d) return { c, d }; }
    return null;
  });
  const tool = params.get('tool');

  return (
    <div className="ui-page">
      <h1 className="ui-title text-[24px]">Photo &amp; Print</h1>
      <p className="text-[13px] ui-muted mb-4">The same tools as today, in one place.</p>
      {found && (
        <div className="ui-card p-3 mb-4 flex items-center gap-3">
          <span className="w-20 shrink-0 rounded-lg overflow-hidden border" style={{ borderColor: 'hsl(var(--pt-border))' }}><DocArt kind={found.d.kind} small /></span>
          <div className="flex-1 min-w-0">
            <p className="text-[14px] font-semibold truncate">{docLabel(found.d.kind)} · {found.c.name}</p>
            <p className="text-[12px] ui-muted">Opens in the tool you pick</p>
          </div>
          <Link to={`/demo/c/${found.c.id}`} className="ui-btn sm">Back to customer</Link>
        </div>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {TOOLS.map((t) => (
          <li key={t.id}>
            <button type="button" className="ui-card w-full text-left p-4 flex items-start gap-3 hover:border-[hsl(var(--ink)/0.25)]"
              style={tool === t.id ? { borderColor: 'hsl(var(--marigold))', boxShadow: '0 0 0 2px hsl(var(--marigold) / 0.35)' } : undefined}
              onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.set('tool', t.id); return n; }, { replace: true })}>
              <span className="ui-avatar" aria-hidden><t.icon size={22} /></span>
              <span><span className="block text-[15px] font-semibold">{t.label}</span><span className="block text-[13px] ui-muted">{t.sub}</span></span>
            </button>
          </li>
        ))}
      </ul>
      {tool && <p className="text-[13px] ui-muted mt-4">In the real app this opens the existing {TOOLS.find((t) => t.id === tool)?.label} screen (no change to the tools themselves).</p>}
    </div>
  );
}
