/**
 * Operators — admin-only workspace user management.
 * Lists workspace users and lets an admin add operators/admins, reset passwords,
 * suspend/reactivate, change role, and remove members. Backed by /api/users
 * (which enforces the same guards server-side: no self role/status change, no
 * removing the last active admin). Reached only via the admin route guard.
 * Uses the Settings page styles (settings.css, `st-` classes) so both admin screens match.
 */
import { useEffect, useRef, useState, useCallback } from 'react';
import {
  UserPlus, Trash, ShieldStar, User as UserIcon, DotsThreeVertical, Key, Pause, Play, X, UsersThree,
} from '@phosphor-icons/react';
import api from '../../shared/api';
import { toast } from '../../shared/toast';
import PageHeader from '../../shared/PageHeader';
import { useAuthStore } from '../auth/store';
import { useFocusTrap } from '../../shared/useFocusTrap';
import '../settings/settings.css';

interface WsUser {
  id: string; name: string | null; email: string | null; phone: string | null;
  role: 'admin' | 'operator'; status: 'active' | 'suspended'; createdAt: string;
}

const labelOf = (u: WsUser) => u.name || u.email || u.phone || 'Member';

export default function Operators() {
  const meId = useAuthStore(s => s.user?.id);
  const [users, setUsers] = useState<WsUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [confirm, setConfirm] = useState<WsUser | null>(null);
  const [resetFor, setResetFor] = useState<WsUser | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    api.get('/users').then(r => setUsers(Array.isArray(r.data) ? r.data : [])).catch(() => {}).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  // The actions menu closes on Escape and on any click outside it.
  useEffect(() => {
    if (!menuFor) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuFor(null); };
    const onDown = () => setMenuFor(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('click', onDown); };
  }, [menuFor]);

  async function patch(u: WsUser, body: Record<string, unknown>, okMsg: string) {
    try { await api.patch(`/users/${u.id}`, body); toast.success(okMsg); load(); return true; }
    catch { return false; /* interceptor toasts */ }
    finally { setMenuFor(null); }
  }

  async function remove(u: WsUser) {
    try { await api.delete(`/users/${u.id}`); toast.success('Member removed'); load(); }
    catch { /* interceptor toasts */ }
    finally { setConfirm(null); }
  }

  const admins = users.filter(u => u.role === 'admin').length;
  const suspendedCount = users.filter(u => u.status === 'suspended').length;
  const sorted = [...users].sort((a, b) => {
    if (a.id === meId) return -1;
    if (b.id === meId) return 1;
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
    return labelOf(a).localeCompare(labelOf(b), undefined, { sensitivity: 'base' });
  });

  return (
    <div className="st-page !max-w-3xl">
      <PageHeader
        title="Operators"
        subtitle="People who can sign in to this workspace"
        actions={
          <button type="button" onClick={() => setShowCreate(true)} className="hub-btn primary">
            <UserPlus size={17} weight="bold" aria-hidden /> Add member
          </button>
        }
      />

      <section className="hub-card st-card !overflow-visible" aria-labelledby="op-list">
        <div className="st-cardhead">
          <UsersThree size={18} aria-hidden />
          <h2 id="op-list">Members</h2>
          {!loading && users.length > 0 && (
            <span className="ml-auto text-[12.5px] tabular-nums" style={{ color: 'hsl(var(--pt-muted))' }}>
              {users.length} {users.length === 1 ? 'person' : 'people'} · {admins} admin{admins === 1 ? '' : 's'}
              {suspendedCount > 0 ? ` · ${suspendedCount} suspended` : ''}
            </span>
          )}
        </div>
        <p className="st-hint">
          <b style={{ color: 'hsl(var(--ink-soft))' }}>Operators</b> do the daily work: WhatsApp, customers, forms and printing.{' '}
          <b style={{ color: 'hsl(var(--ink-soft))' }}>Admins</b> can also link WhatsApp and Drive and manage this list.
        </p>

        {loading ? (
          <div className="st-rows" aria-busy="true" aria-label="Loading members">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="st-row">
                <span className="st-row-icon animate-pulse" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-40 rounded animate-pulse" style={{ background: 'hsl(var(--pt-secondary))' }} />
                  <div className="h-3 w-56 rounded animate-pulse" style={{ background: 'hsl(var(--pt-secondary))' }} />
                </div>
              </div>
            ))}
          </div>
        ) : users.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center py-14 px-4">
            <UserIcon size={34} className="mb-3" style={{ color: 'hsl(var(--pt-muted))' }} aria-hidden />
            <p className="text-[15px] font-semibold" style={{ color: 'hsl(var(--ink))' }}>No members yet</p>
            <p className="text-[13px] mt-1 max-w-xs" style={{ color: 'hsl(var(--pt-muted))' }}>
              Add operators so your staff can sign in with their own phone or email.
            </p>
            <button type="button" onClick={() => setShowCreate(true)} className="hub-btn primary mt-4">
              <UserPlus size={17} weight="bold" aria-hidden /> Add member
            </button>
          </div>
        ) : (
          <ul className="st-rows">
            {sorted.map(u => {
              const isMe = u.id === meId;
              const suspended = u.status === 'suspended';
              return (
                <li key={u.id} className="st-row" style={suspended ? { opacity: 0.75 } : undefined}>
                  <span
                    className="st-row-icon"
                    aria-hidden
                    style={{ background: 'hsl(var(--marigold) / 0.16)', color: 'hsl(var(--accent-ink))', fontWeight: 700 }}
                  >
                    {labelOf(u)[0]?.toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="st-label truncate">
                      {labelOf(u)}
                      {isMe && <span className="font-normal" style={{ color: 'hsl(var(--pt-muted))' }}> (you)</span>}
                    </p>
                    <p className="st-sub truncate">{[u.email, u.phone].filter(Boolean).join(' · ') || 'No email or phone'}</p>
                  </div>
                  <div className="st-actions">
                    <span className={`hub-status ${u.role === 'admin' ? 'wait' : 'muted'}`}>
                      {u.role === 'admin' ? <ShieldStar size={13} weight="fill" aria-hidden /> : <UserIcon size={13} aria-hidden />}
                      {u.role === 'admin' ? 'Admin' : 'Operator'}
                    </span>
                    {suspended && <span className="hub-status dot off">Suspended</span>}
                    {!isMe && (
                      <div className="relative" onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setMenuFor(menuFor === u.id ? null : u.id)}
                          className="hub-btn icon"
                          aria-label={`Actions for ${labelOf(u)}`}
                          aria-haspopup="true"
                          aria-expanded={menuFor === u.id}
                          title="Actions"
                        >
                          <DotsThreeVertical size={18} weight="bold" aria-hidden />
                        </button>
                        {menuFor === u.id && (
                          <div
                            className="st-popmenu"
                            style={{ background: 'hsl(var(--pt-card))', border: '1px solid hsl(var(--pt-border))', boxShadow: 'var(--shadow-lift)' }}
                          >
                            <MenuItem icon={<ShieldStar size={17} aria-hidden />} label={u.role === 'admin' ? 'Make operator' : 'Make admin'}
                              onClick={() => patch(u, { role: u.role === 'admin' ? 'operator' : 'admin' }, 'Role updated')} />
                            <MenuItem icon={suspended ? <Play size={17} aria-hidden /> : <Pause size={17} aria-hidden />} label={suspended ? 'Reactivate' : 'Suspend'}
                              onClick={() => patch(u, { status: suspended ? 'active' : 'suspended' }, suspended ? 'Reactivated' : 'Suspended')} />
                            <MenuItem icon={<Key size={17} aria-hidden />} label="Reset password" onClick={() => { setMenuFor(null); setResetFor(u); }} />
                            <div className="my-1" style={{ borderTop: '1px solid hsl(var(--pt-border))' }} />
                            <MenuItem icon={<Trash size={17} aria-hidden />} label="Remove" danger onClick={() => { setMenuFor(null); setConfirm(u); }} />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {showCreate && <CreateMemberDialog onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); }} />}
      {resetFor && (
        <ResetPasswordDialog
          name={labelOf(resetFor)}
          onClose={() => setResetFor(null)}
          onSave={async (pw) => { if (await patch(resetFor, { password: pw }, 'Password reset')) setResetFor(null); }}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={`Remove ${labelOf(confirm)}?`}
          body="They will no longer be able to sign in. This can't be undone from here."
          confirmLabel="Remove"
          onCancel={() => setConfirm(null)}
          onConfirm={() => remove(confirm)}
        />
      )}
    </div>
  );
}

function MenuItem({ icon, label, onClick, danger }: { icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center gap-2.5 min-h-[2.75rem] px-3 rounded-xl text-left text-[14px] transition-colors hover:bg-[hsl(var(--pt-secondary))] focus-visible:bg-[hsl(var(--pt-secondary))] focus-visible:outline-none"
      style={{ color: danger ? 'hsl(0 65% 42%)' : 'hsl(var(--ink))' }}
    >
      {icon}{label}
    </button>
  );
}

function DialogFrame({ titleId, title, onClose, children }: { titleId: string; title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, onClose);
  return (
    <div className="hub-overlay sheet" onClick={onClose}>
      <div ref={ref} onClick={e => e.stopPropagation()} className="hub-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="flex items-start gap-3 mb-1">
          <h2 id={titleId} className="pt-display text-lg font-bold flex-1" style={{ color: 'hsl(var(--ink))' }}>{title}</h2>
          <button type="button" className="hub-btn icon -mt-1 -mr-2" style={{ border: 0 }} onClick={onClose} aria-label="Close">
            <X size={18} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="text-[12.5px] font-semibold mb-1 block" style={{ color: 'hsl(var(--pt-muted))' }}>{label}</label>
      {children}
      {hint && <p className="text-[12px] mt-1" style={{ color: 'hsl(var(--pt-muted))' }}>{hint}</p>}
    </div>
  );
}

function CreateMemberDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'operator' | 'admin'>('operator');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!email && !phone) { setError('Enter an email or phone'); return; }
    if (password.length < 8) { setError('Password must be at least 8 characters'); return; }
    setBusy(true); setError('');
    try {
      await api.post('/users', { name, email: email || undefined, phone: phone || undefined, password, role });
      toast.success('Member added');
      onCreated();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not add member');
    } finally { setBusy(false); }
  }

  return (
    <DialogFrame titleId="op-add-title" title="Add member" onClose={onClose}>
      <p className="text-[13px] mb-4" style={{ color: 'hsl(var(--pt-muted))' }}>
        They sign in with the email or phone and the password you set here. Share the password with them in person.
      </p>
      <form onSubmit={submit} className="space-y-3">
        <Field id="m-name" label="Name">
          <input id="m-name" value={name} onChange={e => setName(e.target.value)} className="hub-input" placeholder="Ravi Kumar" autoComplete="off" />
        </Field>
        <Field id="m-email" label="Email">
          <input id="m-email" type="email" autoComplete="off" value={email} onChange={e => setEmail(e.target.value)} className="hub-input" placeholder="ravi@example.com" />
        </Field>
        <Field id="m-phone" label="Phone" hint="Email or phone is enough; both is fine.">
          <input id="m-phone" type="tel" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} className="hub-input" placeholder="10-digit mobile" autoComplete="off" />
        </Field>
        <Field id="m-pw" label="Temporary password" hint="At least 8 characters.">
          <input id="m-pw" type="text" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} className="hub-input" placeholder="min 8 characters" />
        </Field>
        <Field id="m-role" label="Role">
          <select id="m-role" value={role} onChange={e => setRole(e.target.value as 'operator' | 'admin')} className="hub-input">
            <option value="operator">Operator — daily work only</option>
            <option value="admin">Admin — full access</option>
          </select>
        </Field>
        {error && <p className="hub-error" role="alert">{error}</p>}
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} className="hub-btn flex-1">Cancel</button>
          <button type="submit" disabled={busy} className="hub-btn primary flex-1">{busy ? 'Adding…' : 'Add member'}</button>
        </div>
      </form>
    </DialogFrame>
  );
}

