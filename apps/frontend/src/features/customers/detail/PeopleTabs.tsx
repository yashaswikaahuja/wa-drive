/** Everyone on this phone. Tabs with arrow-key movement (WAI-ARIA tabs pattern). */
import { useRef, type KeyboardEvent } from 'react';
import { UserPlus } from '@phosphor-icons/react';
import { personLabel, relationshipLabel, type Person } from '../model/types';

export function PeopleTabs({ people, selectedId, onSelect, onAdd }: {
  people: Person[];
  selectedId: string;
  onSelect: (id: string) => void;
  onAdd: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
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
        <div ref={ref} role="tablist" aria-label="People on this phone" className="cx-tabs min-w-0" onKeyDown={onKey}>
          {people.map((p) => {
            const on = p.id === selectedId;
            return (
              <button key={p.id} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} className="cx-tab" onClick={() => onSelect(p.id)}>
                {personLabel(p)} <small>{relationshipLabel(p.relationship)}</small>
              </button>
            );
          })}
        </div>
      )}
      <button type="button" className={people.length > 1 ? 'cx-iconbtn' : 'cx-link inline-flex items-center gap-1.5'} onClick={onAdd}
        aria-label="Add family member" title="Add family member">
        <UserPlus size={people.length > 1 ? 18 : 15} aria-hidden />{people.length > 1 ? null : 'Add family member'}
      </button>
    </div>
  );
}
