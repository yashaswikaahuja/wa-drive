/** Small DOM helpers. Text always goes in with textContent, never as HTML, so customer data cannot inject markup. */

type Attrs = Record<string, any> | null;
type Child = Node | string | number | null | undefined | false | Child[];

export function h(tag: string, attrs?: Attrs, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'text') el.textContent = String(v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
}

export const $ = (id: string) => document.getElementById(id);

export function initialsFor(name: string): string {
  return String(name || '?').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';
}

export function getPhone(p: any): string {
  return (p && (p.phone || p.primary_contact_phone)) || '';
}

/** Button with an icon glyph and optional visible text. Icon-only buttons need `label`. */
export function button(text: string, cls: string, onClick: (e: Event) => void, extra: Attrs = {}): HTMLElement {
  return h('button', { type: 'button', class: cls, onClick, ...extra }, text);
}

/** View heading. Focus moves here when the view changes (tabindex -1, not in the tab order). */
export function heading(text: string, level = 2): HTMLElement {
  return h('h' + level, { class: 'view-title', tabindex: '-1' }, text);
}

export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
