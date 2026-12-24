/** One document opened large with every action, and the document type picker. */
import { useNavigate } from 'react-router-dom';
import { Camera, Printer, Tag, Trash, TextAa, UserSwitch, DownloadSimple } from '@phosphor-icons/react';
import { DOC_KINDS, type Doc } from '../data';
import { ago, isImageOnly } from '../model';
import { useDemo } from '../store';
import { Dialog, DocArt, docLabel } from '../ui';

export function DocViewer({ doc, onClose, onRead, onType, onFile }: {
  doc: Doc | null; onClose: () => void; onRead: (d: Doc) => void; onType: (d: Doc) => void; onFile: (d: Doc) => void;
}) {
  const navigate = useNavigate();
  const removeDoc = useDemo((s) => s.removeDoc);
  const toast = useDemo((s) => s.toast);
  const owner = useDemo((s) => s.persons.find((p) => p.id === doc?.personId));
  if (!doc) return <Dialog open={false} onClose={onClose} title="" />;
  const image = isImageOnly(doc);
  const from = doc.source === 'whatsapp' ? 'WhatsApp' : doc.source === 'upload' ? 'upload' : 'Photo Editor';
  const tool = (t: string) => { onClose(); navigate(`/demo/tools?tool=${t}&doc=${doc.id}`); };
  return (
    <Dialog open onClose={onClose} wide title={docLabel(doc.kind)} description={`${owner ? owner.name : 'Unsorted'} · ${from} · ${ago(doc.at)}`}>
      <div className="rounded-xl overflow-hidden border" style={{ borderColor: 'hsl(var(--pt-border))' }}><DocArt kind={doc.kind} /></div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-4">
        {doc.kind === 'unknown'
          ? <button type="button" className="ui-btn primary" onClick={() => onType(doc)}><Tag size={16} aria-hidden /> Set type</button>
          : !image && <button type="button" className="ui-btn primary" onClick={() => onRead(doc)}><TextAa size={16} aria-hidden /> {doc.read ? 'Read again' : 'Read details'}</button>}
        <button type="button" className="ui-btn" onClick={() => onFile(doc)}><UserSwitch size={16} aria-hidden /> {owner ? 'Move to…' : 'File to person'}</button>
        <button type="button" className="ui-btn" onClick={() => tool('print')}><Printer size={16} aria-hidden /> Print</button>
        {(doc.kind === 'photo' || doc.kind === 'signature') && <button type="button" className="ui-btn" onClick={() => tool('photo')}><Camera size={16} aria-hidden /> Photo Editor</button>}
        {doc.kind !== 'unknown' && <button type="button" className="ui-btn" onClick={() => onType(doc)}><Tag size={16} aria-hidden /> Change type</button>}
        <button type="button" className="ui-btn" onClick={() => toast('Downloaded')}><DownloadSimple size={16} aria-hidden /> Download</button>
        <button type="button" className="ui-btn" style={{ color: 'hsl(var(--chaos))' }} onClick={() => { removeDoc(doc.id); onClose(); toast(`Deleted ${docLabel(doc.kind)}`); }}>
          <Trash size={16} aria-hidden /> Delete
        </button>
      </div>
    </Dialog>
  );
}

export function TypePicker({ ids, onClose }: { ids: string[] | null; onClose: () => void }) {
  const setKind = useDemo((s) => s.setKind);
  const toast = useDemo((s) => s.toast);
  const n = ids?.length || 0;
  return (
    <Dialog open={!!ids} onClose={onClose} title={n > 1 ? `What are these ${n} documents?` : 'What is this document?'} description="The type decides which details are read from it.">
      <div className="grid grid-cols-2 gap-2">
        {DOC_KINDS.map((k) => (
          <button key={k} type="button" className="ui-btn justify-start" onClick={() => { if (ids) setKind(ids, k); toast(`Marked as ${docLabel(k)}`); onClose(); }}>{docLabel(k)}</button>
        ))}
      </div>
    </Dialog>
  );
}
