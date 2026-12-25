/**
 * Everything about one form: open it, prepare the photo, documents to bring, photo and signature
 * sizes, fees. Shown in the right column on desktop and under the tapped row on phones.
 */
import { Link } from 'react-router-dom';
import { ArrowSquareOut, Camera, CheckCircle, Signature } from '@phosphor-icons/react';
import { feeLabel, feeText, portalInitials, type Form, type FormSpec } from './model';

export function FormDetails({ f, compact }: { f: Form; compact?: boolean }) {
  const docs = (f.required_documents || []).filter(Boolean);
  const fees = Object.entries(f.fee || {}).filter(([, v]) => typeof v === 'number');
  const live = f.photo_capture === 'live';
  const showSpecs = live || !!f.photo_specs || !!f.signature_specs;

  return (
    <div className={compact ? 'px-4 pb-4 pt-1 space-y-4' : 'p-5 space-y-5'}>
      {!compact && (
        <div className="flex items-start gap-3">
          <span className="fd-badge lg" aria-hidden>{portalInitials(f.portal)}</span>
          <div className="min-w-0">
            <h2 className="pt-display text-[1.25rem] font-bold leading-tight hub-ink">{f.short_name}</h2>
            <p className="text-[13px] hub-muted mt-0.5">{f.name}{f.portal ? ` · ${f.portal}` : ''}</p>
          </div>
        </div>
      )}

      <div className="fd-actions flex flex-wrap gap-2">
        <a href={f.url} target="_blank" rel="noopener noreferrer" className="hub-btn lg primary">
          Open form <ArrowSquareOut size={16} weight="bold" aria-hidden />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
        {f.photo_specs && !live && (
          <Link to={`/app/photos/portal?form=${encodeURIComponent(f.short_name)}`} className="hub-btn lg">
            <Camera size={16} aria-hidden /> Prepare Photo
          </Link>
        )}
      </div>

      {f.fill_count > 0 && (
        <p className="flex items-center gap-1.5 text-[13px] hub-muted">
          <CheckCircle size={15} weight="fill" style={{ color: 'hsl(var(--confidence))' }} aria-hidden />
          Filled {f.fill_count} {f.fill_count === 1 ? 'time' : 'times'} with CyberControl
          {f.confidence != null && f.confidence >= 70 && <>, {f.confidence}% of fields filled right</>}
        </p>
      )}

      {docs.length > 0 && (
        <section aria-label="Documents to bring">
          <h3 className="hub-eyebrow mb-1.5">Documents to bring</h3>
          <ul className="fd-docs">
            {docs.map((d) => (
              <li key={d} className="fd-doc hub-ink">
                <CheckCircle size={16} className="hub-muted shrink-0" aria-hidden />{d}
              </li>
            ))}
          </ul>
        </section>
      )}

      {showSpecs && (
        <section aria-label="Photo and signature size">
          <h3 className="hub-eyebrow mb-2">Photo and signature</h3>
          <div className="fd-specs">
            {live ? (
              <div data-live-photo className="fd-spec">
                <SpecTitle icon={<Camera size={14} aria-hidden />} label="Photo" />
                <p className="text-[13px] font-semibold hub-ink">Taken live in the form</p>
                <p className="text-[12px] hub-muted">Nothing to upload</p>
              </div>
            ) : f.photo_specs ? <Spec icon={<Camera size={14} aria-hidden />} label="Photo" spec={f.photo_specs} /> : null}
            {f.signature_specs && <Spec icon={<Signature size={14} aria-hidden />} label="Signature" spec={f.signature_specs} />}
          </div>
        </section>
      )}

      {fees.length > 0 && (
        <section aria-label="Fees">
          <h3 className="hub-eyebrow mb-1">Fees</h3>
          <table className="fd-fees">
            <tbody>
              {fees.map(([k, v]) => (
                <tr key={k}><td className="hub-muted">{feeLabel(k)}</td><td>{feeText(v)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

function SpecTitle({ icon, label }: { icon: React.ReactNode; label: string }) {
  return <p className="flex items-center gap-1.5 text-[12px] font-semibold hub-muted mb-1">{icon}{label}</p>;
}

function Spec({ icon, label, spec }: { icon: React.ReactNode; label: string; spec: FormSpec }) {
  return (
    <div className="fd-spec">
      <SpecTitle icon={icon} label={label} />
      <p className="text-[13px] font-semibold hub-ink font-mono">{spec.width}×{spec.height} px</p>
      <p className="text-[12px] hub-muted font-mono">{spec.minKB}–{spec.maxKB} KB · {String(spec.format || '').toUpperCase()}</p>
    </div>
  );
}
