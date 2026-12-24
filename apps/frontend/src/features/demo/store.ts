/** State of the /demo prototype: in memory only, reset on reload. No API calls. */
import { create } from 'zustand';
import { ARRIVALS, DOC_FIELDS, FORMS, seedCustomers, type Customer, type Doc, type DocKind } from './data';

export type Status = 'new' | 'details' | 'ready';
export const STATUS_LABEL: Record<Status, string> = { new: 'New documents', details: 'Needs details', ready: 'Ready to fill' };

export interface Toast { id: number; text: string; action?: { label: string; to: string } }
export interface Fill { customerId: string; formId: string; done: number; total: number; step: 'opening' | 'filling' | 'check' }
export interface Reading { key: string; value: string; old?: string; from: DocKind }

interface State {
  customers: Customer[];
  toasts: Toast[];
  fill: Fill | null;
  arrivals: number;
  whatsapp: boolean;
  extension: boolean;
  seen: (id: string) => void;
  setKind: (cid: string, docId: string, kind: DocKind) => void;
  read: (cid: string, docIds: string[]) => Reading[];
  save: (cid: string, values: Record<string, string>, docIds: string[]) => void;
  setDetail: (cid: string, key: string, value: string) => void;
  upload: (cid: string) => void;
  removeDoc: (cid: string, docId: string) => void;
  arrive: () => void;
  startFill: (cid: string, formId: string) => void;
  closeFill: () => void;
  toast: (text: string, action?: Toast['action']) => void;
  dropToast: (id: number) => void;
  toggle: (k: 'whatsapp' | 'extension') => void;
}

let toastId = 0;
const NO_DETAILS: DocKind[] = ['photo', 'signature'];

export const useDemo = create<State>((set, get) => {
  const patch = (cid: string, fn: (c: Customer) => Customer) =>
    set((s) => ({ customers: s.customers.map((c) => (c.id === cid ? fn(c) : c)) }));

  return {
    customers: seedCustomers(),
    toasts: [],
    fill: null,
    arrivals: 0,
    whatsapp: true,
    extension: true,

    seen: (id) => patch(id, (c) => (c.docs.some((d) => d.unseen) ? { ...c, docs: c.docs.map((d) => ({ ...d, unseen: false })) } : c)),
    setKind: (cid, docId, kind) => patch(cid, (c) => ({ ...c, docs: c.docs.map((d) => (d.id === docId ? { ...d, kind } : d)) })),

    read: (cid, docIds) => {
      const c = get().customers.find((x) => x.id === cid);
      if (!c) return [];
      const out = new Map<string, Reading>();
      for (const d of c.docs.filter((x) => docIds.includes(x.id))) {
        for (const key of DOC_FIELDS[d.kind]) {
          const value = c.truth[key];
          if (!value || out.has(key)) continue;
          const old = c.details[key];
          out.set(key, { key, value, from: d.kind, ...(old && old !== value ? { old } : {}) });
        }
      }
      return [...out.values()].filter((r) => c.details[r.key] !== r.value);
    },

    save: (cid, values, docIds) => patch(cid, (c) => ({
      ...c,
      name: values.name || c.name,
      details: { ...c.details, ...values, mobile: c.details.mobile || c.phone },
      docs: c.docs.map((d) => (docIds.includes(d.id) ? { ...d, read: true, unseen: false } : d)),
    })),

    setDetail: (cid, key, value) => patch(cid, (c) => {
      const details = { ...c.details };
      if (value.trim()) details[key] = value.trim(); else delete details[key];
      return { ...c, details, name: key === 'name' && value.trim() ? value.trim() : c.name };
    }),

    upload: (cid) => patch(cid, (c) => ({ ...c, docs: [{ id: `u${Date.now()}`, kind: 'unknown', at: Date.now(), read: false, unseen: false }, ...c.docs] })),
    removeDoc: (cid, docId) => patch(cid, (c) => ({ ...c, docs: c.docs.filter((d) => d.id !== docId) })),

    arrive: () => {
      const i = get().arrivals;
      const a = ARRIVALS[i % ARRIVALS.length];
      const id = `n${i}`;
      const docs: Doc[] = a.kinds.map((kind, j) => ({ id: `${id}-${j}`, kind, at: Date.now(), read: false, unseen: true }));
      set((s) => ({
        arrivals: i + 1,
        customers: [{ id, name: a.name, phone: a.phone, truth: { ...a.truth, mobile: a.phone }, details: {}, docs, fills: [] }, ...s.customers],
      }));
      get().toast(`${a.name} sent ${docs.length} documents on WhatsApp`, { label: 'Open', to: `/demo/c/${id}` });
    },

    startFill: (cid, formId) => {
      const form = FORMS.find((f) => f.id === formId);
      const c = get().customers.find((x) => x.id === cid);
      if (!form || !c) return;
      const total = form.needs.length;
      const have = form.needs.filter((k) => c.details[k]).length;
      set({ fill: { customerId: cid, formId, done: 0, total, step: 'opening' } });
      let n = 0;
      const tick = () => {
        const f = get().fill;
        if (!f || f.customerId !== cid || f.formId !== formId) return;
        if (n >= have) {
          set({ fill: { ...f, done: have, step: 'check' } });
          patch(cid, (x) => ({ ...x, fills: [{ formId, at: Date.now(), filled: have, total }, ...x.fills] }));
          return;
        }
        n += 1;
        set({ fill: { ...f, done: n, step: 'filling' } });
        setTimeout(tick, 220);
      };
      setTimeout(tick, 1200);
    },
    closeFill: () => set({ fill: null }),

    toast: (text, action) => {
      const id = ++toastId;
      set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, action }] }));
      setTimeout(() => get().dropToast(id), 6000);
    },
    dropToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    toggle: (k) => set((s) => ({ [k]: !s[k] }) as Partial<State>),
  };
});

/* ---------- Derived values ---------- */

export function statusOf(c: Customer): Status {
  if (c.docs.some((d) => d.unseen)) return 'new';
  if (c.docs.some((d) => !d.read && !NO_DETAILS.includes(d.kind))) return 'details';
  return Object.keys(c.details).length >= 8 ? 'ready' : 'details';
}

export const lastActivity = (c: Customer) => Math.max(0, ...c.docs.map((d) => d.at), ...c.fills.map((f) => f.at));
export const toRead = (c: Customer) => c.docs.filter((d) => !d.read && !NO_DETAILS.includes(d.kind));

export function readiness(c: Customer, formId: string) {
  const form = FORMS.find((f) => f.id === formId)!;
  const missing = form.needs.filter((k) => !c.details[k]);
  const docsMissing = form.docs.filter((k) => !c.docs.some((d) => d.kind === k));
  return { form, missing, docsMissing, have: form.needs.length - missing.length, total: form.needs.length };
}

/** Forms this customer is closest to, best first. */
export function bestForms(c: Customer, n = 3) {
  return FORMS.map((f) => readiness(c, f.id)).sort((a, b) => b.have / b.total - a.have / a.total).slice(0, n);
}

export function ago(at: number): string {
  const m = Math.round((Date.now() - at) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
