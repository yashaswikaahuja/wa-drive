/**
 * Photo & Print: the existing tools, unchanged inside (Photo Editor, Print Doc, PDF Tool with Scan,
 * Merge, Split, Compress and Aadhaar layout). Opened from a document (?doc=) or a form (?form=)
 * the file or the size rule comes along, and "Back" returns there. Walk-ins use them with no customer.
 */
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Camera, FilePdf, IdentificationCard, Printer, Scan } from '@phosphor-icons/react';
import { FORMS } from '../data';
import { useDemo } from '../store';
import { DocArt, docLabel } from '../ui';

const TOOLS = [
  { id: 'photo', label: 'Photo Editor', hi: 'फोटो', sub: 'Background, frame, exam presets (Bihar RTPS, SSC, Passport, PAN), signature, print sheet', icon: Camera },
  { id: 'print', label: 'Print Doc', hi: 'प्रिंट', sub: 'A4 or 4×6, crop, clean, whiteout, text, copies, 1 / 2 / 4 per sheet', icon: Printer },
  { id: 'aadhaar', label: 'Aadhaar print', hi: 'आधार', sub: 'Front and back on one A4 page', icon: IdentificationCard },
  { id: 'scan', label: 'Scan to PDF', hi: 'स्कैन', sub: 'Camera, files, Drive or latest WhatsApp; straighten and clean pages', icon: Scan },
  { id: 'pdf', label: 'PDF Tool', hi: 'पीडीएफ', sub: 'Merge, split, compress, resize, organize; save to the customer', icon: FilePdf },
];

export default function ToolsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const doc = useDemo((s) => s.docs.find((d) => d.id === params.get('doc')));
  const owner = useDemo((s) => s.persons.find((p) => p.id === (doc?.personId || params.get('person'))));
  const form = FORMS.find((f) => f.id === params.get('form'));
  const tool = params.get('tool');
  const pick = (id: string) => setParams((p) => { const n = new URLSearchParams(p); n.set('tool', id); return n; }, { replace: true });

  return (
    <div className="ui-page">
      {(doc || form) && <button type="button" className="ui-btn sm ghost -ml-2 mb-2" onClick={() => navigate(-1)}><ArrowLeft size={14} aria-hidden /> Back</button>}
      <h1 className="ui-title text-[24px]">Photo &amp; Print</h1>
      <p className="text-[13px] ui-muted mb-4">The same tools as today. Use them for a customer or for any walk-in.</p>
      {(doc || form) && (
        <div className="ui-card p-3 mb-4 flex items-center gap-3">
          {doc && <span className="w-20 shrink-0 rounded-lg overflow-hidden border" style={{ borderColor: 'hsl(var(--pt-border))' }}><DocArt kind={doc.kind} small /></span>}
          <div className="flex-1 min-w-0">
            <p className="text-[14px] font-semibold truncate">{doc ? docLabel(doc.kind) : `${form!.short} photo`}{owner ? ` · ${owner.name}` : ''}</p>
            <p className="text-[12.5px] ui-muted">{form ? `Size rule loaded: ${form.photo || '—'}${form.signature ? `; signature ${form.signature}` : ''}` : 'Opens in the tool you pick. Saving puts the result in their folder.'}</p>
          </div>
          {owner && <Link to={`/demo/c/${owner.id}`} className="ui-btn sm">Customer</Link>}
        </div>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {TOOLS.map((t) => (
          <li key={t.id}>
            <button type="button" className="ui-card w-full h-full text-left p-4 flex items-start gap-3 hover:border-[hsl(var(--ink)/0.25)]"
              style={tool === t.id ? { borderColor: 'hsl(var(--marigold))', boxShadow: '0 0 0 2px hsl(var(--marigold) / 0.35)' } : undefined} onClick={() => pick(t.id)}>
              <span className="ui-avatar" aria-hidden><t.icon size={22} /></span>
              <span><span className="block text-[15px] font-semibold">{t.label} <span className="ui-muted font-normal text-[13px]">{t.hi}</span></span><span className="block text-[13px] ui-muted mt-0.5">{t.sub}</span></span>
            </button>
          </li>
        ))}
      </ul>
      {tool && <p className="text-[13px] ui-muted mt-4">In the real app this opens the existing {TOOLS.find((t) => t.id === tool)?.label} screen. Its inside does not change in this redesign.</p>}
    </div>
  );
}
