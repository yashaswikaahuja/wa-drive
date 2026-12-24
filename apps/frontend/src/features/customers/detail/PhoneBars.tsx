/**
 * Phone layout of the open customer: tabs that split the profile into Details, Documents and To do
 * (instead of one long page), and a bar fixed to the bottom with the actions a thumb reaches.
 */
import { useRef, type KeyboardEvent } from 'react';
import { Camera, ChatCircle, FolderOpen } from '@phosphor-icons/react';

export type PhoneTab = 'details' | 'documents' | 'todo';

export function PhoneSectionTabs({ tab, onTab, documents, todo }: {
  tab: PhoneTab;
  onTab: (t: PhoneTab) => void;
  documents: number;
  todo: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const tabs: { id: PhoneTab; label: string; count: number; alert?: boolean }[] = [
    { id: 'details', label: 'Details', count: 0 },
    { id: 'documents', label: 'Documents', count: documents },
    { id: 'todo', label: 'To do', count: todo, alert: true },
  ];
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((t) => t.id === tab);
    const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : -1;
    if (next < 0) return;
    e.preventDefault();
    onTab(tabs[next].id);
    ref.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <div ref={ref} role="tablist" aria-label="Customer sections" className="cx-phone-tabs" onKeyDown={onKey}>
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={`cx-ptab-${t.id}`} aria-controls="cx-phone-panel"
            aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} onClick={() => onTab(t.id)}>
            {t.label}
            {t.count > 0 && <span className={`cx-count ${t.alert ? 'alert' : ''}`}>{t.count}</span>}
          </button>
        ))}
      </div>
  );
}

export function PhoneActionBar({ uploading, onWhatsApp, onFiles, onUpload }: {
  uploading: boolean;
  onWhatsApp: () => void;
  onFiles: () => void;
  onUpload: (file: File) => void;
}) {
  return (
    <nav className="cx-bottombar" aria-label="Customer actions">
      <button type="button" onClick={onWhatsApp}>
        <ChatCircle size={22} weight="fill" style={{ color: 'hsl(var(--whatsapp))' }} aria-hidden />WhatsApp
      </button>
      <button type="button" onClick={onFiles}><FolderOpen size={22} aria-hidden />Files</button>
      {/* image/* lets the phone offer the camera as well as the gallery. */}
      <label className={uploading ? 'busy' : ''}>
        <Camera size={22} aria-hidden />{uploading ? 'Uploading…' : 'Upload'}
        <input type="file" accept="image/*,.pdf" className="sr-only" disabled={uploading}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onUpload(f); }} />
      </label>
    </nav>
  );
}
