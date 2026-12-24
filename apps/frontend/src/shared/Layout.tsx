/**
 * Hub shell: a menu with words (Today, WhatsApp, Customers, Forms, Photo & Print, Files, Settings).
 * Tablet and desktop: a side menu that is always visible (labels under icons up to 1279 px, full rows
 * from 1280 px). Phones: a slim top strip and a bottom menu with the four daily screens plus "More".
 * Deep phone screens (an open customer, a photo or PDF tool, an open WhatsApp chat) hide the bottom
 * menu so the page can use the bottom edge for its own buttons. Styles: shell.css.
 */
import { Link, Outlet, useLocation } from 'react-router-dom';
import { memo, useEffect, useState } from 'react';
import {
  Camera, ChatsCircle, DotsThreeOutline, FileText, FolderOpen, Gear, House,
  Lightning, SignOut, UserCircle, Users, X, type Icon,
} from '@phosphor-icons/react';
import { useAuthStore } from '../features/auth/store';
import { extensionBridge } from './extensionBridge';
import { readWaUnread, WA_UNREAD_EVENT } from './hubNav';
import VerifyBanner from './VerifyBanner';
import LocationBanner from './LocationBanner';
import './shell.css';

/** Full-bleed panes: no main padding, the page owns its scroll areas. */
const FULL_BLEED = new Set(['/app/files', '/app/whatsapp', '/app/photos/doc-print', '/app/photos/printdoc']);
/** Two-pane pages (list + open item) that use a wide screen instead of the 72 rem column. */
const WIDE_PREFIXES = ['/app/customers'];

type NavEntry = {
  to: string;
  label: string;
  icon: Icon;
  match: (p: string) => boolean;
};

const under = (base: string) => (p: string) => p === base || p.startsWith(`${base}/`);

const NAV: NavEntry[] = [
  { to: '/app', label: 'Today', icon: House, match: (p) => p === '/app' || p === '/app/' },
  { to: '/app/whatsapp', label: 'WhatsApp', icon: ChatsCircle, match: under('/app/whatsapp') },
  { to: '/app/customers', label: 'Customers', icon: Users, match: under('/app/customers') },
  { to: '/app/forms', label: 'Forms', icon: FileText, match: under('/app/forms') },
  { to: '/app/photos', label: 'Photo & Print', icon: Camera, match: under('/app/photos') },
  { to: '/app/files', label: 'Files', icon: FolderOpen, match: under('/app/files') },
  { to: '/app/settings', label: 'Settings', icon: Gear, match: under('/app/settings') },
];
// Hub admins only manage Operators (learning and config live in owner-panel).
const ADMIN_NAV: NavEntry[] = [
  { to: '/admin/operators', label: 'Operators', icon: UserCircle, match: under('/admin') },
];
const PHONE_BAR = ['/app', '/app/whatsapp', '/app/customers', '/app/photos'];

/** Phone screens that fill the screen and bring their own bottom buttons. */
function isDeep(pathname: string) {
  return /^\/app\/customers\/[^/]+/.test(pathname) || /^\/app\/photos\/.+/.test(pathname);
}

type ExtState = 'unknown' | 'connecting' | 'connected' | 'disconnected';

function useExtension() {
  const [status, setStatus] = useState<ExtState>('unknown');
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => extensionBridge.onStatus((s, v) => { setStatus(s); setVersion(v); }), []);
  return { status, version };
}

const ExtensionStatus = memo(() => {
  const { status, version } = useExtension();
  const dot = status === 'connected' ? 'ok' : status === 'connecting' ? 'wait' : status === 'disconnected' ? 'off' : '';
  const label = status === 'connected' ? `Extension v${version || '?'}` : status === 'connecting' ? 'Connecting…' : status === 'disconnected' ? 'Extension off' : 'Checking…';
  return (
    <div className="hub-ext" title={label} role="status">
      <span className={`hub-dot ${dot}`} aria-hidden />
      <span className="hub-ext-label">{label}</span>
    </div>
  );
});

function useWaUnread() {
  const [n, setN] = useState(readWaUnread);
  useEffect(() => {
    const update = () => setN(readWaUnread());
    window.addEventListener(WA_UNREAD_EVENT, update);
    window.addEventListener('storage', update);
    return () => { window.removeEventListener(WA_UNREAD_EVENT, update); window.removeEventListener('storage', update); };
  }, []);
  return n;
}

function NavLinkItem({ n, cls, pathname, unread, onNavigate }: { n: NavEntry; cls: string; pathname: string; unread: number; onNavigate?: () => void }) {
  const active = n.match(pathname);
  const NavIcon = n.icon;
  const count = n.to === '/app/whatsapp' && unread > 0 ? unread : 0;
  return (
    <Link to={n.to} className={cls} aria-current={active ? 'page' : undefined} onClick={onNavigate}>
      <NavIcon size={22} weight={active ? 'fill' : 'regular'} aria-hidden />
      <span>{n.label}</span>
      {count > 0 && <span className="hub-count" aria-label={`${count} unread`}>{count > 99 ? '99+' : count}</span>}
    </Link>
  );
}

function Brand() {
  return (
    <>
      <span className="hub-brand-mark"><Lightning size={18} weight="fill" aria-hidden /></span>
      <span className="hub-brand-word pt-display text-[15px] font-bold tracking-tight">
        Cyber<span style={{ color: 'hsl(var(--marigold))' }}>Control</span>
      </span>
    </>
  );
}

