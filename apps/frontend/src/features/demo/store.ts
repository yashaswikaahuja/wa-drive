/** State of the /demo prototype: in memory only, reset on reload. No API calls. */
import { create } from 'zustand';
import { ARRIVALS, DOC_FIELDS, FORMS, seed, type Doc, type DocKind, type Person, type Sender } from './data';

export interface Toast { id: number; text: string; action?: { label: string; to: string } }
/** A fill handed to the extension: the side panel fills, the operator finishes. */
export interface Fill { personId: string; formId: string; done: number; total: number; step: 'opening' | 'filling' | 'check' }
export interface Reading { key: string; value: string; old?: string; from: DocKind }

interface State {
  senders: Sender[];
  persons: Person[];
  docs: Doc[];
  toasts: Toast[];
  fill: Fill | null;
  arrivals: number;
  whatsapp: boolean;
  extension: boolean;
  seen: (phone: string) => void;
  setKind: (ids: string[], kind: DocKind) => void;
  fileTo: (ids: string[], personId: string | null) => void;
  addPerson: (phone: string, name: string, relation: string) => string;
  read: (personId: string, ids: string[]) => Reading[];
  save: (personId: string, values: Record<string, string>, ids: string[]) => void;
  setDetail: (personId: string, key: string, value: string) => void;
  upload: (phone: string, personId: string | null) => void;
  removeDoc: (id: string) => void;
  arrive: () => void;
  startFill: (personId: string, formId: string) => void;
  closeFill: () => void;
  toast: (text: string, action?: Toast['action']) => void;
  dropToast: (id: number) => void;
  toggle: (k: 'whatsapp' | 'extension') => void;
}

let toastId = 0;
let idSeq = 1000;
const initial = seed();

export const useDemo = create<State>((set, get) => {
  const patchPerson = (id: string, fn: (p: Person) => Person) => set((s) => ({ persons: s.persons.map((p) => (p.id === id ? fn(p) : p)) }));
  const patchDocs = (ids: string[], fn: (d: Doc) => Doc) => set((s) => ({ docs: s.docs.map((d) => (ids.includes(d.id) ? fn(d) : d)) }));

  return {
    ...initial,
    toasts: [],
    fill: null,
    arrivals: 0,
    whatsapp: true,
    extension: true,

    seen: (phone) => set((s) => (s.docs.some((d) => d.phone === phone && d.unseen) ? { docs: s.docs.map((d) => (d.phone === phone ? { ...d, unseen: false } : d)) } : s)),
    setKind: (ids, kind) => patchDocs(ids, (d) => ({ ...d, kind, read: false })),
    fileTo: (ids, personId) => patchDocs(ids, (d) => ({ ...d, personId })),
    addPerson: (phone, name, relation) => {
      const id = `p${++idSeq}`;
      const truth: Record<string, string> = { name, mobile: phone };
      // Documents that arrive for a new person carry made-up values the demo can "read".
      Object.assign(truth, { father_name: 'Ramesh Prasad', mother_name: 'Kiran Devi', dob: '15/08/2002', gender: 'Male', category: 'BC',
        village: 'Rampur', post_office: 'Rampur', district: 'Nalanda', state: 'Bihar', pin: '801302', aadhaar: 'XXXX XXXX 0042',
        board_10: 'BSEB Patna', year_10: '2018', roll_10: '0000-2210', percent_10: '64.0', board_12: 'BSEB Patna', year_12: '2020', percent_12: '61.8' });
      set((s) => ({ persons: [...s.persons, { id, phone, name, relation, details: { name, mobile: phone }, truth, fills: [], conflicts: [] }] }));
      return id;
    },

    read: (personId, ids) => {
      const p = get().persons.find((x) => x.id === personId);
      if (!p) return [];
      const out = new Map<string, Reading>();
      for (const d of get().docs.filter((x) => ids.includes(x.id))) {
        for (const key of DOC_FIELDS[d.kind]) {
          const value = p.truth[key];
          if (!value || out.has(key)) continue;
          const old = p.details[key];
          out.set(key, { key, value, from: d.kind, ...(old && old !== value ? { old } : {}) });
        }
      }
      return [...out.values()].filter((r) => p.details[r.key] !== r.value);
    },
    save: (personId, values, ids) => {
      patchPerson(personId, (p) => ({ ...p, name: values.name || p.name, details: { ...p.details, ...values } }));
      patchDocs(ids, (d) => ({ ...d, read: true, unseen: false, personId }));
    },
    setDetail: (personId, key, value) => patchPerson(personId, (p) => {
      const details = { ...p.details };
      if (value.trim()) details[key] = value.trim(); else delete details[key];
      return { ...p, details, name: key === 'name' && value.trim() ? value.trim() : p.name };
    }),

    upload: (phone, personId) => set((s) => ({ docs: [{ id: `u${++idSeq}`, phone, kind: 'unknown', at: Date.now(), read: false, unseen: false, personId, source: 'upload' }, ...s.docs] })),
    removeDoc: (id) => set((s) => ({ docs: s.docs.filter((d) => d.id !== id) })),

    arrive: () => {
      const i = get().arrivals;
      const a = ARRIVALS[i % ARRIVALS.length];
      const phone = `+91 90000 001${String(i).padStart(2, '0')}`;
      const docs: Doc[] = a.kinds.map((kind) => ({ id: `n${++idSeq}`, phone, kind, at: Date.now(), read: false, unseen: true, personId: null, source: 'whatsapp' }));
      set((s) => ({ arrivals: i + 1, senders: [{ phone, waName: a.waName, hue: (i * 97) % 360 }, ...s.senders], docs: [...docs, ...s.docs] }));
      get().toast(`${a.waName} sent ${docs.length} files on WhatsApp`, { label: 'Open chat', to: `/demo/wa/${encodeURIComponent(phone)}` });
    },

    startFill: (personId, formId) => {
      const form = FORMS.find((f) => f.id === formId);
      const p = get().persons.find((x) => x.id === personId);
      if (!form || !p) return;
      const total = form.needs.length;
      const have = form.needs.filter((k) => p.details[k]).length;
      set({ fill: { personId, formId, done: 0, total, step: 'opening' } });
      let n = 0;
      const tick = () => {
        const f = get().fill;
        if (!f || f.personId !== personId || f.formId !== formId) return;
        if (n >= have) {
          set({ fill: { ...f, done: have, step: 'check' } });
          patchPerson(personId, (x) => ({ ...x, fills: [{ formId, at: Date.now(), filled: have, total }, ...x.fills] }));
          return;
        }
        n += 1;
        set({ fill: { ...f, done: n, step: 'filling' } });
        setTimeout(tick, 200);
      };
      setTimeout(tick, 1400);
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
