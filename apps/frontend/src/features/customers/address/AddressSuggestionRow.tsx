import { Warning } from '@phosphor-icons/react';
import { SOURCE_LABEL, type SuggestionRow } from './addressApi';

interface Props {
  row: SuggestionRow;
  checked: boolean;
  onToggle: () => void;
  onChoose: (choice: string) => void;
  disabled?: boolean;
}

/** One reviewable change: current value, suggested value, where it came from, other choices. */
export function AddressSuggestionRow({ row, checked, onToggle, onChoose, disabled }: Props) {
  const id = `addr-sugg-${row.field}`;
  const percent = Math.round(row.confidence * 100);
  return (
    <li className="px-4 py-3 sm:grid sm:grid-cols-[9rem_1fr] sm:gap-4 sm:items-start">
      <label htmlFor={id} className="flex items-center gap-2 text-[11px] font-medium mb-1 sm:mb-0 sm:pt-0.5" style={{ color: 'hsl(var(--pt-muted))' }}>
        <input id={id} type="checkbox" checked={checked} onChange={onToggle} disabled={disabled} className="h-4 w-4 accent-[hsl(var(--marigold-deep))]" />
        {row.label}
      </label>
      <div className="min-w-0">
        <p className="text-[15px] leading-snug break-words" style={{ color: 'hsl(var(--ink))' }}>
          {row.current && row.current.toLowerCase() !== row.suggested.toLowerCase() && (
            <>
              <span className="line-through" style={{ color: 'hsl(var(--pt-muted))' }}>{row.current}</span>
              <span aria-hidden="true" style={{ color: 'hsl(var(--pt-muted))' }}> → </span>
              <span className="sr-only"> change to </span>
            </>
          )}
          <span className="font-medium">{row.suggested}</span>
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]" style={{ color: 'hsl(var(--pt-muted))' }}>
          <span>{SOURCE_LABEL[row.source]} · {percent}% sure</span>
          {row.needsReview && (
            <span className="inline-flex items-center gap-1 font-semibold px-1.5 py-0.5 rounded-full" style={{ color: 'hsl(35 92% 38%)', background: 'hsl(35 92% 48% / 0.12)' }}>
              <Warning size={11} weight="fill" aria-hidden="true" />
              {row.conflict ? 'Sources disagree' : 'Check this'}
            </span>
          )}
        </p>
        {row.choices.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={`Other options for ${row.label}`}>
            {row.choices.slice(0, 6).map((c) => (
              <button
                key={c}
                type="button"
                disabled={disabled}
                onClick={() => onChoose(c)}
                className="text-[12px] px-2.5 py-1 rounded-full transition-colors disabled:opacity-50"
                style={{ border: '1px solid hsl(var(--pt-border))', color: 'hsl(var(--ink))', background: 'hsl(var(--pt-card))' }}
              >
                {c}
              </button>
            ))}
          </div>
        )}
      </div>
    </li>
  );
}
