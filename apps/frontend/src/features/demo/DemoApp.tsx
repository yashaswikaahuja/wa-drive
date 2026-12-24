/**
 * /demo: clickable prototype of the redesigned Hub on made-up data (no API calls).
 * Menu with words: Today, WhatsApp, Customers, Forms, Photo & Print, Files, Settings. A side menu
 * from 768 px (labels under icons, full labels from 1280 px); on phones a bottom bar with the four
 * daily screens and "More". Top bar: one search plus WhatsApp and extension status.
 */
import { useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Camera, ChatsCircle, DotsThreeOutline, FileText, FolderOpen, Gear, House, Lightning, MagnifyingGlass, PaperPlaneTilt, Users } from '@phosphor-icons/react';
import { useDemo } from './store';
import { SearchDialog } from './Search';
import { Dialog, Toasts } from './ui';
import TodayPage from './pages/TodayPage';
import WhatsAppPage from './wa/WhatsAppPage';
import CustomersPage from './customers/CustomersPage';
import FormsPage from './pages/FormsPage';
import ToolsPage from './pages/ToolsPage';
import FilesPage from './pages/FilesPage';
import SettingsPage from './pages/SettingsPage';
import './demo.css';

const NAV = [
  { to: '/demo', label: 'Today', icon: House, match: (p: string) => p === '/demo' || p === '/demo/' },
  { to: '/demo/wa', label: 'WhatsApp', icon: ChatsCircle, match: (p: string) => p.startsWith('/demo/wa') },
  { to: '/demo/c', label: 'Customers', icon: Users, match: (p: string) => p.startsWith('/demo/c') },
  { to: '/demo/forms', label: 'Forms', icon: FileText, match: (p: string) => p.startsWith('/demo/forms') },
  { to: '/demo/tools', label: 'Photo & Print', icon: Camera, match: (p: string) => p.startsWith('/demo/tools') },
  { to: '/demo/files', label: 'Files', icon: FolderOpen, match: (p: string) => p.startsWith('/demo/files') },
  { to: '/demo/settings', label: 'Settings', icon: Gear, match: (p: string) => p.startsWith('/demo/settings') },
];
const PHONE_BAR = ['Today', 'WhatsApp', 'Customers', 'Photo & Print'];

export default function DemoApp() {
  const [searching, setSearching] = useState(false);
  const [more, setMore] = useState(false);
  const { pathname } = useLocation();
  const unseen = useDemo((s) => new Set(s.docs.filter((d) => d.unseen).map((d) => d.phone)).size);
  const whatsapp = useDemo((s) => s.whatsapp);
  const extension = useDemo((s) => s.extension);
  const arrive = useDemo((s) => s.arrive);
  // Inside a chat or a customer on a phone, the screen has its own Back bar: hide the top and bottom bars.
  const deep = /^\/demo\/(wa|c)\/./.test(pathname);
  useEffect(() => setMore(false), [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest('input, textarea, select, [contenteditable="true"]');
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) { e.preventDefault(); setSearching(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const link = (n: (typeof NAV)[number], cls: string) => (
    <Link key={n.to} to={n.to} className={cls} aria-current={n.match(pathname) ? 'page' : undefined}>
      <n.icon size={22} weight={n.match(pathname) ? 'fill' : 'regular'} aria-hidden />
      <span>{n.label}</span>
      {n.label === 'WhatsApp' && unseen > 0 && <span className="ui-count" aria-label={`${unseen} chats with new files`}>{unseen}</span>}
    </Link>
  );

  return (
    <div className="ui-app">
      <aside className="ui-side" aria-label="Main menu">
        <div className="ui-brand">
          <span className="ui-brand-mark"><Lightning size={18} weight="fill" aria-hidden /></span>
          <span className="ui-brand-word pt-display text-[15px] font-bold tracking-tight">Cyber<span style={{ color: 'hsl(var(--marigold))' }}>Control</span></span>
        </div>
        <nav className="ui-sidenav">{NAV.map((n) => link(n, 'ui-sidelink'))}</nav>
      </aside>

      <header className={`ui-top ${deep ? 'ui-hide-phone' : ''}`}>
        <span className="ui-brand-mark ui-only-phone" style={{ background: 'hsl(var(--chrome))' }}><Lightning size={18} weight="fill" aria-hidden /></span>
        <button type="button" className="ui-searchbtn" onClick={() => setSearching(true)} aria-label="Search customers, phones and forms">
          <MagnifyingGlass size={18} aria-hidden />
          <span className="flex-1 truncate">Search name, phone or form</span>
          <span className="ui-kbd ui-hide-phone">Ctrl K</span>
        </button>
        <div className="ml-auto flex items-center gap-2">
          <Link to="/demo/settings" className="ui-status" title={whatsapp ? 'WhatsApp is linked' : 'WhatsApp is not linked'}>
            <span className={`ui-dot ${whatsapp ? 'ok' : 'off'}`} aria-hidden /><span className="ui-hide-xs">WhatsApp</span><span className="sr-only">{whatsapp ? 'linked' : 'not linked'}</span>
          </Link>
          <Link to="/demo/settings" className="ui-status ui-hide-xs" title={extension ? 'Extension is ready' : 'Extension is off'}>
            <span className={`ui-dot ${extension ? 'ok' : 'off'}`} aria-hidden />Extension<span className="sr-only">{extension ? 'ready' : 'off'}</span>
          </Link>
          <button type="button" className="ui-btn sm ui-only-lg" onClick={arrive} title="Demo only: pretend a customer sent files">
            <PaperPlaneTilt size={15} aria-hidden /> Simulate a message
          </button>
        </div>
      </header>

      <main className="ui-main" id="demo-main">
        <Routes>
          <Route index element={<TodayPage />} />
          <Route path="wa" element={<WhatsAppPage />} />
          <Route path="wa/:phone" element={<WhatsAppPage />} />
          <Route path="c" element={<CustomersPage />} />
          <Route path="c/:id" element={<CustomersPage />} />
          <Route path="forms" element={<FormsPage />} />
          <Route path="tools" element={<ToolsPage />} />
          <Route path="files" element={<FilesPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/demo" replace />} />
        </Routes>
      </main>

      {!deep && (
        <nav className="ui-bottomnav" aria-label="Main menu">
          {NAV.filter((n) => PHONE_BAR.includes(n.label)).map((n) => link(n, 'ui-bottomlink'))}
          <button type="button" className="ui-bottomlink" aria-current={['Forms', 'Files', 'Settings'].some((l) => NAV.find((n) => n.label === l)!.match(pathname)) ? 'page' : undefined} onClick={() => setMore(true)}>
            <DotsThreeOutline size={22} aria-hidden /><span>More</span>
          </button>
        </nav>
      )}
      <Dialog open={more} onClose={() => setMore(false)} title="More">
        <ul className="space-y-1">{NAV.filter((n) => !PHONE_BAR.includes(n.label)).map((n) => <li key={n.to}>{link(n, 'ui-row rounded-xl')}</li>)}</ul>
      </Dialog>

      <SearchDialog open={searching} onClose={() => setSearching(false)} />
      <Toasts />
    </div>
  );
}
