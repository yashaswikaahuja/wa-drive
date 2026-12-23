/** Ready to fill: what page, what is missing in the profile, one Fill button. */
import { button, h, heading } from '../dom';
import { state } from '../state';
import { completeness } from '../profiles';
import type { ViewParts } from '../shell';

export interface ReadyActions {
  fill: () => void;
  profile: () => void;
  files: () => void;
  completeInHub: () => void;
}

export function readyView(a: ReadyActions): ViewParts {
  const p = state.selected;
  const c = completeness(p);
  const pageCard = state.page.fillable
    ? h('div', { class: 'card' },
      h('div', { class: 'card-row' }, h('span', { class: 'badge-icon ok', 'aria-hidden': 'true' }, '✓'),
        h('div', null, h('div', { class: 'card-title' }, 'Form page found'), h('div', { class: 'muted small' }, state.page.host))))
    : h('div', { class: 'card tone-warn', role: 'note' },
      h('div', { class: 'card-row' }, h('span', { class: 'badge-icon warn', 'aria-hidden': 'true' }, '!'),
        h('div', null, h('div', { class: 'card-title' }, 'No form page on this tab'),
          h('div', { class: 'muted small' }, 'Open the government form page. Fill turns on by itself.'))));

  let missingCard: HTMLElement | null = null;
  if (c.known && c.missing.length) {
    missingCard = h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('div', { class: 'card-title' }, 'Missing for common forms'),
        h('span', { class: 'pill warn', 'aria-label': `${c.missing.length} missing` }, String(c.missing.length))),
      h('p', { class: 'muted small' }, 'Not in the profile yet. If this form asks for them, those boxes stay empty and are listed after the fill.'),
      h('ul', { class: 'plain-list' }, c.missing.map((m) => h('li', null, m))),
      button('Complete in Hub', 'link-btn', a.completeInHub));
  } else if (c.known) {
    missingCard = h('div', { class: 'card' }, h('div', { class: 'card-row' },
      h('span', { class: 'badge-icon ok', 'aria-hidden': 'true' }, '✓'),
      h('div', { class: 'card-title' }, 'Common form details are in the profile')));
  }

  const fillBtn = button('Fill this form', 'btn primary block', a.fill, {
    id: 'fill-btn', disabled: !state.page.fillable, 'aria-describedby': state.page.fillable ? null : 'fill-why',
  });
  const actions = h('div', { class: 'action-stack' },
    fillBtn,
    state.page.fillable ? null : h('div', { id: 'fill-why', class: 'muted small center' }, 'Open a form page to fill'),
    h('div', { class: 'action-row center' },
      button('Profile', 'btn secondary tiny', a.profile),
      button('Files', 'btn secondary tiny', a.files)));

  return {
    bar: 'change',
    body: h('div', { class: 'stack' }, heading('Ready to fill'), pageCard, missingCard),
    actions,
  };
}
