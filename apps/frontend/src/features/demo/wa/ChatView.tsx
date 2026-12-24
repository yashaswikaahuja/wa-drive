/**
 * One WhatsApp chat: who this is, the next step (name the sender / sort files / read details),
 * person chips (All, each person, Unsorted) and the files as a grid. Buttons have words, not icons.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, PaperPlaneTilt, Sparkle, UploadSimple, UserCircle, UserPlus } from '@phosphor-icons/react';
import { chatSummary, docsOf, familyOf, phoneLabel } from '../model';
import { useDemo } from '../store';
import { DocGrid } from '../shared/DocGrid';
import { PersonPicker } from '../shared/PersonPicker';
import { SortDialog } from './SortDialog';

export function ChatView({ phone, onBack }: { phone: string; onBack?: () => void }) {
  const senders = useDemo((s) => s.senders);
  const persons = useDemo((s) => s.persons);
  const docs = useDemo((s) => s.docs);
  const seen = useDemo((s) => s.seen);
  const toast = useDemo((s) => s.toast);
  const upload = useDemo((s) => s.upload);
  const fileTo = useDemo((s) => s.fileTo);
  const [chip, setChip] = useState<string>('all');
  const [naming, setNaming] = useState(false);
  const [sorting, setSorting] = useState(false);
  useEffect(() => { const t = setTimeout(() => seen(phone), 2500); return () => clearTimeout(t); }, [phone, seen]);

  const sender = senders.find((s) => s.phone === phone);
  const label = phoneLabel(phone, persons, senders);
  const family = familyOf(persons, phone);
  const all = docsOf(docs, phone);
  const sum = chatSummary(docs, phone);
  const shown = chip === 'all' ? all : chip === 'unsorted' ? all.filter((d) => !d.personId) : all.filter((d) => d.personId === chip);
  const main = family.find((p) => p.relation === 'Self') || family[0];

  let step: { text: string; button: string; run: () => void; icon: JSX.Element } | null = null;
  if (!label.named) step = { text: 'Who sent these? Save the person so their files and details stay together.', button: 'Name this sender', run: () => setNaming(true), icon: <UserPlus size={16} aria-hidden /> };
  else if (sum.toSort > 0) step = { text: [sum.needsType && `${sum.needsType} need a type`, sum.unsorted && `${sum.unsorted} not filed to a person`].filter(Boolean).join(' · ') + '.', button: 'Sort files', run: () => setSorting(true), icon: <Sparkle size={16} aria-hidden /> };
  else if (sum.toRead > 0) step = { text: `${sum.toRead} documents not read yet. Open a person's chip, select them and press Read details.`, button: 'Show them', run: () => setChip(all.find((d) => d.personId && !d.read)?.personId || 'all'), icon: <Sparkle size={16} aria-hidden /> };

  return (
    <article className="chat" aria-labelledby="chat-title">
      <header className="chat-head">
        <div className="flex items-center gap-3 px-4 py-3">
          {onBack && <button type="button" className="ui-icon -ml-2" onClick={onBack} aria-label="Back to chats"><ArrowLeft size={20} /></button>}
          <div className="flex-1 min-w-0">
            <h2 id="chat-title" className="ui-title text-[19px] truncate">{label.title}</h2>
            <p className="text-[12.5px] ui-muted truncate">{phone}{sender ? ` · WhatsApp name: ${sender.waName}` : ''} · {all.length === 1 ? '1 file' : `${all.length} files`}</p>
          </div>
          <div className="chat-actions">
            <button type="button" className="ui-btn sm wa" onClick={() => toast('Asked on WhatsApp to send documents (Hindi + English message)')}><PaperPlaneTilt size={15} aria-hidden /> Ask for documents</button>
            <button type="button" className="ui-btn sm" onClick={() => { upload(phone, chip !== 'all' && chip !== 'unsorted' ? chip : null); toast('Added 1 file from this computer'); }}><UploadSimple size={15} aria-hidden /> Upload</button>
            {main
              ? <Link to={`/demo/c/${main.id}`} className="ui-btn sm"><UserCircle size={15} aria-hidden /> Profile</Link>
              : <button type="button" className="ui-btn sm primary" onClick={() => setNaming(true)}><UserPlus size={15} aria-hidden /> Name sender</button>}
          </div>
        </div>
        {step && (
          <div className="mx-4 mb-3 flex items-center gap-3 rounded-xl px-3 py-2.5 flex-wrap" style={{ background: 'hsl(var(--marigold) / 0.12)' }} data-next-step>
            <p className="flex-1 text-[14px] font-medium min-w-[12rem]">{step.text}</p>
            <button type="button" className="ui-btn sm primary" onClick={step.run}>{step.icon} {step.button}</button>
          </div>
        )}
        {family.length > 0 && (
          <div className="ui-chips px-4 pb-3" role="group" aria-label="Show files of">
            <button type="button" className="ui-chip" aria-pressed={chip === 'all'} onClick={() => setChip('all')}>All <span className="n">{all.length}</span></button>
            {family.map((p) => <button key={p.id} type="button" className="ui-chip" aria-pressed={chip === p.id} onClick={() => setChip(p.id)}>{p.name} <span className="n">{all.filter((d) => d.personId === p.id).length}</span></button>)}
            <button type="button" className="ui-chip" aria-pressed={chip === 'unsorted'} onClick={() => setChip('unsorted')}>Unsorted <span className="n">{sum.unsorted}</span></button>
          </div>
        )}
      </header>
      <div className="chat-body">
        <DocGrid docs={shown} phone={phone} empty={chip === 'unsorted' ? 'Nothing unsorted. Every file belongs to someone.' : 'No files here.'} />
      </div>
      <div className="ui-actionbar">
        <button type="button" className="ui-btn wa" onClick={() => toast('Asked on WhatsApp to send documents (Hindi + English message)')}><PaperPlaneTilt size={16} aria-hidden /> Ask</button>
        <button type="button" className="ui-btn" onClick={() => { upload(phone, null); toast('Added 1 photo from the camera'); }}><UploadSimple size={16} aria-hidden /> Upload</button>
        {main ? <Link to={`/demo/c/${main.id}`} className="ui-btn primary"><UserCircle size={16} aria-hidden /> Profile</Link>
          : <button type="button" className="ui-btn primary" onClick={() => setNaming(true)}><UserPlus size={16} aria-hidden /> Name</button>}
      </div>
      <PersonPicker open={naming} phone={phone} title="Who is this?" description={`${phone} · WhatsApp name: ${sender?.waName || '—'}`}
        onClose={() => setNaming(false)}
        onPick={(pid) => {
          setNaming(false);
          if (!pid) return;
          // A sender with one person: their files are theirs. Families sort the rest with Sort files.
          if (family.length === 0) fileTo(all.filter((d) => !d.personId).map((d) => d.id), pid);
          toast('Saved. Their files are filed to them; use Sort files if some belong to family.');
        }} />
      <SortDialog phone={phone} open={sorting} onClose={() => setSorting(false)} />
    </article>
  );
}
