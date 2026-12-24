/**
 * Files: one folder per phone (named after the saved person, else the WhatsApp name, else the
 * number), then one folder per person plus Unsorted, then the files. Recent shows the newest files.
 * The URL holds the place (?phone=&person=) so Back works.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CaretRight, Clock, Folder, FolderOpen, MagnifyingGlass } from '@phosphor-icons/react';
import { familyOf, files, phoneLabel } from '../model';
import { useDemo } from '../store';
import { DocGrid } from '../shared/DocGrid';

export default function FilesPage() {
  const [params, setParams] = useSearchParams();
  const senders = useDemo((s) => s.senders);
  const persons = useDemo((s) => s.persons);
  const docs = useDemo((s) => s.docs);
  const [q, setQ] = useState('');
  const phone = params.get('phone');
  const person = params.get('person');
  const recent = params.get('view') === 'recent';
  const go = (p: Record<string, string>) => setParams(p);

  const folders = useMemo(() => [...new Set(docs.map((d) => d.phone))].map((ph) => ({ phone: ph, label: phoneLabel(ph, persons, senders), count: docs.filter((d) => d.phone === ph).length }))
    .sort((a, b) => Number(b.label.named) - Number(a.label.named) || a.label.title.localeCompare(b.label.title)), [docs, persons, senders]);
  const t = q.trim().toLowerCase();
  const shownFolders = folders.filter((f) => !t || f.label.title.toLowerCase().includes(t) || f.phone.replace(/\D/g, '').includes(t.replace(/\D/g, '') || '§'));
  const label = phone ? phoneLabel(phone, persons, senders) : null;
  const family = phone ? familyOf(persons, phone) : [];
  const personName = person === 'unsorted' ? 'Unsorted' : persons.find((p) => p.id === person)?.name;

  return (
    <div className="ui-page">
      <div className="flex items-center gap-2 flex-wrap mb-3">
        <h1 className="ui-title text-[24px] mr-auto">Files</h1>
        <div className="ui-chips">
          <button type="button" className="ui-chip" aria-pressed={!recent} onClick={() => go({})}><FolderOpen size={14} aria-hidden /> All customers</button>
          <button type="button" className="ui-chip" aria-pressed={recent} onClick={() => go({ view: 'recent' })}><Clock size={14} aria-hidden /> Recent</button>
        </div>
      </div>
      <nav className="flex items-center gap-1 text-[14px] mb-3 flex-wrap" aria-label="Folder path">
        <button type="button" className="font-semibold ui-accent" onClick={() => go({})}>Customers</button>
        {label && phone && <><CaretRight size={12} className="ui-muted" aria-hidden /><button type="button" className={person ? 'font-semibold ui-accent' : 'font-semibold'} onClick={() => go({ phone })}>{label.title}</button></>}
        {personName && <><CaretRight size={12} className="ui-muted" aria-hidden /><span className="font-semibold">{personName}</span></>}
      </nav>

      {recent ? (
        <DocGrid docs={[...docs].sort((a, b) => b.at - a.at).slice(0, 24)} />
      ) : !phone ? (
        <>
          <div className="relative max-w-md mb-3">
            <MagnifyingGlass size={16} className="absolute left-3 top-1/2 -translate-y-1/2 ui-muted" aria-hidden />
            <input className="ui-input" style={{ paddingLeft: '2.2rem' }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or phone" aria-label="Search folders" />
          </div>
          <ul className="folders">
            {shownFolders.map((f) => (
              <li key={f.phone}>
                <button type="button" className="folder" onClick={() => go({ phone: f.phone })}>
                  <Folder size={34} weight="fill" className="ui-accent" aria-hidden />
                  <span className="text-[14px] font-semibold truncate max-w-full">{f.label.title}</span>
                  <span className="text-[12px] ui-muted">{f.label.named ? `${f.label.family} ${f.label.family === 1 ? 'person' : 'people'} · ` : 'Not named · '}{files(f.count)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : family.length > 0 && !person ? (
        <ul className="folders">
          {[...family.map((p) => ({ id: p.id, name: p.name, sub: p.relation, n: docs.filter((d) => d.personId === p.id).length })),
            { id: 'unsorted', name: 'Unsorted', sub: 'Not filed to anyone', n: docs.filter((d) => d.phone === phone && !d.personId).length }].map((f) => (
            <li key={f.id}>
              <button type="button" className="folder" onClick={() => go({ phone, person: f.id })}>
                <Folder size={34} weight="fill" className={f.id === 'unsorted' ? 'ui-muted' : 'ui-accent'} aria-hidden />
                <span className="text-[14px] font-semibold truncate max-w-full">{f.name}</span>
                <span className="text-[12px] ui-muted">{f.sub} · {files(f.n)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <DocGrid phone={phone} showOwner={!person}
          docs={docs.filter((d) => d.phone === phone && (!person || (person === 'unsorted' ? !d.personId : d.personId === person)))} />
      )}
    </div>
  );
}