/** Replaces window.prompt: a masked field with Show, and the 8-character rule shown up front. */
function ResetPasswordDialog({ name, onClose, onSave }: { name: string; onClose: () => void; onSave: (pw: string) => Promise<void> }) {
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 8) { setError('Password must be at least 8 characters'); return; }
    setBusy(true); setError('');
    try { await onSave(pw); } finally { setBusy(false); }
  }

  return (
    <DialogFrame titleId="op-reset-title" title="Reset password" onClose={onClose}>
      <p className="text-[13px] mb-4" style={{ color: 'hsl(var(--pt-muted))' }}>
        Set a new password for <b style={{ color: 'hsl(var(--ink))' }}>{name}</b>. Their old password stops working.
      </p>
      <form onSubmit={submit} className="space-y-3">
        <Field id="op-reset-pw" label="New password" hint="At least 8 characters.">
          <input
            id="op-reset-pw"
            type={show ? 'text' : 'password'}
            autoComplete="new-password"
            autoFocus
            value={pw}
            onChange={e => setPw(e.target.value)}
            className="hub-input"
          />
        </Field>
        <label className="flex items-center gap-2 text-[13px] cursor-pointer select-none" style={{ color: 'hsl(var(--ink-soft))' }}>
          <input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} className="w-4 h-4" />
          Show password
        </label>
        {error && <p className="hub-error" role="alert">{error}</p>}
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} className="hub-btn flex-1">Cancel</button>
          <button type="submit" disabled={busy} className="hub-btn primary flex-1">{busy ? 'Saving…' : 'Reset password'}</button>
        </div>
      </form>
    </DialogFrame>
  );
}

function ConfirmDialog({ title, body, confirmLabel, onConfirm, onCancel }: { title: string; body: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <DialogFrame titleId="op-confirm-title" title={title} onClose={onCancel}>
      <p className="text-[14px] mb-5" style={{ color: 'hsl(var(--ink-soft))' }}>{body}</p>
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className="hub-btn flex-1">Cancel</button>
        <button type="button" onClick={onConfirm} className="hub-btn flex-1" style={{ background: 'hsl(0 65% 45%)', color: '#fff', borderColor: 'transparent' }}>
          {confirmLabel}
        </button>
      </div>
    </DialogFrame>
  );
}
