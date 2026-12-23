/** Result: headline, "Needs you" groups with Show buttons, what was filled, and the next actions. */
import { button, h, heading } from '../dom';
import type { BoxRow, Group, ResultModel } from '../result-model';
import type { ViewParts } from '../shell';

export interface ResultActions {
  show: (row: BoxRow) => void;
  fillAgain: () => void;
  undo: () => void;
  newCustomer: () => void;
  openFiles: () => void;
  completeInHub: () => void;
}

const ICON: Record<string, string> = { retry: '↻', questions: '?', uploads: '↑', codes: '#', failed: '!', check: '✓', locked: '…', skipped: '–' };
const TONE: Record<string, string> = { retry: 'info', questions: 'warn', uploads: 'warn', codes: 'warn', failed: 'danger', check: 'info', locked: 'muted', skipped: 'muted' };

function boxRow(r: BoxRow, a: ResultActions): HTMLElement {
  return h('li', { class: 'box-row' },
    h('div', { class: 'row-copy' },
      h('span', { class: 'row-name' }, r.label),
      r.why ? h('span', { class: 'row-sub' }, r.why) : null),
    r.selector ? h('button', { type: 'button', class: 'btn tiny', onClick: () => a.show(r), 'aria-label': `Show ${r.label} on the page` }, 'Show') : null);
}

function groupEl(g: Group, a: ResultActions): HTMLElement {
  const extra = g.id === 'uploads' ? button('Open files', 'link-btn', a.openFiles)
    : g.id === 'questions' ? button('Complete profile in Hub', 'link-btn', a.completeInHub) : null;
  const list = h('ul', { class: 'box-list' }, g.rows.map((r) => boxRow(r, a)));
  const head = [
    h('span', { class: 'badge-icon ' + TONE[g.id], 'aria-hidden': 'true' }, ICON[g.id]),
    h('span', { class: 'group-title' }, g.title),
    h('span', { class: 'pill ' + TONE[g.id] }, String(g.rows.length)),
  ];
  if (g.id === 'retry') {
    // One line and the reason; the box list is there only for whoever wants to look.
    return h('section', { class: 'group', 'aria-label': `${g.title}, ${g.rows.length}` },
      h('div', { class: 'group-head' }, head),
      h('p', { class: 'muted small' }, g.hint),
      h('details', { class: 'sub-list' }, h('summary', null, 'Which boxes'), list));
  }
  if (g.collapsed) {
    return h('details', { class: 'group' },
      h('summary', { class: 'group-head' }, head),
      g.hint ? h('p', { class: 'muted small' }, g.hint) : null, list);
  }
  return h('section', { class: 'group', 'aria-label': `${g.title}, ${g.rows.length}` },
    h('div', { class: 'group-head' }, head),
    g.hint ? h('p', { class: 'muted small' }, g.hint) : null, list, extra);
}

export function resultView(m: ResultModel, a: ResultActions): ViewParts {
  const total = Math.max(m.total, 1);
  const count = (ids: string[]) => m.groups.filter((g) => ids.includes(g.id)).reduce((n, g) => n + g.rows.length, 0);
  const retry = count(['retry']);
  const needs = count(['questions', 'uploads', 'codes', 'failed']);
  const locked = count(['locked']);
  const skipped = count(['skipped']);
  const seg = (n: number, cls: string) => (n > 0 ? h('div', { class: 'seg ' + cls, style: `width:${(n / total) * 100}%` }) : null);

  const headline = h('div', { class: 'card headline', role: 'status' },
    heading(`${m.filled} of ${m.total} filled`),
    h('div', { class: 'seg-bar', 'aria-hidden': 'true' }, seg(m.filled, 'ok'), seg(needs, 'warn'), seg(retry, 'info'), seg(locked + skipped, 'muted')),
    h('div', { class: 'legend' },
      h('span', null, h('i', { class: 'key ok' }), `${m.filled} filled`),
      needs ? h('span', null, h('i', { class: 'key warn' }), `${needs} need you`) : null,
      retry ? h('span', null, h('i', { class: 'key info' }), `${retry} not tried yet`) : null,
      locked ? h('span', null, h('i', { class: 'key muted' }), `${locked} open later`) : null,
      skipped ? h('span', null, h('i', { class: 'key muted' }), `${skipped} skipped`) : null));

  const waiting = m.waiting ? h('div', { class: 'card tone-warn', role: 'note' }, m.waiting) : null;

  const needsYou = m.groups.some((g) => g.id !== 'retry')
    ? h('div', { class: 'stack' }, h('h3', { class: 'section-title' }, 'Needs you'), m.groups.filter((g) => g.id !== 'retry').map((g) => groupEl(g, a)))
    : retry ? null : h('div', { class: 'card' }, h('div', { class: 'card-row' },
      h('span', { class: 'badge-icon ok', 'aria-hidden': 'true' }, '✓'),
      h('div', null, h('div', { class: 'card-title' }, 'Everything on this page is filled'),
        h('div', { class: 'muted small' }, 'Check it and submit on the page.'))));
  const retryGroup = m.groups.find((g) => g.id === 'retry');
  const notTried = retryGroup ? groupEl(retryGroup, a) : null;

  const filled = m.filledRows.length
    ? h('details', { class: 'group' },
      h('summary', { class: 'group-head' },
        h('span', { class: 'badge-icon ok', 'aria-hidden': 'true' }, '✓'),
        h('span', { class: 'group-title' }, 'What was filled'),
        h('span', { class: 'pill ok' }, String(m.filledRows.length))),
      h('ul', { class: 'box-list' }, m.filledRows.map((r) => h('li', { class: 'box-row' },
        h('div', { class: 'row-copy' }, h('span', { class: 'row-name' }, r.label), r.value ? h('span', { class: 'row-sub' }, r.value) : null),
        r.selector ? h('button', { type: 'button', class: 'btn tiny', onClick: () => a.show(r), 'aria-label': `Show ${r.label} on the page` }, 'Show') : null))))
    : null;

  // The main button is the likely next step: Fill again only when it would do something new,
  // otherwise the operator finishes this page by hand and moves on to the next customer.
  const fillAgain = button('Fill again', m.fillAgainFirst ? 'btn primary grow' : 'btn secondary', a.fillAgain);
  const newCustomer = button('New customer', m.fillAgainFirst ? 'btn secondary' : 'btn primary grow', a.newCustomer);
  const undo = m.undoable ? button('Undo', 'btn secondary', a.undo, { 'aria-label': 'Undo this fill' }) : null;
  const actions = h('div', { class: 'action-row' },
    ...(m.fillAgainFirst ? [fillAgain, undo, newCustomer] : [newCustomer, fillAgain, undo]));

  return { bar: 'plain', body: h('div', { class: 'stack' }, headline, waiting, notTried, needsYou, filled), actions };
}
