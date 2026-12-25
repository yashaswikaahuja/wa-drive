/** Who this is: name, phone, and the actions for this customer. */
import { ArrowLeft, ChatCircle, DotsThree, Export, FolderOpen, PencilSimple, ShareNetwork, Trash, UserMinus } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { formatPhoneDisplay } from '../../../shared/phone';
import { CopyButton } from '../ui/CopyButton';
import { Menu, type MenuAction } from '../ui/Menu';
import { initialOf, relationshipLabel } from '../model/types';

export function CustomerHeader({ name, phone, relationship, people, compact, onBack, onWhatsApp, onFiles, onShare, onImport, onRename, onDeletePerson, onDeleteFamily }: {
  name: string;
  phone: string;
  relationship?: string;
  people: number;
  /** Phone layout: sticky app bar with Back; the action buttons live in the bottom bar. */
  compact: boolean;
  onBack: () => void;
  onWhatsApp: () => void;
  onFiles: () => void;
  onShare: () => void;
  onImport: () => void;
  onRename: () => void;
  onDeletePerson: () => void;
  onDeleteFamily: () => void;
}) {
  // The name moves into the app bar once the name card has scrolled under it.
  const headerRef = useRef<HTMLElement>(null);
  const [titleHidden, setTitleHidden] = useState(false);
  useEffect(() => {
    const el = headerRef.current;
    if (!compact || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setTitleHidden(!e.isIntersecting), { rootMargin: '-100px 0px 0px 0px', threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, [compact]);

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

  const menu = <Menu label="More actions" items={items} trigger={<button type="button" className="cx-iconbtn"><DotsThree size={20} weight="bold" /></button>} />;
  const who = (
    <div className="flex items-start gap-4 min-w-0">
      <span className="cx-avatar lg" aria-hidden>{initialOf(name)}</span>
      <div className="flex-1 min-w-0">
        <h1 tabIndex={-1} id="cx-customer-title" className="pt-display text-[22px] sm:text-[24px] font-bold leading-tight hub-ink truncate focus:outline-none">{name}</h1>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[13px] hub-muted">
          <span className="tabular-nums">{formatPhoneDisplay(phone)}</span>
          <CopyButton value={phone} label="Phone" />
          {relationship && relationship !== 'self' && <span className="cx-chip">{relationshipLabel(relationship)}</span>}
        </div>
      </div>
      {!compact && menu}
    </div>
  );

  if (compact) {
    // Phone: a bar that stays at the top (Back, the name once the big one has scrolled away, More),
    // then the name card. WhatsApp and Files move to the bottom bar.
    return (
      <>
        <div className="cx-appbar">
          <button type="button" className="cx-iconbtn" onClick={onBack} aria-label="Back to customers"><ArrowLeft size={20} aria-hidden /></button>
          <span className={`cx-appbar-title ${titleHidden ? 'on' : ''}`} aria-hidden={!titleHidden}>{name}</span>
          {menu}
        </div>
        <header ref={headerRef} className="hub-card p-4">{who}</header>
      </>
    );
  }

  return (
    <header className="hub-card p-4">
      {who}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="hub-btn" onClick={onWhatsApp}><ChatCircle size={16} weight="fill" style={{ color: 'hsl(var(--whatsapp))' }} aria-hidden /> WhatsApp</button>
        <button type="button" className="hub-btn" onClick={onFiles}><FolderOpen size={16} aria-hidden /> Files</button>
      </div>
    </header>
  );
}