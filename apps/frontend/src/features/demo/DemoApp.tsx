/**
 * /demo: clickable prototype of the one-desk Hub, on made-up data (no API calls).
 * Shell: side menu (icon rail from 768 px, labels from 1280 px) or a bottom bar on phones, and a
 * top bar with one search and the WhatsApp / extension status.
 */
import { useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useMatch } from 'react-router-dom';
import { Camera, ChatsCircle, FileText, FolderOpen, Gear, Lightning, MagnifyingGlass, PaperPlaneTilt } from '@phosphor-icons/react';
import { useDemo, statusOf } from './store';
import { SearchDialog } from './Search';
import { Toasts } from './ui';
import Desk from './desk/Desk';
import FormsPage from './pages/FormsPage';
import ToolsPage from './pages/ToolsPage';
import FilesPage from './pages/FilesPage';
import SettingsPage from './pages/SettingsPage';
import './demo.css';

const NAV = [
  { to: '/demo', label: 'Desk', icon: ChatsCircle, match: (p: string) => p === '/demo' || p.startsWith('/demo/c/') },
  { to: '/demo/forms', label: 'Forms', icon: FileText, match: (p: string) => p.startsWith('/demo/forms') },
  { to: '/demo/tools', label: 'Photo & Print', icon: Camera, match: (p: string) => p.startsWith('/demo/tools') },
  { to: '/demo/settings', label: 'Settings', icon: Gear, match: (p: string) => p.startsWith('/demo/settings') },
];

export default function DemoApp() {
  const [searching, setSearching] = useState(false);
  const { pathname } = useLocation();
  const waiting = useDemo((s) => s.customers.filter((c) => statusOf(c) === 'new').length);
  const whatsapp = useDemo((s) => s.whatsapp);
  const extension = useDemo((s) => s.extension);
  const arrive = useDemo((s) => s.arrive);
  const inCustomer = !!useMatch('/demo/c/:id');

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
      {n.label === 'Desk' && waiting > 0 && <span className="ui-dot new" aria-label={`${waiting} with new documents`} />}
    </Link>
  );

  return (
    <div className="ui-app">
      <aside className="ui-side" aria-label="Main menu">
        <div className="ui-brand">
          <span className="ui-brand-mark"><Lightning size={18} weight="fill" aria-hidden /></span>
          <span className="hidden xl:inline pt-display text-[15px] font-bold tracking-tight">Cyber<span style={{ color: 'hsl(var(--marigold))' }}>Control</span></span>
        </div>
        <nav className="ui-sidenav">{NAV.map((n) => link(n, 'ui-sidelink'))}</nav>
        <div className="ui-sidefoot">
          <Link to="/demo/files" className="ui-sidelink" aria-current={pathname.startsWith('/demo/files') ? 'page' : undefined}>
            <FolderOpen size={20} aria-hidden /><span>All files</span>
          </Link>
        </div>
      </aside>

      <header className={`ui-top ${inCustomer ? 'ui-hide-phone' : ''}`}>
        <span className="ui-brand-mark ui-only-phone" style={{ background: 'hsl(var(--chrome))' }}><Lightning size={18} weight="fill" aria-hidden /></span>
        <button type="button" className="ui-searchbtn" onClick={() => setSearching(true)} aria-label="Search customers, phones and forms">
          <MagnifyingGlass size={18} aria-hidden />
          <span className="flex-1 truncate">Search customer, phone or form</span>
          <span className="ui-kbd hidden md:inline">Ctrl K</span>
        </button>
        <div className="ml-auto flex items-center gap-2">
          <span className="ui-status" title={whatsapp ? 'WhatsApp is linked' : 'WhatsApp is not linked'}>
            <span className={`ui-dot ${whatsapp ? 'ok' : 'off'}`} aria-hidden /><span className="hidden sm:inline">WhatsApp</span>
            <span className="sr-only">{whatsapp ? 'linked' : 'not linked'}</span>
          </span>
          <span className="ui-status ui-hide-xs" title={extension ? 'Extension is ready' : 'Extension is off'}>
            <span className={`ui-dot ${extension ? 'ok' : 'off'}`} aria-hidden />Extension
            <span className="sr-only">{extension ? 'ready' : 'off'}</span>
          </span>
          <button type="button" className="ui-btn sm ui-only-lg" onClick={arrive} title="Demo only: pretend a customer sent documents">
            <PaperPlaneTilt size={15} aria-hidden /> Simulate a document
          </button>
        </div>
      </header>

      <main className="ui-main" id="demo-main">
        <Routes>
          <Route index element={<Desk />} />
          <Route path="c/:id" element={<Desk />} />
          <Route path="forms" element={<FormsPage />} />
          <Route path="tools" element={<ToolsPage />} />
          <Route path="files" element={<FilesPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/demo" replace />} />
        </Routes>
      </main>

      {!inCustomer && <nav className="ui-bottomnav" aria-label="Main menu">{NAV.map((n) => link(n, 'ui-bottomlink'))}</nav>}

      <SearchDialog open={searching} onClose={() => setSearching(false)} />
      <Toasts />
    </div>
  );
}