function MoreSheet({ items, pathname, unread, user, onLogout, onClose }: {
  items: NavEntry[]; pathname: string; unread: number; user: any; onLogout: () => void; onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="hub-sheet-backdrop" onClick={onClose} aria-hidden />
      <div className="hub-sheet" role="dialog" aria-modal="true" aria-label="More">
        <div className="hub-sheet-grip" aria-hidden />
        <div className="flex items-center justify-between px-3 pb-2">
          <p className="text-base font-bold">More</p>
          <button type="button" className="pt-toolbtn" onClick={onClose} aria-label="Close menu"><X size={20} aria-hidden /></button>
        </div>
        <ul>
          {items.map((n) => (
            <li key={n.to}><NavLinkItem n={n} cls="hub-sheetlink" pathname={pathname} unread={unread} onNavigate={onClose} /></li>
          ))}
        </ul>
        <div className="mt-2 pt-2 border-t" style={{ borderColor: 'hsl(var(--pt-border))' }}>
          <ExtensionStatus />
          <div className="flex items-center gap-3 px-3 py-2">
            <span className="hub-avatar" aria-hidden style={{ color: 'hsl(18 85% 38%)', background: 'hsl(var(--marigold) / 0.16)' }}>{user?.name?.[0]?.toUpperCase() || '?'}</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold truncate">{user?.name || 'Operator'}</p>
              <p className="text-xs capitalize" style={{ color: 'hsl(var(--pt-muted))' }}>{user?.role}</p>
            </div>
            <button type="button" className="hub-sheetlink !w-auto" onClick={onLogout}>
              <SignOut size={20} aria-hidden /> Log out
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

export default function Layout() {
  const { user, logout } = useAuthStore();
  const { pathname } = useLocation();
  const unread = useWaUnread();
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [pathname]);

  const fullBleed = FULL_BLEED.has(pathname) || pathname.startsWith('/app/photos/pdf');
  const wide = WIDE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const deep = isDeep(pathname);
  const nav = user?.role === 'admin' ? [...NAV, ...ADMIN_NAV] : NAV;
  const moreItems = nav.filter((n) => !PHONE_BAR.includes(n.to));
  const moreActive = moreItems.some((n) => n.match(pathname));

  return (
    <div className="hub-app pt-paper" data-deep={deep ? '1' : undefined}>
      <aside className="hub-side" aria-label="Main menu">
        <div className="hub-brand"><Brand /></div>
        <nav className="hub-sidenav">
          {NAV.map((n) => <NavLinkItem key={n.to} n={n} cls="hub-sidelink" pathname={pathname} unread={unread} />)}
          {user?.role === 'admin' && (
            <>
              <p className="hub-sidelabel">Admin</p>
              {ADMIN_NAV.map((n) => <NavLinkItem key={n.to} n={n} cls="hub-sidelink" pathname={pathname} unread={unread} />)}
            </>
          )}
        </nav>
        <div className="hub-sidefoot">
          <ExtensionStatus />
          <div className="hub-me">
            <span className="hub-avatar" title={user?.name || 'Operator'} aria-hidden>{user?.name?.[0]?.toUpperCase() || '?'}</span>
            <div className="hub-me-text">
              <p className="text-xs font-semibold truncate text-white">{user?.name}</p>
              <p className="text-[10px] capitalize" style={{ color: 'rgb(255 255 255 / 0.55)' }}>{user?.role}</p>
            </div>
            <button type="button" className="hub-iconbtn" onClick={logout} title="Log out" aria-label="Log out">
              <SignOut size={18} aria-hidden />
            </button>
          </div>
        </div>
      </aside>

      <header className="hub-top">
        <Link to="/app" className="flex items-center gap-2" aria-label="CyberControl, go to Today">
          <span className="hub-brand-mark"><Lightning size={16} weight="fill" aria-hidden /></span>
          <span className="pt-display text-sm font-bold tracking-tight text-white">
            Cyber<span style={{ color: 'hsl(var(--marigold))' }}>Control</span>
          </span>
        </Link>
        <ExtensionStatus />
      </header>

      <main className={`hub-main ${fullBleed ? 'bleed' : 'padded'}`}>
        {!fullBleed && (
          <>
            <VerifyBanner />
            <LocationBanner />
          </>
        )}
        <div className={fullBleed ? 'flex-1 min-h-0 flex flex-col' : `mx-auto w-full ${wide ? 'max-w-[100rem]' : 'max-w-6xl'}`}>
          <Outlet />
        </div>
      </main>

      <nav className="hub-bottomnav" aria-label="Main menu">
        {NAV.filter((n) => PHONE_BAR.includes(n.to)).map((n) => (
          <NavLinkItem key={n.to} n={n} cls="hub-bottomlink" pathname={pathname} unread={unread} />
        ))}
        <button
          type="button"
          className="hub-bottomlink"
          aria-current={moreActive ? 'page' : undefined}
          aria-haspopup="dialog"
          aria-expanded={more}
          onClick={() => setMore(true)}
        >
          <DotsThreeOutline size={22} weight={moreActive ? 'fill' : 'regular'} aria-hidden />
          <span>More</span>
        </button>
      </nav>

      {more && (
        <MoreSheet items={moreItems} pathname={pathname} unread={unread} user={user} onLogout={logout} onClose={() => setMore(false)} />
      )}
    </div>
  );
}
