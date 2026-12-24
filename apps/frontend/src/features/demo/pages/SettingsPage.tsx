/** Settings: connections first (WhatsApp, extension, Drive), then shop, people, look, and demo controls. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CaretRight, GoogleChromeLogo, FolderOpen, GoogleDriveLogo, MapPin, Moon, PaperPlaneTilt, Users, WhatsappLogo } from '@phosphor-icons/react';
import { getThemePreference, setThemePreference, type ThemePreference } from '../../../shared/theme';
import { useDemo } from '../store';

export default function SettingsPage() {
  const whatsapp = useDemo((s) => s.whatsapp);
  const extension = useDemo((s) => s.extension);
  const toggle = useDemo((s) => s.toggle);
  const arrive = useDemo((s) => s.arrive);
  const [theme, setTheme] = useState<ThemePreference>(getThemePreference());

  const Row = ({ icon, title, sub, right }: { icon: React.ReactNode; title: string; sub: string; right: React.ReactNode }) => (
    <li className="flex items-center gap-3 px-4 py-3 min-h-[4rem]">
      <span className="ui-avatar" aria-hidden>{icon}</span>
      <span className="flex-1 min-w-0"><span className="block text-[15px] font-semibold">{title}</span><span className="block text-[13px] ui-muted">{sub}</span></span>
      {right}
    </li>
  );

  return (
    <div className="ui-page max-w-3xl space-y-6">
      <h1 className="ui-title text-[24px]">Settings</h1>

      <section aria-labelledby="s-conn">
        <h2 id="s-conn" className="ui-eyebrow mb-2">Connections</h2>
        <ul className="ui-card ui-list overflow-hidden">
          <Row icon={<WhatsappLogo size={22} />} title="WhatsApp" sub={whatsapp ? 'Linked. Documents arrive on the Desk.' : 'Not linked. Scan the QR code with the shop phone.'}
            right={<button type="button" className={`ui-btn sm ${whatsapp ? '' : 'wa'}`} onClick={() => toggle('whatsapp')}>{whatsapp ? 'Unlink' : 'Link'}</button>} />
          <Row icon={<GoogleChromeLogo size={22} />} title="Chrome extension" sub={extension ? 'Ready to fill forms' : 'Off. Open Chrome with CyberControl signed in.'}
            right={<button type="button" className="ui-btn sm" onClick={() => toggle('extension')}>{extension ? 'Turn off (demo)' : 'Turn on (demo)'}</button>} />
          <Row icon={<GoogleDriveLogo size={22} />} title="Google Drive" sub="Connected. Files are kept safe." right={<span className="ui-badge ready">On</span>} />
        </ul>
      </section>

      <section aria-labelledby="s-shop">
        <h2 id="s-shop" className="ui-eyebrow mb-2">Shop</h2>
        <ul className="ui-card ui-list overflow-hidden">
          <Row icon={<MapPin size={22} />} title="Shop location" sub="Hilsa, Nalanda. Used to suggest villages." right={<CaretRight size={18} className="ui-muted" aria-hidden />} />
          <Row icon={<Users size={22} />} title="Operators" sub="2 people can use this shop's account" right={<CaretRight size={18} className="ui-muted" aria-hidden />} />
          <li><Link to="/demo/files" className="flex items-center gap-3 px-4 py-3 min-h-[4rem]">
            <span className="ui-avatar" aria-hidden><FolderOpen size={22} /></span>
            <span className="flex-1"><span className="block text-[15px] font-semibold">All files</span><span className="block text-[13px] ui-muted">Every document of every customer</span></span>
            <CaretRight size={18} className="ui-muted" aria-hidden />
          </Link></li>
        </ul>
      </section>

      <section aria-labelledby="s-look">
        <h2 id="s-look" className="ui-eyebrow mb-2">Look</h2>
        <div className="ui-card p-4 flex items-center gap-3 flex-wrap">
          <Moon size={20} className="ui-muted" aria-hidden /><span className="text-[15px] font-semibold flex-1">Theme</span>
          <div className="ui-chips" role="group" aria-label="Theme">
            {(['light', 'dark', 'system'] as ThemePreference[]).map((t) => (
              <button key={t} type="button" className="ui-chip" aria-pressed={theme === t} onClick={() => { setThemePreference(t); setTheme(t); }}>
                {t === 'system' ? 'Same as phone' : t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="s-demo">
        <h2 id="s-demo" className="ui-eyebrow mb-2">Demo only</h2>
        <div className="ui-card p-4 space-y-2">
          <p className="text-[13px] ui-muted">This prototype uses made-up customers. Reload the page to start again.</p>
          <button type="button" className="ui-btn" onClick={arrive}><PaperPlaneTilt size={16} aria-hidden /> Simulate a WhatsApp document</button>
        </div>
      </section>
    </div>
  );
}
