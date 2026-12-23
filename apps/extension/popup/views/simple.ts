/** Loading, Locked (signed out / offline) and Error screens. */
import { button, h, heading } from '../dom';
import type { FillError } from '../state';
import type { ViewParts } from '../shell';

export function loadingView(): ViewParts {
  const rows = [0, 1, 2, 3].map(() =>
    h('div', { class: 'skeleton-row' }, h('div', { class: 'sk-avatar' }), h('div', { class: 'sk-lines' }, h('div'), h('div'))));
  return {
    body: h('div', { class: 'stack', 'aria-busy': 'true' },
      h('h2', { class: 'view-title sr-only', tabindex: '-1' }, 'Loading customers'),
      h('div', { class: 'card skeleton' }, rows)),
  };
}

export function lockedView(title: string, body: string, actions: { openHub: () => void; retry: () => void }): ViewParts {
  return {
    body: h('div', { class: 'center-state' },
      h('div', { class: 'state-icon', 'aria-hidden': 'true' }, '⏻'),
      heading(title),
      h('p', { class: 'muted' }, body),
      button('Open Hub to sign in', 'btn primary block', actions.openHub),
      button('Retry connection', 'link-btn', actions.retry)),
  };
}

export function errorView(err: FillError, actions: { fillAgain: () => void; newCustomer: () => void }): ViewParts {
  return {
    bar: 'plain',
    body: h('div', { class: 'stack' },
      h('div', { class: 'card tone-danger', role: 'alert' },
        h('div', { class: 'card-row' },
          h('span', { class: 'badge-icon danger', 'aria-hidden': 'true' }, '!'),
          heading(err.title)),
        h('p', null, err.body),
        h('details', { class: 'support' },
          h('summary', null, 'Details for support'),
          h('p', { class: 'mono' }, err.code + (err.detail ? ' · ' + err.detail : ''))))),
    actions: h('div', { class: 'action-row' },
      button('Fill again', 'btn primary grow', actions.fillAgain),
      button('New customer', 'btn secondary', actions.newCustomer)),
  };
}
