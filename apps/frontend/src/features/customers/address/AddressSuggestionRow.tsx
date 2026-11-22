import { Check } from '@phosphor-icons/react';
import { SOURCE_LABEL, type SuggestionRow } from './addressApi';

function SourceTag({ row }: { row: SuggestionRow }) {
  return (
    <span
      className="shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-full"
      style={{ color: 'hsl(var(--pt-muted))', background: 'hsl(var(--pt-secondary))', border: '1px solid hsl(var(--pt-border-soft, var(--pt-border)))' }}
      title={`${Math.round(row.confidence * 100)}% sure`}
    >
      {SOURCE_LABEL[row.source]}
    </span>
  );
}

interface ReadyProps {
  row: SuggestionRow;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
}

/** A safe change: one line, ticked by default. */
export function ReadyRow({ row, checked, onToggle, disabled }: ReadyProps) {
  const id = `addr-ready-${row.field}`;
  const replaces = row.current && row.current.toLowerCase() !== row.suggested.toLowerCase();
  return (
    <li className="flex items-center gap-3 py-2">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        disabled={disabled}
        className="h-[18px] w-[18px] shrink-0 rounded accent-[hsl(var(--marigold-deep))]"
      />
      <label htmlFor={id} className="min-w-0 flex-1 text-[14px] leading-snug break-words cursor-pointer">
        <span style={{ color: 'hsl(var(--pt-muted))' }}>{row.label}: </span>
        {replaces && (
          <>
            <span className="line-through" style={{ color: 'hsl(var(--pt-muted))' }}>{row.current}</span>
            <span className="sr-only"> changes to </span>{' '}
          </>
        )}
        <span className="font-semibold" style={{ color: 'hsl(var(--ink))' }}>{row.suggested}</span>
      </label>
      <SourceTag row={row} />
    </li>
  );
}

interface PickProps {
  row: SuggestionRow;
  /** Value the operator picked, or null while undecided. */
  picked: string | null;
  onPick: (value: string) => void;
  disabled?: boolean;
}

/** A value the operator must decide: the engine's best guess plus the alternatives as pills. */
export function PickRow({ row, picked, onPick, disabled }: PickProps) {
  const options = [row.suggested, ...row.choices].slice(0, 6);
  const hint = row.conflict
    ? 'Cafes have entered different values'
    : row.field === 'address' && row.current
      ? 'Leave unpicked to keep the saved address'
      : row.current && !options.some((o) => o.toLowerCase() === row.current.toLowerCase())
        ? `Saved now: ${row.current}`
        : null;
  return (
    <li className="py-2">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5" role="group" aria-label={`Choose ${row.label}`}>
            <span className="text-[14px]" style={{ color: 'hsl(var(--pt-muted))' }}>{row.label}:</span>
            {options.map((o, i) => {
              const isPicked = picked === o;
              const isGuess = picked === null && i === 0;
              return (
                <button
                  key={o}
                  type="button"
                  aria-pressed={isPicked}
                  disabled={disabled}
                  onClick={() => onPick(o)}
                  className="inline-flex items-center gap-1 text-[13px] px-3 py-1 rounded-full transition-colors disabled:opacity-50"
                  style={{
                    color: 'hsl(var(--ink))',
                    fontWeight: isPicked ? 600 : 400,
                    background: isPicked ? 'hsl(var(--marigold) / 0.14)' : 'hsl(var(--pt-card))',
                    border: `1px solid ${isPicked || isGuess ? 'hsl(var(--marigold-deep))' : 'hsl(var(--pt-border))'}`,
                  }}
                >
                  {isPicked && <Check size={12} weight="bold" aria-hidden="true" />}
                  {o}
                </button>
              );
            })}
          </div>
          {hint && <p className="mt-1 text-[12px]" style={{ color: 'hsl(var(--pt-muted))' }}>{hint}</p>}
        </div>
        <SourceTag row={row} />
      </div>
    </li>
  );
}
