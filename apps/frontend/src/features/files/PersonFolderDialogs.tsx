/**
 * Dialogs for per-person folders in the File Manager: move files to a person, rename a person,
 * merge two people. Each takes an async action and shows its error inline.
 */
import { useRef, useState, type ReactNode } from 'react';
import { Folder, FolderSimpleDashed, UserCircle } from '@phosphor-icons/react';
import { useFocusTrap } from '../../shared/useFocusTrap';

export type PersonFolder = { id: string; name: string };
/** Folder id of the "Unsorted" person folder. */
export const UNSORTED = '__unsorted__';

function errorText(e: any, fallback: string): string {
  return e?.response?.data?.error || e?.message || fallback;
}

function DialogShell({ title, hint, onClose, children }: { title: string; hint?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, onClose);
  return (
    <div className="fixed inset-0 z-[90] bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="person-dialog-title"
        className="w-full max-w-sm rounded-2xl border shadow-2xl p-5"
        style={{ background: 'hsl(var(--pt-card))', borderColor: 'hsl(var(--pt-border))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="person-dialog-title" className="pt-display text-lg font-bold" style={{ color: 'hsl(var(--ink))' }}>{title}</h2>
        {hint && <p className="text-xs mt-1 mb-3" style={{ color: 'hsl(var(--pt-muted))' }}>{hint}</p>}
        {children}
      </div>
    </div>
  );
}

function ErrorLine({ text }: { text: string }) {
  return text ? <p role="alert" className="text-[11px] mt-2" style={{ color: 'hsl(0 65% 42%)' }}>{text}</p> : null;
}

/** Pick the person (or Unsorted) to move `count` files to. */
export function MoveToPersonDialog({ people, currentId, count, onMove, onClose }: {
  people: PersonFolder[];
  currentId: string | null;
  count: number;
  onMove: (personId: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pick = async (personId: string | null) => {
    setBusy(true); setErr('');
    try { await onMove(personId); onClose(); } catch (e) { setErr(errorText(e, 'Move failed')); } finally { setBusy(false); }
  };
  const options: { id: string | null; label: string; unsorted?: boolean }[] = [
    ...people.map((p) => ({ id: p.id, label: p.name })),
    { id: null, label: 'Unsorted', unsorted: true },
  ];
  return (
    <DialogShell title={`Move ${count} file${count === 1 ? '' : 's'} to…`} hint="The file stays in Drive; only its folder here changes." onClose={onClose}>
      <ul className="flex flex-col gap-1.5 max-h-72 overflow-y-auto">
        {options.map((o) => {
          const here = (o.id ?? UNSORTED) === (currentId ?? UNSORTED);
          return (
            <li key={o.id ?? UNSORTED}>
              <button
                type="button"
                disabled={busy || here}
                onClick={() => void pick(o.id)}
                className="pt-chip w-full text-sm text-left px-3 py-2.5 flex items-center gap-2 disabled:opacity-50"
              >
                {o.unsorted
                  ? <FolderSimpleDashed size={16} style={{ color: 'hsl(var(--pt-muted))' }} />
                  : <Folder size={16} weight="fill" style={{ color: 'hsl(var(--marigold))' }} />}
                <span className="truncate flex-1">{o.label}</span>
                {here && <span className="text-[11px]" style={{ color: 'hsl(var(--pt-muted))' }}>Here now</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <ErrorLine text={err} />
      <button type="button" onClick={onClose} className="pt-chip w-full mt-3 text-xs" disabled={busy}>Cancel</button>
    </DialogShell>
  );
}

/** Rename a person's folder. */
export function RenamePersonDialog({ person, onRename, onClose }: {
  person: PersonFolder;
  onRename: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(person.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const trimmed = name.replace(/\s+/g, ' ').trim();
  const valid = trimmed.length >= 2 && trimmed.length <= 120 && trimmed !== person.name;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true); setErr('');
    try { await onRename(trimmed); onClose(); } catch (ex) { setErr(errorText(ex, 'Rename failed')); } finally { setBusy(false); }
  };
  return (
    <DialogShell title="Rename person" hint="Use the name as printed on their documents." onClose={onClose}>
      <form onSubmit={save}>
        <label htmlFor="person-rename" className="text-xs font-medium" style={{ color: 'hsl(var(--ink-soft))' }}>Name</label>
        <input
          id="person-rename"
          className="input-field w-full mt-1 text-sm"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
        />
        <ErrorLine text={err} />
        <div className="flex gap-2 mt-4">
          <button type="button" onClick={onClose} className="pt-chip flex-1 text-xs" disabled={busy}>Cancel</button>
          <button type="submit" className="btn-primary flex-1 text-xs" disabled={busy || !valid}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </DialogShell>
  );
}

/** Merge `person` into another person of the same phone. */
export function MergePersonDialog({ person, others, onMerge, onClose }: {
  person: PersonFolder;
  others: PersonFolder[];
  onMerge: (intoId: string) => Promise<void>;
  onClose: () => void;
}) {
  const [intoId, setIntoId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const into = others.find((p) => p.id === intoId) || null;
  const merge = async () => {
    if (!into) return;
    setBusy(true); setErr('');
    try { await onMerge(into.id); onClose(); } catch (e) { setErr(errorText(e, 'Merge failed')); } finally { setBusy(false); }
  };
  return (
    <DialogShell
      title={`Merge “${person.name}” into…`}
      hint="Use this when one person got two folders. All their files move; this folder is removed."
      onClose={onClose}
    >
      {others.length === 0 ? (
        <p className="text-sm" style={{ color: 'hsl(var(--pt-muted))' }}>There is no other person on this phone.</p>
      ) : (
        <ul className="flex flex-col gap-1.5 max-h-60 overflow-y-auto" role="radiogroup" aria-label="Merge into">
          {others.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                role="radio"
                aria-checked={intoId === p.id}
                disabled={busy}
                onClick={() => setIntoId(p.id)}
                className="pt-chip w-full text-sm text-left px-3 py-2.5 flex items-center gap-2"
                style={intoId === p.id ? { background: 'hsl(var(--marigold) / 0.2)', borderColor: 'hsl(var(--marigold) / 0.5)' } : undefined}
              >
                <UserCircle size={16} style={{ color: 'hsl(var(--marigold-deep))' }} />
                <span className="truncate">{p.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {into && (
        <p className="text-xs mt-3" style={{ color: 'hsl(var(--ink-soft))' }}>
          “{person.name}” and its files will become part of “{into.name}”.
        </p>
      )}
      <ErrorLine text={err} />
      <div className="flex gap-2 mt-4">
        <button type="button" onClick={onClose} className="pt-chip flex-1 text-xs" disabled={busy}>Cancel</button>
        <button type="button" onClick={() => void merge()} className="btn-primary flex-1 text-xs" disabled={busy || !into}>
          {busy ? 'Merging…' : 'Merge'}
        </button>
      </div>
    </DialogShell>
  );
}
