import { useState, useEffect, useCallback } from 'react';
import {
  User, GoogleDriveLogo, SignOut, CloudCheck, CloudSlash, Spinner, SealCheck,
  WarningCircle, EnvelopeSimple, Phone, PencilSimple, Key, MoonStars, Sun, Desktop,
} from '@phosphor-icons/react';
import api, { API_URL, SOCKET_URL } from '../../shared/api';
import { useAuthStore } from '../../features/auth/store';
import PageHeader from '../../shared/PageHeader';
import { VerifyModal, type VerifyStatus, type Channel } from '../../shared/VerifyBanner';
import { toast } from '../../shared/toast';
import { useReveal } from '../../shared/useReveal';
import {
  getThemePreference,
  setThemePreference,
  type ThemePreference,
} from '../../shared/theme';

const THEME_OPTIONS: { id: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { id: 'light', label: 'Light', Icon: Sun },
  { id: 'dark', label: 'Dark', Icon: MoonStars },
  { id: 'system', label: 'System', Icon: Desktop },
];

export default function Settings() {
  const { user, logout, setUser } = useAuthStore();
  const [driveStatus, setDriveStatus] = useState<'disconnected' | 'connected' | 'loading'>('loading');
  const [vstatus, setVstatus] = useState<VerifyStatus | null>(null);
  const [verifyChannel, setVerifyChannel] = useState<Channel | null>(null);
  const [themePref, setThemePref] = useState<ThemePreference>(() => getThemePreference());
  const [profilePolicy, setProfilePolicy] = useState(false);
  const [profilePolicyLoading, setProfilePolicyLoading] = useState(true);
  const [profilePolicySaving, setProfilePolicySaving] = useState(false);
  const [profileConsents, setProfileConsents] = useState<any[]>([]);
  const [profileConsentsLoading, setProfileConsentsLoading] = useState(true);
  const { reveal } = useReveal();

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
      toast.success(enabled ? 'MCP profile access enabled for this workspace' : 'MCP profile access disabled');
    } catch (e: any) {
      toast.error(e.response?.data?.error || 'Could not update privacy policy');
    } finally {
      setProfilePolicySaving(false);
    }
  }

  useEffect(() => {
    api.get('/drive/status')
      .then(r => setDriveStatus(r.data.connected ? 'connected' : 'disconnected'))
      .catch(() => setDriveStatus('disconnected'));
  }, []);

  useEffect(() => {
    const apiOrigin = (() => { try { return new URL(SOCKET_URL).origin; } catch { return ''; } })();
    function onMessage(e: MessageEvent) {
      if (apiOrigin && e.origin !== apiOrigin) return;
      if (e.data?.type === 'DRIVE_CONNECTED') setDriveStatus('connected');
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
        .then(r => setDriveStatus(r.data.connected ? 'connected' : 'disconnected'))
        .catch(() => setDriveStatus('disconnected'));
    };
    const timer = setInterval(finish, 2000);
    setTimeout(() => clearInterval(timer), 120_000);
  }

  return (
    <div className="max-w-lg">
      <div style={reveal(0)}>
        <PageHeader title="Settings" />
      </div>

      <section className="card mb-4" style={reveal(1)}>
        <div className="flex items-center gap-2 mb-4">
          <User size={16} style={{ color: 'hsl(var(--pt-muted))' }} />
          <h3 className="text-sm font-semibold" style={{ color: 'hsl(var(--ink))' }}>Account</h3>
        </div>
        <div className="space-y-3 text-sm">
          <div className="flex justify-between gap-3">
            <span style={{ color: 'hsl(var(--pt-muted))' }}>Name</span>
            <span className="font-medium text-right" style={{ color: 'hsl(var(--ink))' }}>{user?.name}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span style={{ color: 'hsl(var(--pt-muted))' }}>Email</span>
            <span className="font-medium text-right truncate" style={{ color: 'hsl(var(--ink))' }}>{user?.email}</span>
          </div>
          <div className="flex justify-between gap-3 items-center">
            <span style={{ color: 'hsl(var(--pt-muted))' }}>Role</span>
            <span className="badge badge-info capitalize">{user?.role}</span>
          </div>
        </div>

        <PasswordPanel
          hasPassword={!!user?.hasPassword}
          verifyStatus={vstatus}
          onChanged={() => {
            const u = useAuthStore.getState().user;
            if (u) setUser({ ...u, hasPassword: true });
          }}
        />

        <button
          onClick={logout}
          className="mt-4 btn-ghost flex items-center gap-2 px-0"
          style={{ color: 'hsl(var(--chaos))' }}
        >
          <SignOut size={14} /> Sign out
        </button>
      </section>

      <section className="card mb-4" style={reveal(2)}>
        <div className="flex items-center gap-2 mb-4">
          <SealCheck size={16} style={{ color: 'hsl(var(--pt-muted))' }} />
          <h3 className="text-sm font-semibold" style={{ color: 'hsl(var(--ink))' }}>Contact verification</h3>
        </div>
        <div className="space-y-4">
          <ContactRow channel="email" Icon={EnvelopeSimple} label="Email"
            value={vstatus?.email ?? user?.email ?? null} verified={!!vstatus?.emailVerified}
            statusKnown={vstatus !== null}
            canVerify={!!(vstatus?.canVerifyEmail && vstatus?.email && !vstatus?.emailVerified)}
            onVerify={() => setVerifyChannel('email')} onSaved={onContactSaved} />
          <ContactRow channel="phone" Icon={Phone} label="Phone"
            value={vstatus?.phone ?? null} verified={!!vstatus?.phoneVerified}
            statusKnown={vstatus !== null}
            canVerify={!!(vstatus?.canVerifyPhone && vstatus?.phone && !vstatus?.phoneVerified)}
            onVerify={() => setVerifyChannel('phone')} onSaved={onContactSaved} />
        </div>
      </section>

      <section className="card mb-4" style={reveal(3)}>
        <div className="flex items-center gap-2 mb-4">
          <MoonStars size={16} style={{ color: 'hsl(var(--pt-muted))' }} />
          <h3 className="text-sm font-semibold" style={{ color: 'hsl(var(--ink))' }}>Theme</h3>
        </div>
        <p className="text-xs mb-3" style={{ color: 'hsl(var(--pt-muted))' }}>
          Choose light, dark, or match this device.
        </p>
        <div
          className="grid grid-cols-3 gap-1.5 p-1 rounded-xl"
          style={{ background: 'hsl(var(--pt-secondary))', border: '1px solid hsl(var(--pt-border))' }}
          role="radiogroup"
          aria-label="Theme"
        >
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
                className="flex flex-col items-center gap-1.5 rounded-lg px-2 py-2.5 text-[12px] font-semibold transition-all"
                style={
                  active
                    ? {
                        background: 'hsl(var(--pt-card))',
                        color: 'hsl(var(--ink))',
                        boxShadow: 'var(--shadow-paper)',
                        border: '1px solid hsl(var(--marigold) / 0.35)',
                      }
                    : {
                        background: 'transparent',
                        color: 'hsl(var(--pt-muted))',
                        border: '1px solid transparent',
                      }
                }
              >
                <Icon size={18} weight={active ? 'fill' : 'regular'} style={{ color: active ? 'hsl(var(--marigold-deep))' : undefined }} />
                {label}
              </button>
            );
          })}
        </div>
      </section>

      <section className="card mb-4" style={reveal(4)}>
        <div className="flex items-center gap-2 mb-4">
          <GoogleDriveLogo size={16} style={{ color: 'hsl(var(--pt-muted))' }} />
          <h3 className="text-sm font-semibold" style={{ color: 'hsl(var(--ink))' }}>Google Drive</h3>
        </div>
        <p className="text-xs mb-4" style={{ color: 'hsl(var(--pt-muted))' }}>Connect Google Drive to receive WhatsApp files</p>
        <div className="flex items-center gap-3">
          {driveStatus === 'connected' ? <CloudCheck size={20} className="text-emerald-400" /> : driveStatus === 'loading' ? <Spinner size={20} className="text-amber-400 animate-spin" /> : <CloudSlash size={20} className="text-red-400" />}
          <span className="text-sm font-medium" style={{ color: 'hsl(var(--ink))' }}>{driveStatus === 'connected' ? 'Connected' : driveStatus === 'loading' ? 'Checking...' : 'Disconnected'}</span>
          {useAuthStore.getState().user?.role === 'admin' ? (
            <button onClick={connectDrive} disabled={driveStatus === 'loading'} className="ml-auto btn-primary text-xs">
              {driveStatus === 'connected' ? 'Reconnect' : 'Connect Drive'}
            </button>
          ) : (
            <span className="ml-auto text-xs pt-muted">Managed by an admin</span>
          )}
        </div>
      </section>

      <section className="card mb-4" style={reveal(5)}>
        <div className="flex items-center gap-2 mb-2">
          <SealCheck size={16} style={{ color: 'hsl(var(--pt-muted))' }} />
          <h3 className="text-sm font-semibold" style={{ color: 'hsl(var(--ink))' }}>AI & MCP privacy</h3>
        </div>
        <p className="text-xs mb-3" style={{ color: 'hsl(var(--pt-muted))' }}>
          Control whether connected MCP agents may request customer profile fields for visual or manual form filling. This is only the workspace-level gate; each MCP client session and each customer read still require separate operator approval.
        </p>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium" style={{ color: 'hsl(var(--ink))' }}>Allow MCP agents to read customer profiles</p>
            <p className="text-xs mt-1" style={{ color: 'hsl(var(--pt-muted))' }}>
              {profilePolicyLoading ? 'Checking policy…' : profilePolicy ? 'Workspace policy enabled' : 'Disabled by default'}
            </p>
          </div>
          {user?.role === 'admin' ? (
            <button
              type="button"
              disabled={profilePolicyLoading || profilePolicySaving}
              onClick={() => updateProfilePolicy(!profilePolicy)}
              className={profilePolicy ? 'btn-primary text-xs shrink-0' : 'pt-chip text-xs shrink-0'}
              aria-pressed={profilePolicy}
            >
              {profilePolicySaving ? 'Saving…' : profilePolicy ? 'Enabled' : 'Enable'}
            </button>
          ) : (
            <span className="badge">{profilePolicy ? 'Enabled' : 'Disabled'}</span>
          )}
        </div>
        <p className="text-[11px] mt-3" style={{ color: 'hsl(var(--pt-muted))' }}>
          Passwords, OTPs, CAPTCHA answers and payment credentials are never available to MCP agents. Screenshot sharing remains a separate permission.
        </p>
        <div className="mt-4 pt-3 border-t" style={{ borderColor: 'hsl(var(--pt-border-soft))' }}>
          <p className="text-xs font-semibold mb-2" style={{ color: 'hsl(var(--ink))' }}>Active profile-read grants</p>
          {profileConsentsLoading ? (
            <p className="text-xs pt-muted">Loading grants…</p>
          ) : profileConsents.filter((grant) => grant.action === 'read_customer_profile' && !grant.revokedAt && new Date(grant.expiresAt).getTime() > Date.now()).length === 0 ? (
            <p className="text-xs pt-muted">No active grants.</p>
          ) : (
            <div className="space-y-2">
              {profileConsents.filter((grant) => grant.action === 'read_customer_profile' && !grant.revokedAt && new Date(grant.expiresAt).getTime() > Date.now()).map((grant) => (
                <div key={grant.id} className="rounded-lg border p-2 flex items-start gap-3" style={{ borderColor: 'hsl(var(--pt-border))' }}>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium" style={{ color: 'hsl(var(--ink))' }}>{grant.recipientId || 'MCP client'} · {String(grant.dataSubjectId || 'Customer').slice(0, 12)}</p>
                    <p className="text-[11px] pt-muted mt-1">{Array.isArray(grant.fields) ? grant.fields.join(', ') : 'Scoped fields'} · expires {new Date(grant.expiresAt).toLocaleTimeString()}</p>
                  </div>
                  <button type="button" onClick={() => revokeProfileConsent(grant.id)} className="pt-chip text-[11px] shrink-0">Revoke</button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="card" style={reveal(6)}>
        <h3 className="text-sm font-semibold mb-3" style={{ color: 'hsl(var(--ink))' }}>Platform</h3>
        <div className="space-y-2 text-xs">
          <div className="flex justify-between gap-3">
            <span style={{ color: 'hsl(var(--pt-muted))' }}>Backend</span>
            <span className="font-mono truncate ml-4" style={{ color: 'hsl(var(--ink-soft))' }}>{API_URL}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span style={{ color: 'hsl(var(--pt-muted))' }}>Workspace</span>
            <span className="font-mono" style={{ color: 'hsl(var(--ink-soft))' }}>{user?.workspaceId?.slice(0, 8)}</span>
          </div>
        </div>
      </section>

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
    <div className="mt-5 pt-4 border-t border-[hsl(var(--pt-border-soft))]">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex items-start gap-2">
          <Key size={14} className="text-gray-400 mt-0.5 shrink-0" />
          <div className="min-w-0">
            <p className="text-sm text-gray-200">Password</p>
            <p className="text-xs text-gray-500 mt-0.5">
              {hasPassword
                ? 'Set — used for email sign-in and CLI'
                : 'Not set — create one to sign in with email or CLI'}
            </p>
          </div>
        </div>
        <button type="button" onClick={() => setOpen(true)} className="btn-primary text-xs shrink-0">
          {hasPassword ? 'Update' : 'Create'}
        </button>
      </div>
      {open && (
        <PasswordModal
          hasPassword={hasPassword}
          verifyStatus={verifyStatus}
          onClose={() => setOpen(false)}
          onChanged={() => { onChanged(); setOpen(false); }}
        />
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
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose} role="dialog" aria-modal="true">
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border shadow-2xl p-6"
        style={{ background: 'hsl(var(--pt-card))', borderColor: 'hsl(var(--pt-border))' }}
      >
        <h2 className="pt-display text-lg font-bold" style={{ color: 'hsl(var(--pt-ink))' }}>
          {hasPassword ? 'Update password' : 'Create password'}
        </h2>
        <p className="text-xs pt-muted mt-1 mb-4">
          {hasPassword
            ? 'We’ll send a one-time code to your email or WhatsApp to confirm it’s you.'
            : 'Create a password so you can also sign in with email and use the CLI.'}
        </p>

        <form onSubmit={submit} className="space-y-3">
          {hasPassword && (
            <div className="rounded-xl border p-3 space-y-2" style={{ borderColor: 'hsl(var(--pt-border))' }}>
              <p className="text-xs font-medium" style={{ color: 'hsl(var(--pt-ink))' }}>Verify with</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!email}
                  onClick={() => { setChannel('email'); setOtpSent(false); setCode(''); }}
                  className={`flex-1 text-xs rounded-lg px-2 py-2 border ${channel === 'email' ? 'btn-primary border-transparent' : 'pt-chip'}`}
                  title={email || 'No email on account'}
                >
                  Email{email ? '' : ' (missing)'}
                </button>
                <button
                  type="button"
                  disabled={!phone}
                  onClick={() => { setChannel('phone'); setOtpSent(false); setCode(''); }}
                  className={`flex-1 text-xs rounded-lg px-2 py-2 border ${channel === 'phone' ? 'btn-primary border-transparent' : 'pt-chip'}`}
                  title={phone || 'No WhatsApp number on account'}
                >
                  WhatsApp{phone ? '' : ' (missing)'}
                </button>
              </div>
              {!email && !phone && (
                <p className="text-[11px]" style={{ color: 'hsl(0 65% 48%)' }}>
                  Add an email or WhatsApp number under Contact verification first.
                </p>
              )}
              {!otpSent ? (
                <button
                  type="button"
                  onClick={sendOtp}
                  disabled={busy || (!email && !phone) || (channel === 'email' ? !email : !phone)}
                  className="btn-primary text-xs w-full"
                >
                  {busy ? 'Sending…' : 'Send code'}
                </button>
              ) : (
                <div className="space-y-2">
                  <p className="text-[11px] pt-muted">Code sent{masked ? ` to ${masked}` : ''}</p>
                  <input
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    className="input-field text-sm"
                    placeholder="6-digit code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                  />
                  <button type="button" onClick={sendOtp} disabled={busy} className="pt-chip text-xs w-full">
                    Resend code
                  </button>
                </div>
              )}
            </div>
          )}

          <div>
            <label className="text-xs pt-muted mb-1 block" htmlFor="pw-new">
              {hasPassword ? 'New password' : 'Password'}
            </label>
            <input
              id="pw-new"
              type={show ? 'text' : 'password'}
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              className="input-field text-sm"
              placeholder="At least 8 characters"
            />
          </div>
          <div>
            <label className="text-xs pt-muted mb-1 block" htmlFor="pw-confirm">Confirm password</label>
            <input
              id="pw-confirm"
              type={show ? 'text' : 'password'}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="input-field text-sm"
              placeholder="Re-enter password"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-500 cursor-pointer select-none">
            <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
            Show passwords
          </label>

          {err && <p className="text-[11px]" style={{ color: 'hsl(0 65% 48%)' }}>{err}</p>}

          <div className="flex gap-2 pt-1">
            <button type="button" onClick={onClose} className="pt-chip flex-1">Cancel</button>
            <button
              type="submit"
              disabled={busy || (hasPassword && !otpSent)}
              className="btn-primary text-xs flex-1"
            >
              {busy ? 'Saving…' : (hasPassword ? 'Update password' : 'Create password')}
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
    <div className="flex items-start gap-3">
      <Icon size={16} className="text-gray-400 shrink-0 mt-0.5" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-gray-500">{label}</p>
        {editing ? (
          <div className="mt-1 flex flex-wrap gap-2">
            <input value={input} onChange={e => setInput(e.target.value)} type={channel === 'email' ? 'email' : 'tel'}
              className="input-field text-sm flex-1 min-w-0" placeholder={channel === 'email' ? 'you@example.com' : '9876543210'} autoFocus />
            <button onClick={save} disabled={busy} className="btn-primary text-xs shrink-0">{busy ? '…' : 'Save'}</button>
            <button onClick={() => { setEditing(false); setErr(''); setInput(value || ''); }} className="pt-chip text-xs shrink-0">Cancel</button>
          </div>
        ) : (
          <p className="text-sm text-gray-200 truncate">{value || <span className="text-gray-500">Not added</span>}</p>
        )}
        {err && <p className="text-[11px] mt-1" style={{ color: 'hsl(0 65% 48%)' }}>{err}</p>}
      </div>
      {!editing && (
        <div className="flex items-center gap-2 shrink-0">
          {value && statusKnown && (verified ? (
            <span className="badge badge-success flex items-center gap-1"><SealCheck size={12} weight="fill" /> Verified</span>
          ) : canVerify ? (
            <button onClick={onVerify} className="btn-primary text-xs">Verify</button>
          ) : (
            <span className="badge flex items-center gap-1"><WarningCircle size={12} /> Not verified</span>
          ))}
          <button onClick={() => setEditing(true)} className="pt-muted hover:text-ink transition-colors" title={value ? `Change ${label}` : `Add ${label}`} aria-label={value ? `Change ${label}` : `Add ${label}`}>
            <PencilSimple size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
