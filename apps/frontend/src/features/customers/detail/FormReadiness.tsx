/** How ready this phone's profile is for the forms in the directory (GET /forms/readiness/:phone). */
import { Link } from 'react-router-dom';
import { labelForProfileKey } from '../../../shared/profileSchema';
import type { FormReadiness as Item } from '../model/types';

export function FormReadiness({ items, failed }: { items: Item[]; failed: boolean }) {
  const top = items.slice(0, 5);
  return (
    <section aria-labelledby="cx-ready-h" className="cx-card p-4 sm:p-5">
      <h2 id="cx-ready-h" className="text-[14px] font-semibold cx-ink">Form readiness</h2>
      <p className="text-[12px] cx-muted">Counts details of everyone on this phone.</p>
      {failed ? (
        <p className="text-[13px] cx-muted mt-1">Could not check the forms. Reload the page to try again.</p>
      ) : !top.length ? (
        <p className="text-[13px] cx-muted mt-1">No forms to compare yet. <Link className="cx-link" to="/app/forms">Open the form directory</Link></p>
      ) : (
        <ul className="mt-3 space-y-3">
          {top.map((f) => {
            const tone = f.percent >= 80 ? 'ok' : f.percent >= 50 ? 'warn' : 'low';
            const need = f.missing?.length ? `Needs ${labelForProfileKey(f.missing[0]).toLowerCase()}${f.missing.length > 1 ? ` and ${f.missing.length - 1} more` : ''}` : 'Ready to fill';
            return (
              <li key={f.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
                <span className="text-[13px] font-semibold cx-ink truncate">{f.short_name}</span>
                <span className="text-[13px] font-semibold tabular-nums cx-ink">{f.percent}%</span>
                <div className="cx-bar" aria-hidden><i className={tone} style={{ width: `${f.percent}%` }} /></div>
                {f.percent === 100 && f.url
                  ? <a className="cx-link text-[12px]" href={f.url} target="_blank" rel="noopener noreferrer">Open form</a>
                  : <span />}
                <span className="text-[12px] cx-muted col-span-2">{need}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
