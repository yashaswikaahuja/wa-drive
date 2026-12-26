/**
 * Settings (/app/settings). What an operator checks first comes first:
 * Connections (WhatsApp, the Chrome extension, Google Drive), then the account, contact
 * verification, how the Hub looks, the AI privacy gate (admins), AI apps in the Hub (AiAppsCard), and About.
 * Styles: settings.css.
 */
import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  User, GoogleDriveLogo, SignOut, SealCheck, WarningCircle, EnvelopeSimple, Phone, PencilSimple,
  Key, MoonStars, Sun, Desktop, WhatsappLogo, PuzzlePiece, PlugsConnected, ShieldCheck, Info, X,
} from '@phosphor-icons/react';
import api, { API_URL, SOCKET_URL } from '../../shared/api';
import { useAuthStore } from '../../features/auth/store';
import PageHeader from '../../shared/PageHeader';
import { VerifyModal, type VerifyStatus, type Channel } from '../../shared/VerifyBanner';
import { toast } from '../../shared/toast';
import { useReveal } from '../../shared/useReveal';
import { extensionBridge } from '../../shared/extensionBridge';
import {
  getThemePreference,
  setThemePreference,
  type ThemePreference,
} from '../../shared/theme';
import AiAppsCard from './AiAppsCard';
import './settings.css';

const THEME_OPTIONS: { id: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { id: 'light', label: 'Light', Icon: Sun },
  { id: 'dark', label: 'Dark', Icon: MoonStars },
  { id: 'system', label: 'Same as device', Icon: Desktop },
];

type ExtStatus = 'unknown' | 'connecting' | 'connected' | 'disconnected';

