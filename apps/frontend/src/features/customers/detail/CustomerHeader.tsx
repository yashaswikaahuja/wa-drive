/** Who this is: name, phone, how complete the profile is, and the actions for this customer. */
import { ArrowLeft, ChatCircle, DotsThree, Export, FolderOpen, PencilSimple, ShareNetwork, Trash, UserMinus } from '@phosphor-icons/react';
import { formatPhoneDisplay } from '../../../shared/phone';
import { CopyButton } from '../ui/CopyButton';
import { Menu, type MenuAction } from '../ui/Menu';
import { initialOf, relationshipLabel } from '../model/types';

export function CustomerHeader({ name, phone, relationship, people, progress, showBack, onBack, onWhatsApp, onFiles, onShare, onImport, onRename, onDeletePerson, onDeleteFamily }: {
  name: string;
  phone: string;
  relationship?: string;
  people: number;
  /** Core form details present, or null while the profile loads. */
  progress: { filled: number; total: number } | null;
  showBack: boolean;
  onBack: () => void;
  onWhatsApp: () => void;
  onFiles: () => void;
  onShare: () => void;
  onImport: () => void;
  onRename: () => void;
  onDeletePerson: () => void;
  onDeleteFamily: () => void;
}) {
  const pct = progress && progress.total ? Math.round((progress.filled / progress.total) * 100) : 0;
  const tone = pct >= 80 ? 'ok' : pct >= 40 ? 'warn' : 'low';
  const items: MenuAction[] = [
    { label: 'Share profile with another cafe', icon: <ShareNetwork size={16} />, onSelect: onShare },
    { label: 'Import a shared profile', icon: <Export size={16} />, onSelect: onImport },
    { label: 'Rename', icon: <PencilSimple size={16} />, onSelect: onRename },
    ...(people > 1
      ? [
        { label: `Remove ${name} from this phone`, icon: <UserMinus size={16} />, onSelect: onDeletePerson, danger: true, separator: true },
        { label: `Delete all ${people} people on this phone`, icon: <Trash size={16} />, onSelect: onDeleteFamily, danger: true },
      ]
      : [{ label: 'Delete customer', icon: <Trash size={16} />, onSelect: onDeleteFamily, danger: true, separator: true }]),
  ];

  return (
    <header className="cx-card p-4 sm:p-5">
      {showBack && (
        <button type="button" className="cx-btn ghost -ml-2 mb-2 px-2" onClick={onBack}><ArrowLeft size={16} aria-hidden /> Customers</button>
      )}
      <div className="flex items-start gap-4 min-w-0">
        <span className="cx-avatar lg" aria-hidden>{initialOf(name)}</span>
        <div className="flex-1 min-w-0">
          <h1 tabIndex={-1} id="cx-customer-title" className="pt-display text-[22px] sm:text-[24px] font-bold leading-tight cx-ink truncate focus:outline-none">{name}</h1>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[13px] cx-muted">
            <span className="tabular-nums">{formatPhoneDisplay(phone)}</span>
            <CopyButton value={phone} label="Phone" />
            {relationship && relationship !== 'self' && <span className="cx-chip">{relationshipLabel(relationship)}</span>}
          </div>
          {progress && progress.total > 0 && (
            <div className="mt-3 flex items-center gap-3 max-w-xs">
              <div className="cx-bar flex-1" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.filled} aria-label="Core form details filled">
                <i className={tone} style={{ width: `${pct}%` }} />
              </div>
              <span className="text-[12px] cx-muted tabular-nums whitespace-nowrap">{progress.filled} of {progress.total} core details</span>
            </div>
          )}
        </div>
        <Menu label="More actions" items={items} trigger={<button type="button" className="cx-iconbtn"><DotsThree size={20} weight="bold" /></button>} />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="cx-btn" onClick={onWhatsApp}><ChatCircle size={16} weight="fill" style={{ color: 'hsl(var(--whatsapp))' }} aria-hidden /> WhatsApp documents</button>
        <button type="button" className="cx-btn" onClick={onFiles}><FolderOpen size={16} aria-hidden /> Files</button>
      </div>
    </header>
  );
}
