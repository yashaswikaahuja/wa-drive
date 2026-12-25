/** Everyone on this phone. Tabs with arrow-key movement (WAI-ARIA tabs pattern). */
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { UserPlus } from '@phosphor-icons/react';
import { personLabel, relationshipLabel, type Person } from '../model/types';

export function PeopleTabs({ people, selectedId, onSelect, onAdd }: {
  people: Person[];
  selectedId: string;
  onSelect: (id: string) => void;
  onAdd: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // A phone with many people scrolls the row; keep the open person's tab in sight.
  useEffect(() => {
    const row = ref.current;
    const tab = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!row || !tab) return;
    const left = tab.offsetLeft; // .cx-tabs is positioned, so this is relative to the row
    if (left < row.scrollLeft || left + tab.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: Math.max(0, left - (row.clientWidth - tab.offsetWidth) / 2) });
    }
  }, [selectedId, people.length]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const tabs = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') || []);
    const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    tabs[next].focus();
    onSelect(people[next].id);
  };

  return (
    <div className="flex items-center gap-2 min-w-0">
      {people.length > 1 && (
        <div ref={ref} role="tablist" aria-label={`${people.length} people on this phone`} className="cx-tabs min-w-0" onKeyDown={onKey}>
          {people.map((p) => {
            const on = p.id === selectedId;
            // "Self" on every tab says nothing; show only a real relationship.
            const rel = p.relationship && p.relationship !== 'self' ? relationshipLabel(p.relationship) : '';
            return (
              <button key={p.id} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} className="cx-tab" onClick={() => onSelect(p.id)}>
                {personLabel(p)}{rel && <small>{rel}</small>}
              </button>
            );
          })}
        </div>
      )}
      <button type="button" className={people.length > 1 ? 'cx-iconbtn' : 'hub-link inline-flex items-center gap-1.5'} onClick={onAdd}
        aria-label="Add family member" title="Add family member">
        <UserPlus size={people.length > 1 ? 18 : 15} aria-hidden />{people.length > 1 ? null : 'Add family member'}
      </button>
    </div>
  );
}
