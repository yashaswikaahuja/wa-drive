/**
 * Fill a form for one person. Before: what is missing (Add jumps to the field), documents and photo
 * rules. Then "Open form": the portal opens in Chrome with this person picked in the CyberControl
 * side panel, which fills it. The operator types OTP / CAPTCHA, checks and submits; the tool never submits.
 */
import { useNavigate } from 'react-router-dom';
import { ArrowSquareOut, Camera, CheckCircle, Circle, Warning } from '@phosphor-icons/react';
import { DOC_LABEL, fieldLabel, type Person } from '../data';
import { readiness } from '../model';
import { useDemo } from '../store';
import { Dialog } from '../ui';

export function FillDialog({ person, formId, onClose, onFix }: { person: Person; formId: string | null; onClose: () => void; onFix: (key: string) => void }) {
  const docs = useDemo((s) => s.docs);
  const extension = useDemo((s) => s.extension);
  const fill = useDemo((s) => (s.fill?.personId === person.id && s.fill.formId === formId ? s.fill : null));
  const startFill = useDemo((s) => s.startFill);
  const closeFill = useDemo((s) => s.closeFill);
  const navigate = useNavigate();
  if (!formId) return <Dialog open={false} onClose={onClose} title="" />;
  const r = readiness(person, docs, formId);
  const { form } = r;
  const close = () => { if (fill?.step === 'check') closeFill(); onClose(); };

  return (
    <Dialog open onClose={close} wide title={`${form.short} for ${person.name}`} description={`${form.name} · ${form.fee}`}
      footer={!fill ? (
        <>
          <button type="button" className="ui-btn" onClick={close}>Not now</button>
          <button type="button" className="ui-btn primary" disabled={!extension} onClick={() => startFill(person.id, formId)}>Open form <ArrowSquareOut size={15} weight="bold" aria-hidden /></button>
        </>
      ) : fill.step === 'check' ? <button type="button" className="ui-btn primary" onClick={close}>Done</button> : undefined}>
      {fill ? (
        <div className="space-y-3" role="status" aria-live="polite">
          <ol className="space-y-2 text-[14px]">
            <Step done text={`Opened ${form.portal} in a new Chrome tab`} />
            <Step done={fill.step !== 'opening'} text={`Picked ${person.name} in the CyberControl side panel`} />
            <Step done={fill.step === 'check'} text={fill.step === 'check' ? `Side panel filled ${fill.done} of ${fill.total} fields` : `Filling ${fill.done} of ${fill.total}…`} />
          </ol>
          {fill.step !== 'check' && <span className="ui-bar block"><span style={{ width: `${(fill.done / fill.total) * 100}%` }} /></span>}
          {fill.step === 'check' && (
            <div className="rounded-xl p-3 text-[13.5px]" style={{ background: 'hsl(var(--marigold) / 0.1)' }}>
              <p className="font-semibold">Your turn in the browser tab</p>
              <p className="ui-muted mt-0.5">Type the OTP and CAPTCHA{r.missing.length ? `, the ${r.missing.length} empty ${r.missing.length === 1 ? 'field' : 'fields'}` : ''}, upload the photo and signature, check the outlined fields, then submit. CyberControl never presses Submit.</p>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {!extension && <p className="text-[13px] ui-warn flex items-center gap-1.5"><Warning size={15} aria-hidden /> The extension is off. Open Chrome with CyberControl signed in.</p>}
          <div>
            <h4 className="ui-eyebrow mb-1">Details · {r.have} of {r.total}</h4>
            {r.missing.length === 0 ? <p className="text-[14px] ui-ok font-semibold">All details are saved.</p> : (
              <ul>
                {r.missing.map((k) => (
                  <li key={k} className="flex items-center gap-2 min-h-[2.5rem] text-[14px]" style={{ borderTop: '1px solid hsl(var(--pt-border) / 0.6)' }}>
                    <Circle size={18} className="ui-warn shrink-0" aria-hidden />
                    <span className="flex-1 font-semibold">{fieldLabel(k)}</span>
                    <button type="button" className="ui-btn sm" onClick={() => { onClose(); onFix(k); }}>Add</button>
                  </li>
                ))}
              </ul>
            )}
            {r.missing.length > 0 && <p className="text-[12.5px] ui-muted mt-1">You can fill now; these stay empty for you to type in the form.</p>}
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <h4 className="ui-eyebrow mb-1">Documents</h4>
              <ul className="text-[14px] space-y-1">
                {form.docs.map((k) => {
                  const has = !r.docsMissing.includes(k);
                  return <li key={k} className="flex items-center gap-2">{has ? <CheckCircle size={16} weight="fill" className="ui-ok" aria-hidden /> : <Circle size={16} className="ui-warn" aria-hidden />}{DOC_LABEL[k]}{!has && <span className="ui-muted text-[12px]">· ask</span>}</li>;
                })}
              </ul>
            </div>
            {(form.photo || form.signature) && (
              <div>
                <h4 className="ui-eyebrow mb-1">Photo and signature</h4>
                {form.photo && <p className="text-[13px]"><span className="ui-muted">Photo:</span> {form.photo}</p>}
                {form.signature && <p className="text-[13px]"><span className="ui-muted">Signature:</span> {form.signature}</p>}
                <button type="button" className="ui-btn sm mt-2" onClick={() => { onClose(); navigate(`/demo/tools?tool=photo&form=${form.id}&person=${person.id}`); }}><Camera size={14} aria-hidden /> Make photo to size</button>
              </div>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Step({ done, text }: { done: boolean; text: string }) {
  return <li className="flex items-center gap-2">{done ? <CheckCircle size={18} weight="fill" className="ui-ok" aria-hidden /> : <Circle size={18} className="ui-muted" aria-hidden />}<span className={done ? '' : 'ui-muted'}>{text}</span></li>;
}
