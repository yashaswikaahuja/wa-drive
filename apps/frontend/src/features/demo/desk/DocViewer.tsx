/** One document opened large, with everything the operator can do to it, and the document type picker. */
import { useNavigate } from 'react-router-dom';
import { Camera, Printer, Tag, Trash, TextAa } from '@phosphor-icons/react';
import { DOC_KINDS, type Customer, type Doc } from '../data';
import { ago, useDemo } from '../store';
import { Dialog, DocArt, docLabel } from '../ui';

export function DocViewer({ customer: c, doc, onClose, onRead, onType }: {
  customer: Customer; doc: Doc | null; onClose: () => void; onRead: (id: string) => void; onType: (d: Doc) => void;
}) {
  const navigate = useNavigate();
  const removeDoc = useDemo((s) => s.removeDoc);
  const toast = useDemo((s) => s.toast);
  if (!doc) return <Dialog open={false} onClose={onClose} title="" />;
  const image = ['photo', 'signature'].includes(doc.kind);
  return (
    <Dialog open onClose={onClose} wide title={docLabel(doc.kind)} description={`${c.name} · received ${ago(doc.at)} on WhatsApp`}>
      <div className="rounded-xl overflow-hidden border" style={{ borderColor: 'hsl(var(--pt-border))' }}><DocArt kind={doc.kind} /></div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-4">
        {doc.kind === 'unknown'
          ? <button type="button" className="ui-btn primary" onClick={() => onType(doc)}><Tag size={16} aria-hidden /> Set type</button>
          : !image && <button type="button" className="ui-btn primary" onClick={() => onRead(doc.id)}><TextAa size={16} aria-hidden /> {doc.read ? 'Read again' : 'Read details'}</button>}
        <button type="button" className="ui-btn" onClick={() => { onClose(); navigate(`/demo/tools?tool=print&doc=${doc.id}`); }}><Printer size={16} aria-hidden /> Print</button>
        {image && <button type="button" className="ui-btn" onClick={() => { onClose(); navigate(`/demo/tools?tool=photo&doc=${doc.id}`); }}><Camera size={16} aria-hidden /> Fix photo size</button>}
        {doc.kind !== 'unknown' && <button type="button" className="ui-btn" onClick={() => onType(doc)}><Tag size={16} aria-hidden /> Change type</button>}
        <button type="button" className="ui-btn" style={{ color: 'hsl(var(--chaos))' }} onClick={() => { removeDoc(c.id, doc.id); onClose(); toast(`Deleted ${docLabel(doc.kind)}`); }}>
          <Trash size={16} aria-hidden /> Delete
        </button>
      </div>
    </Dialog>
  );
}

export function TypePicker({ customer: c, doc, onClose }: { customer: Customer; doc: Doc | null; onClose: () => void }) {
  const setKind = useDemo((s) => s.setKind);
  return (
    <Dialog open={!!doc} onClose={onClose} title="What is this document?" description="The type decides which details are read from it.">
      <div className="grid grid-cols-2 gap-2">
        {DOC_KINDS.map((k) => (
          <button key={k} type="button" className="ui-btn justify-start" aria-pressed={doc?.kind === k}
            style={doc?.kind === k ? { borderColor: 'hsl(var(--marigold))' } : undefined}
            onClick={() => { if (doc) setKind(c.id, doc.id, k); onClose(); }}>
            {docLabel(k)}
          </button>
        ))}
      </div>
    </Dialog>
  );
}
