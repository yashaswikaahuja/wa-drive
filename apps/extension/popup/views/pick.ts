/** Pick a customer: page note, search, list. The list exists only on this screen. */
import { button, getPhone, h, initialsFor } from '../dom';
import { state } from '../state';
import { completeness, matches } from '../profiles';
import type { ViewParts } from '../shell';

const MAX_ROWS = 30;

export interface PickActions {
  select: (p: any) => void;
  retry: () => void;
  openHub: () => void;
  openSettings: () => void;
}

function pageNote(): HTMLElement {
  if (state.page.fillable) {
    return h('div', { class: 'page-note' }, h('span', { class: 'dot ok', 'aria-hidden': 'true' }), 'Form page: ', h('strong', null, state.page.host));
  }
  return h('div', { class: 'page-note warn', role: 'note' },
    h('strong', null, 'No form page on this tab. '),
    'Open the government form page, then pick the customer.');
}

function badge(p: any): HTMLElement | null {
  const c = completeness(p);
  // Only a gap is worth the operator's attention; a nearly full profile shows nothing.
  if (!c.known || c.percent >= 85) return null;
  const tone = c.percent >= 50 ? 'warn' : 'low';
  return h('span', { class: 'pill ' + tone, title: 'Share of common form details in the profile' }, `${c.percent}% ready`);
}

export function pickView(a: PickActions, query = ''): ViewParts {
  const search = h('input', {
    id: 'search', type: 'search', class: 'search', placeholder: 'Search customer name or phone',
    autocomplete: 'off', enterkeyhint: 'search', 'aria-label': 'Search customers', 'aria-controls': 'customer-list',
  }) as HTMLInputElement;
  search.value = query;
  const meta = h('div', { class: 'list-meta', 'aria-live': 'polite' });
  const listHost = h('div', { class: 'list-host' });

  function rowsFor(q: string): any[] {
    const ql = q.toLowerCase().trim();
    let list = state.profiles.filter((p) => matches(p, ql));
    if (!ql && state.recents.length) {
      const rec = state.recents.map((id) => list.find((p) => p.id === id)).filter(Boolean);
      list = [...rec, ...list.filter((p) => !state.recents.includes(p.id))];
    }
    return list;
  }

  function paint() {
    const q = search.value;
    if (state.profilesLoading) {
      meta.textContent = '';
      listHost.replaceChildren(h('div', { class: 'card skeleton', 'aria-busy': 'true', 'aria-label': 'Loading customers' },
        [0, 1, 2].map(() => h('div', { class: 'skeleton-row' }, h('div', { class: 'sk-avatar' }), h('div', { class: 'sk-lines' }, h('div'), h('div'))))));
      return;
    }
    if (state.profilesError) {
      meta.textContent = '';
      listHost.replaceChildren(h('div', { class: 'empty-state', role: 'alert' },
        h('div', { class: 'empty-title' }, 'Could not load customers'),
        h('p', { class: 'muted' }, 'Check the connection, then retry.'),
        button('Retry', 'btn secondary', a.retry)));
      return;
    }
    if (!state.profiles.length) {
      meta.textContent = '';
      listHost.replaceChildren(h('div', { class: 'empty-state' },
        h('div', { class: 'empty-title' }, 'No customers yet'),
        h('p', { class: 'muted' }, 'Add customers for this cafe in the Hub, then retry.'),
        h('div', { class: 'action-row center' }, button('Retry', 'btn secondary', a.retry), button('Open Hub', 'btn primary', a.openHub))));
      return;
    }
    const all = rowsFor(q);
    if (!all.length) {
      meta.textContent = '';
      listHost.replaceChildren(h('div', { class: 'empty-state' },
        h('div', { class: 'empty-title' }, `No customer matches “${q.trim()}”`),
        h('p', { class: 'muted' }, 'Try phone digits or another spelling.'),
        button('Add customer in Hub', 'btn secondary', a.openHub)));
      return;
    }
    const shown = all.slice(0, MAX_ROWS);
    meta.textContent = q.trim()
      ? `${all.length} match${all.length === 1 ? '' : 'es'}`
      : `${state.profiles.length} customer${state.profiles.length === 1 ? '' : 's'}` + (all.length > MAX_ROWS ? ` · showing ${MAX_ROWS}, type to narrow` : '');
    const recentCount = q.trim() ? 0 : state.recents.filter((id) => state.profiles.some((p) => p.id === id)).length;
    const items: HTMLElement[] = [];
    shown.forEach((p, i) => {
      if (recentCount && i === 0) items.push(h('li', { class: 'section-label', role: 'presentation' }, 'Recent'));
      if (recentCount && i === recentCount) items.push(h('li', { class: 'section-label', role: 'presentation' }, 'All customers'));
      const phone = getPhone(p);
      items.push(h('li', null, h('button', {
        type: 'button', class: 'customer-row', dataset: { id: p.id },
        onClick: () => a.select(p),
      },
      h('span', { class: 'avatar', 'aria-hidden': 'true' }, initialsFor(p.name)),
      h('span', { class: 'row-copy' },
        h('span', { class: 'row-name' }, p.name || 'Unknown'),
        h('span', { class: 'row-sub' }, phone || 'No phone on file')),
      badge(p))));
    });
    listHost.replaceChildren(h('ul', { id: 'customer-list', class: 'card list', 'aria-label': 'Customers' }, items));
  }

  const rowButtons = () => Array.from(listHost.querySelectorAll('.customer-row')) as HTMLElement[];

  search.addEventListener('input', paint);
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); rowButtons()[0]?.focus(); }
    else if (e.key === 'Enter') {
      const rows = rowButtons();
      if (rows.length === 1 || (rows.length && search.value.trim())) { e.preventDefault(); rows[0].click(); }
    } else if (e.key === 'Escape' && search.value) { e.preventDefault(); search.value = ''; paint(); }
  });
  listHost.addEventListener('keydown', (e: KeyboardEvent) => {
    const rows = rowButtons();
    const i = rows.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); rows[Math.min(i + 1, rows.length - 1)].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); (i === 0 ? search : rows[i - 1]).focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); search.focus(); }
  });

  // Not an error and not why the operator opened the panel: a quiet line under the list
  // header, next to the gear dot that already says the same.
  const approvals = state.pendingApprovals
    ? h('button', { type: 'button', class: 'notice', onClick: a.openSettings },
      h('span', { class: 'dot warn', 'aria-hidden': 'true' }),
      h('span', { class: 'notice-text' }, `${state.pendingApprovals} AI data request${state.pendingApprovals === 1 ? '' : 's'} to review`),
      h('span', { class: 'notice-go', 'aria-hidden': 'true' }, 'Review →'))
    : null;

  paint();
  const body = h('div', { class: 'stack' },
    h('h2', { class: 'view-title sr-only', tabindex: '-1' }, 'Pick a customer'),
    pageNote(),
    h('div', { class: 'search-wrap' }, search),
    meta,
    approvals,
    listHost);
  // The search box, not the heading, is where an operator starts typing. Do not steal focus
  // from a customer row when the list repaints.
  queueMicrotask(() => {
    const active = document.activeElement;
    if (!active || active === document.body || active.classList.contains('view-title')) search.focus();
  });
  return { body, actions: null, bar: null };
}

/** Repaint hook used when profiles finish loading while the Pick screen is open. */
export function pickQuery(): string {
  const el = document.getElementById('search') as HTMLInputElement | null;
  return el ? el.value : '';
}