export default function Settings() {
  const { user, logout, setUser } = useAuthStore();
  const isAdmin = user?.role === 'admin';
  const [driveStatus, setDriveStatus] = useState<'disconnected' | 'connected' | 'loading'>('loading');
  // Google refused the saved sign-in (invalid_grant); the backend stops using it until Drive is linked again.
  const [driveRevoked, setDriveRevoked] = useState(false);
  const [waStatus, setWaStatus] = useState<'loading' | 'linked' | 'not-linked'>('loading');
  const [ext, setExt] = useState<{ status: ExtStatus; version: string | null }>({ status: 'unknown', version: null });
  const [vstatus, setVstatus] = useState<VerifyStatus | null>(null);
  const [verifyChannel, setVerifyChannel] = useState<Channel | null>(null);
  const [themePref, setThemePref] = useState<ThemePreference>(() => getThemePreference());
  const [profilePolicy, setProfilePolicy] = useState(false);
  const [profilePolicyLoading, setProfilePolicyLoading] = useState(true);
  const [profilePolicySaving, setProfilePolicySaving] = useState(false);
  const [profileConsents, setProfileConsents] = useState<any[]>([]);
  const [profileConsentsLoading, setProfileConsentsLoading] = useState(true);
  const { reveal } = useReveal();

  useEffect(() => extensionBridge.onStatus((status, version) => setExt({ status, version })), []);

  useEffect(() => {
    api.get('/whatsapp/status', { skipErrorToast: true } as any)
      .then((r) => setWaStatus(r.data?.connected ? 'linked' : 'not-linked'))
      .catch(() => setWaStatus('not-linked'));
  }, []);

  const loadVerify = useCallback(() => {
    api.get('/auth/verify-status', { skipErrorToast: true } as any).then(r => setVstatus(r.data)).catch(() => setVstatus(null));
  }, []);
  useEffect(() => { loadVerify(); }, [loadVerify]);

  // Refresh hasPassword from /auth/me (Google login responses omit it).
  useEffect(() => {
    api.get('/auth/me', { skipErrorToast: true } as any).then((r) => {
      const u = r.data;
      const cur = useAuthStore.getState().user;
      if (!cur || !u) return;
      setUser({
        ...cur,
        id: u.id || cur.id,
        workspaceId: u.workspace_id || cur.workspaceId,
        name: u.name ?? cur.name,
        email: u.email ?? cur.email,
        role: u.role ?? cur.role,
        hasPassword: !!u.has_password,
      });
    }).catch(() => {});
  }, [setUser]);

  const onContactSaved = useCallback((channel: Channel, value: string) => {
    loadVerify();
    if (channel === 'email') {
      const u = useAuthStore.getState().user;
      if (u) useAuthStore.getState().setUser({ ...u, email: value });
    }
  }, [loadVerify]);

  useEffect(() => {
    api.get('/privacy/profile-policy', { skipErrorToast: true } as any)
      .then(r => setProfilePolicy(r.data?.allowMcpProfileRead === true))
      .catch(() => setProfilePolicy(false))
      .finally(() => setProfilePolicyLoading(false));
  }, []);

  const loadProfileConsents = useCallback(() => {
    api.get('/privacy/consents', { skipErrorToast: true } as any)
      .then(r => setProfileConsents(Array.isArray(r.data?.consents) ? r.data.consents : []))
      .catch(() => setProfileConsents([]))
      .finally(() => setProfileConsentsLoading(false));
  }, []);
  useEffect(() => { loadProfileConsents(); }, [loadProfileConsents]);

  async function revokeProfileConsent(id: string) {
    try {
      await api.delete('/privacy/consents/' + encodeURIComponent(id), { skipErrorToast: true } as any);
      toast.success('Profile access grant revoked');
      loadProfileConsents();
    } catch (e: any) {
      toast.error(e.response?.data?.error || 'Could not revoke profile access');
    }
  }

  async function updateProfilePolicy(enabled: boolean) {
    setProfilePolicySaving(true);
    try {
      const r = await api.patch('/privacy/profile-policy', { allowMcpProfileRead: enabled }, { skipErrorToast: true } as any);
      setProfilePolicy(r.data?.allowMcpProfileRead === true);
      loadProfileConsents();
      toast.success(enabled ? 'AI agents may now ask to read customer profiles' : 'AI agents can no longer read customer profiles');
    } catch (e: any) {
      toast.error(e.response?.data?.error || 'Could not update privacy policy');
    } finally {
      setProfilePolicySaving(false);
    }
  }

  useEffect(() => {
    api.get('/drive/status')
      .then(r => { setDriveStatus(r.data.connected ? 'connected' : 'disconnected'); setDriveRevoked(!r.data.connected && r.data.revoked === true); })
      .catch(() => setDriveStatus('disconnected'));
  }, []);

  useEffect(() => {
    const apiOrigin = (() => { try { return new URL(SOCKET_URL).origin; } catch { return ''; } })();
    function onMessage(e: MessageEvent) {
      if (apiOrigin && e.origin !== apiOrigin) return;
      if (e.data?.type === 'DRIVE_CONNECTED') { setDriveStatus('connected'); setDriveRevoked(false); }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  async function connectDrive() {
    setDriveStatus('loading');
    // Open the window now, inside the click, so the popup blocker allows it; point it at
    // Google once the server has signed a consent URL for this admin's workspace.
    const popup = window.open('', 'drive-auth', 'width=500,height=600,left=200,top=100');
    if (!popup) {
      toast.error('Allow pop-ups for this site, then click Connect Drive again.');
      setDriveStatus('disconnected');
      return;
    }
    let url = '';
    try {
      const r = await api.post('/drive/auth-url', {}, { skipErrorToast: true } as any);
      url = r.data?.url || '';
    } catch (e: any) {
      // A backend from before this change has no /drive/auth-url yet (deploy window).
      if (e?.response?.status === 404) {
        const token = useAuthStore.getState().accessToken || '';
        const payload = token.split('.')[1];
        const wsId = payload ? JSON.parse(atob(payload)).workspaceId || '' : '';
        if (wsId) url = SOCKET_URL + '/api/drive/auth?workspace=' + wsId;
      }
    }
    if (!url) {
      popup.close();
      toast.error('Could not start Google Drive connect. Please try again.');
      setDriveStatus('disconnected');
      return;
    }
    popup.location.href = url;
    // Never read popup.closed — COOP against Google's OAuth origin logs a console error
    // even inside try/catch. Completion is via postMessage (DRIVE_CONNECTED) and status polls.
    const finish = () => {
      api.get('/drive/status')
        .then(r => { setDriveStatus(r.data.connected ? 'connected' : 'disconnected'); setDriveRevoked(!r.data.connected && r.data.revoked === true); })
        .catch(() => setDriveStatus('disconnected'));
    };
    const timer = setInterval(finish, 2000);
    setTimeout(() => clearInterval(timer), 120_000);
  }

  const activeGrants = profileConsents.filter(
    (grant) => grant.action === 'read_customer_profile' && !grant.revokedAt && new Date(grant.expiresAt).getTime() > Date.now(),
  );
  const extLabel = ext.status === 'connected'
    ? `Ready${ext.version ? ` · v${ext.version}` : ''}`
    : ext.status === 'connecting' ? 'Connecting…' : ext.status === 'disconnected' ? 'Not connected' : 'Checking…';

  return (
    <div className="st-page">
      <div style={reveal(0)}>
        <PageHeader title="Settings" subtitle="Connections, your account and how the Hub looks." />
      </div>

      <div className="st-grid">
        {/* Connections: the three things that must work for the day's work. */}
        <section className="hub-card st-card st-wide" style={reveal(1)} aria-labelledby="st-conn">
          <div className="st-cardhead">
            <PlugsConnected size={18} aria-hidden />
            <h2 id="st-conn">Connections</h2>
          </div>
          <p className="st-hint">Customers' files arrive through WhatsApp and are kept in Google Drive. The extension fills forms in Chrome.</p>
          <div className="st-rows">
            <div className="st-row">
              <span className="st-row-icon" aria-hidden><WhatsappLogo size={20} weight="fill" style={{ color: 'hsl(var(--whatsapp))' }} /></span>
              <div className="min-w-0 flex-1">
                <p className="st-label">WhatsApp</p>
                <p className="st-sub">The cafe number customers send documents to.</p>
              </div>
              <div className="st-actions">
              <span className={`hub-status dot ${waStatus === 'linked' ? 'ok' : waStatus === 'loading' ? 'muted' : 'off'}`} role="status">
                {waStatus === 'linked' ? 'Linked' : waStatus === 'loading' ? 'Checking…' : 'Not linked'}
              </span>
              <Link to="/app/whatsapp" className="hub-btn sm">{waStatus === 'not-linked' && isAdmin ? 'Link' : 'Open'}</Link>
              </div>
            </div>
            <div className="st-row">
              <span className="st-row-icon" aria-hidden><PuzzlePiece size={20} /></span>
              <div className="min-w-0 flex-1">
                <p className="st-label">Chrome extension</p>
                <p className="st-sub">
                  {ext.status === 'connected'
                    ? 'Fills government forms with the customer\'s details.'
                    : 'Open Chrome with the CyberControl extension and sign in to it.'}
                </p>
              </div>
              <div className="st-actions"><span className={`hub-status dot ${ext.status === 'connected' ? 'ok' : ext.status === 'disconnected' ? 'off' : 'wait'}`} role="status">{extLabel}</span></div>
            </div>
            <div className="st-row">
              <span className="st-row-icon" aria-hidden><GoogleDriveLogo size={20} weight="fill" style={{ color: 'hsl(var(--wa-avatar-fg))' }} /></span>
              <div className="min-w-0 flex-1">
                <p className="st-label">Google Drive</p>
                <p className="st-sub">{driveRevoked ? 'Google stopped Drive access, so new WhatsApp files are waiting. Connect Drive again to save them.' : 'Where WhatsApp files are saved.'}</p>
              </div>
              <div className="st-actions">
              <span className={`hub-status dot ${driveStatus === 'connected' ? 'ok' : driveStatus === 'loading' ? 'muted' : 'off'}`} role="status">
                {driveStatus === 'connected' ? 'Connected' : driveStatus === 'loading' ? 'Checking…' : 'Not connected'}
              </span>
              {isAdmin ? (
                <button type="button" onClick={connectDrive} disabled={driveStatus === 'loading'} className={`hub-btn sm ${driveStatus === 'connected' ? '' : 'primary'}`}>
                  {driveStatus === 'connected' ? 'Reconnect' : 'Connect Drive'}
                </button>
              ) : (
                <span className="st-sub">Managed by an admin</span>
              )}
              </div>
            </div>
          </div>
        </section>

        {/* Account */}
        <section className="hub-card st-card" style={reveal(2)} aria-labelledby="st-account">
          <div className="st-cardhead">
            <User size={18} aria-hidden />
            <h2 id="st-account">Account</h2>
          </div>
          <div className="st-rows">
            <div className="st-row">
              <span className="st-row-icon" aria-hidden style={{ background: 'hsl(var(--marigold) / 0.16)', color: 'hsl(var(--accent-ink))', fontWeight: 700 }}>
                {user?.name?.[0]?.toUpperCase() || '?'}
              </span>
              <div className="min-w-0 flex-1">
                <p className="st-label truncate">{user?.name || 'Operator'}</p>
                <p className="st-sub truncate">{user?.email}</p>
              </div>
              <span className="hub-status muted capitalize">{user?.role}</span>
            </div>
            <PasswordPanel
              hasPassword={!!user?.hasPassword}
              verifyStatus={vstatus}
              onChanged={() => {
                const u = useAuthStore.getState().user;
                if (u) setUser({ ...u, hasPassword: true });
              }}
            />
            <div className="st-row">
              <button type="button" onClick={logout} className="hub-btn danger">
                <SignOut size={16} aria-hidden /> Sign out
              </button>
            </div>
          </div>
        </section>

        {/* Contact verification */}
        <section className="hub-card st-card" style={reveal(3)} aria-labelledby="st-contact">
          <div className="st-cardhead">
            <SealCheck size={18} aria-hidden />
            <h2 id="st-contact">Contact verification</h2>
          </div>
          <p className="st-hint">Used to send sign-in and password codes.</p>
          <div className="st-rows">
            <ContactRow channel="email" Icon={EnvelopeSimple} label="Email"
              value={vstatus?.email ?? user?.email ?? null} verified={!!vstatus?.emailVerified}
              statusKnown={vstatus !== null}
              canVerify={!!(vstatus?.canVerifyEmail && vstatus?.email && !vstatus?.emailVerified)}
              onVerify={() => setVerifyChannel('email')} onSaved={onContactSaved} />
            <ContactRow channel="phone" Icon={Phone} label="WhatsApp number"
              value={vstatus?.phone ?? null} verified={!!vstatus?.phoneVerified}
              statusKnown={vstatus !== null}
              canVerify={!!(vstatus?.canVerifyPhone && vstatus?.phone && !vstatus?.phoneVerified)}
              onVerify={() => setVerifyChannel('phone')} onSaved={onContactSaved} />
          </div>
        </section>

        {/* Appearance */}
        <section className="hub-card st-card" style={reveal(4)} aria-labelledby="st-theme">
          <div className="st-cardhead">
            <MoonStars size={18} aria-hidden />
            <h2 id="st-theme">Appearance</h2>
          </div>
          <p className="st-hint">Dark is easier on the eyes in a dim shop.</p>
          <div className="st-theme" role="radiogroup" aria-labelledby="st-theme">
            {THEME_OPTIONS.map(({ id, label, Icon }) => {
              const active = themePref === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    setThemePref(id);
                    setThemePreference(id);
                  }}
                >
                  <Icon size={20} weight={active ? 'fill' : 'regular'} aria-hidden />
                  {label}
                </button>
              );
            })}
          </div>
        </section>

        {/* About */}
        <section className="hub-card st-card" style={reveal(5)} aria-labelledby="st-about">
          <div className="st-cardhead">
            <Info size={18} aria-hidden />
            <h2 id="st-about">About</h2>
          </div>
          <p className="st-hint">Share these with support if something does not work.</p>
          <div className="st-rows">
            <div className="st-row">
              <div className="min-w-0 flex-1">
                <p className="st-sub">Server</p>
                <p className="st-value font-mono text-[13px] truncate">{API_URL}</p>
              </div>
            </div>
            <div className="st-row">
              <div className="min-w-0 flex-1">
                <p className="st-sub">Workspace</p>
                <p className="st-value font-mono text-[13px]">{user?.workspaceId?.slice(0, 8) || '—'}</p>
              </div>
            </div>
          </div>
        </section>

        {/* AI privacy gate */}
        <section className="hub-card st-card st-wide" style={reveal(6)} aria-labelledby="st-ai">
          <div className="st-cardhead">
            <ShieldCheck size={18} aria-hidden />
            <h2 id="st-ai">AI assistants and customer data</h2>
          </div>
          <p className="st-hint">
            Connected AI agents (MCP) can help fill forms. Allow them to ask for customer profile details here.
            Each agent session and each customer still needs your approval in the extension.
          </p>
          <div className="st-rows">
            <div className="st-row">
              <div className="min-w-0 flex-1">
                <p className="st-label" id="st-ai-switch">Let AI agents ask for customer profiles</p>
                <p className="st-sub">
                  {profilePolicyLoading ? 'Checking…' : profilePolicy ? 'Allowed for this workspace' : 'Off (default)'}
                  {!isAdmin && ' · only an admin can change this'}
                </p>
              </div>
              {isAdmin ? (
                <button
                  type="button"
                  role="switch"
                  className="hub-switch"
                  aria-checked={profilePolicy}
                  aria-labelledby="st-ai-switch"
                  disabled={profilePolicyLoading || profilePolicySaving}
                  onClick={() => updateProfilePolicy(!profilePolicy)}
                />
              ) : (
                <span className={`hub-status dot ${profilePolicy ? 'ok' : 'muted'}`}>{profilePolicy ? 'On' : 'Off'}</span>
              )}
            </div>
            <div className="st-row !items-start">
              <div className="min-w-0 flex-1">
                <p className="st-label">Access given now</p>
                {profileConsentsLoading ? (
                  <p className="st-sub">Loading…</p>
                ) : activeGrants.length === 0 ? (
                  <p className="st-sub">No agent can read a profile right now.</p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {activeGrants.map((grant) => (
                      <li key={grant.id} className="flex items-center gap-3 rounded-xl px-3 py-2" style={{ background: 'hsl(var(--pt-secondary) / 0.6)' }}>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-semibold truncate" style={{ color: 'hsl(var(--ink))' }}>
                            {grant.recipientId || 'AI agent'} · {String(grant.dataSubjectId || 'Customer').slice(0, 12)}
                          </p>
                          <p className="st-sub">
                            {Array.isArray(grant.fields) ? grant.fields.join(', ') : 'Some fields'} · until {new Date(grant.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </p>
                        </div>
                        <button type="button" onClick={() => revokeProfileConsent(grant.id)} className="hub-btn sm danger">Revoke</button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
          <p className="st-hint !pt-3 !pb-4">
            Passwords, OTPs, CAPTCHA answers and payment details are never given to AI agents. Sharing a screenshot is a separate permission.
          </p>
        </section>

        {/* Hub tools for AI apps (ADR-0015) */}
        <AiAppsCard isAdmin={isAdmin} userId={user?.id || ''} style={reveal(7)} />
      </div>

      {verifyChannel && vstatus && (
        <VerifyModal pending={[verifyChannel]} status={vstatus} onClose={() => setVerifyChannel(null)} onChanged={loadVerify} />
      )}
    </div>
  );
}

function PasswordPanel({
  hasPassword,
  verifyStatus,
  onChanged,
}: {
  hasPassword: boolean;
  verifyStatus: VerifyStatus | null;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="st-row">
      <span className="st-row-icon" aria-hidden><Key size={18} /></span>
      <div className="min-w-0 flex-1">
        <p className="st-label">Password</p>
        <p className="st-sub">
          {hasPassword
            ? 'Set. Used to sign in with email and in the CLI.'
            : 'Not set. Create one to sign in with email or the CLI.'}
        </p>
      </div>
      <button type="button" onClick={() => setOpen(true)} className={`hub-btn sm ${hasPassword ? '' : 'primary'}`}>
        {hasPassword ? 'Change' : 'Create'}
      </button>
      {open && createPortal(
        <PasswordModal
          hasPassword={hasPassword}
          verifyStatus={verifyStatus}
          onClose={() => setOpen(false)}
          onChanged={() => { onChanged(); setOpen(false); }}
        />,
        document.body,
      )}
    </div>
  );
}

function PasswordModal({
  hasPassword,
  verifyStatus,
  onClose,
  onChanged,
}: {
  hasPassword: boolean;
  verifyStatus: VerifyStatus | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const email = verifyStatus?.email || useAuthStore.getState().user?.email || '';
  const phone = verifyStatus?.phone || '';
  const [channel, setChannel] = useState<'email' | 'phone'>(email ? 'email' : 'phone');
  const [otpSent, setOtpSent] = useState(false);
  const [code, setCode] = useState('');
  const [masked, setMasked] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function sendOtp() {
    setErr('');
    setBusy(true);
    try {
      const r = await api.post('/auth/password/request-otp', { channel }, { skipErrorToast: true } as any);
      setOtpSent(true);
      setMasked(r.data?.masked || '');
      toast.success(channel === 'email' ? 'Code sent to your email' : 'Code sent to your WhatsApp');
    } catch (e: any) {
      setErr(e.response?.data?.error || 'Could not send code');
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (next.length < 8) { setErr('Password must be at least 8 characters'); return; }
    if (next !== confirm) { setErr('Passwords do not match'); return; }
    if (hasPassword && !code.trim()) { setErr('Enter the verification code'); return; }
    setBusy(true);
    try {
      await api.patch('/auth/password', {
        password: next,
        ...(hasPassword ? { channel, code: code.trim() } : {}),
      }, { skipErrorToast: true } as any);
      toast.success(hasPassword ? 'Password updated' : 'Password created — you can sign in with email now');
      onChanged();
    } catch (e: any) {
      setErr(e.response?.data?.error || 'Could not save password');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="hub-overlay sheet" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="hub-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="st-pw-title"
      >
        <div className="flex items-start gap-3">
          <h2 id="st-pw-title" className="pt-display text-lg font-bold flex-1" style={{ color: 'hsl(var(--ink))' }}>
            {hasPassword ? 'Change password' : 'Create password'}
          </h2>
          <button type="button" className="hub-btn icon -mt-1 -mr-2" style={{ border: 0 }} onClick={onClose} aria-label="Close">
            <X size={18} aria-hidden />
          </button>
        </div>
        <p className="text-[13px] mt-1 mb-4" style={{ color: 'hsl(var(--pt-muted))' }}>
          {hasPassword
            ? 'We send a one-time code to your email or WhatsApp to confirm it is you.'
            : 'Create a password so you can also sign in with email and use the CLI.'}
        </p>

        <form onSubmit={submit} className="space-y-3">
          {hasPassword && (
            <div className="rounded-xl p-3 space-y-2.5" style={{ border: '1px solid hsl(var(--pt-border))' }}>
              <p className="text-[13px] font-semibold">Send the code to</p>
              <div className="hub-seg block">
                <button
                  type="button"
                  disabled={!email}
                  aria-pressed={channel === 'email'}
                  onClick={() => { setChannel('email'); setOtpSent(false); setCode(''); }}
                  title={email || 'No email on account'}
                >
                  Email{email ? '' : ' (missing)'}
                </button>
                <button
                  type="button"
                  disabled={!phone}
                  aria-pressed={channel === 'phone'}
                  onClick={() => { setChannel('phone'); setOtpSent(false); setCode(''); }}
                  title={phone || 'No WhatsApp number on account'}
                >
                  WhatsApp{phone ? '' : ' (missing)'}
                </button>
              </div>
              {!email && !phone && (
                <p className="hub-error">Add an email or WhatsApp number under Contact verification first.</p>
              )}
              {!otpSent ? (
                <button
                  type="button"
                  onClick={sendOtp}
                  disabled={busy || (!email && !phone) || (channel === 'email' ? !email : !phone)}
                  className="hub-btn primary w-full"
                >
                  {busy ? 'Sending…' : 'Send code'}
                </button>
              ) : (
                <div className="space-y-2">
                  <label className="text-[12.5px] block" style={{ color: 'hsl(var(--pt-muted))' }} htmlFor="pw-code">
                    Code sent{masked ? ` to ${masked}` : ''}
                  </label>
                  <input
                    id="pw-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    className="hub-input"
                    placeholder="6-digit code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                  />
                  <button type="button" onClick={sendOtp} disabled={busy} className="hub-btn w-full">
                    Resend code
                  </button>
                </div>
              )}
            </div>
          )}

          <div>
            <label className="text-[12.5px] font-semibold mb-1 block" style={{ color: 'hsl(var(--pt-muted))' }} htmlFor="pw-new">
              {hasPassword ? 'New password' : 'Password'}
            </label>
            <input
              id="pw-new"
              type={show ? 'text' : 'password'}
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              className="hub-input"
              placeholder="At least 8 characters"
            />
          </div>
          <div>
            <label className="text-[12.5px] font-semibold mb-1 block" style={{ color: 'hsl(var(--pt-muted))' }} htmlFor="pw-confirm">Confirm password</label>
            <input
              id="pw-confirm"
              type={show ? 'text' : 'password'}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="hub-input"
              placeholder="Type it again"
            />
          </div>
          <label className="flex items-center gap-2 text-[13px] cursor-pointer select-none" style={{ color: 'hsl(var(--ink-soft))' }}>
            <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} className="w-4 h-4" />
            Show passwords
          </label>

          {err && <p className="hub-error" role="alert">{err}</p>}

          <div className="flex gap-2 pt-1">
            <button type="button" onClick={onClose} className="hub-btn flex-1">Cancel</button>
            <button
              type="submit"
              disabled={busy || (hasPassword && !otpSent)}
              className="hub-btn primary flex-1"
            >
              {busy ? 'Saving…' : (hasPassword ? 'Change password' : 'Create password')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ContactRow({ channel, Icon, label, value, verified, statusKnown, canVerify, onVerify, onSaved }: {
  channel: Channel;
  Icon: React.ComponentType<any>;
  label: string;
  value: string | null;
  verified: boolean;
  /** False while /auth/verify-status is still loading — avoid "Not verified" flash (#307). */
  statusKnown: boolean;
  canVerify: boolean;
  onVerify: () => void;
  onSaved: (channel: Channel, value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState(value || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { setInput(value || ''); }, [value]);
  const inputId = `st-contact-${channel}`;

  async function save() {
    const v = input.trim();
    if (!v) { setErr('Enter a value'); return; }
    setErr(''); setBusy(true);
    try {
      const r = await api.patch('/auth/contact', { [channel]: v }, { skipErrorToast: true } as any);
      setEditing(false);
      onSaved(channel, r.data?.[channel] ?? v);
    } catch (e: any) { setErr(e.response?.data?.error || 'Could not save'); }
    finally { setBusy(false); }
  }

  return (
    <div className="st-row !items-start">
      <span className="st-row-icon" aria-hidden><Icon size={18} /></span>
      <div className="min-w-0 flex-1">
        {editing ? (
          <>
            <label htmlFor={inputId} className="st-sub block mb-1">{label}</label>
            <div className="flex flex-wrap gap-2">
              <input id={inputId} value={input} onChange={e => setInput(e.target.value)} type={channel === 'email' ? 'email' : 'tel'}
                className="hub-input flex-1 min-w-[10rem]" placeholder={channel === 'email' ? 'you@example.com' : '10-digit mobile'} autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') { setEditing(false); setErr(''); setInput(value || ''); } }} />
              <button type="button" onClick={save} disabled={busy} className="hub-btn primary">{busy ? 'Saving…' : 'Save'}</button>
              <button type="button" onClick={() => { setEditing(false); setErr(''); setInput(value || ''); }} className="hub-btn">Cancel</button>
            </div>
          </>
        ) : (
          <>
            <p className="st-sub">{label}</p>
            <p className="st-value truncate">{value || <span style={{ color: 'hsl(var(--pt-muted))' }}>Not added</span>}</p>
          </>
        )}
        {err && <p className="hub-error mt-1" role="alert">{err}</p>}
      </div>
      {!editing && (
        <div className="st-actions">
          {value && statusKnown && (verified ? (
            <span className="hub-status ok"><SealCheck size={13} weight="fill" aria-hidden /> Verified</span>
          ) : canVerify ? (
            <button type="button" onClick={onVerify} className="hub-btn sm primary">Verify</button>
          ) : (
            <span className="hub-status wait"><WarningCircle size={13} aria-hidden /> Not verified</span>
          ))}
          <button type="button" onClick={() => setEditing(true)} className="hub-btn icon" title={value ? `Change ${label}` : `Add ${label}`} aria-label={value ? `Change ${label}` : `Add ${label}`}>
            <PencilSimple size={16} aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
