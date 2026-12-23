/**
 * Panel frame: header (fixed), customer bar (fixed), view body (the only scroll region),
 * action bar (fixed), status line. A view returns its parts; the shell swaps them in and moves
 * focus to the view heading so keyboard and screen-reader users land on the new screen.
 */
import { $, getPhone, h, initialsFor } from './dom';
import type { Tone } from './state';

export interface ViewParts {
  body: HTMLElement;
  /** Fixed action bar at the bottom, or null for none. */
  actions?: HTMLElement | null;
  /** Show the selected customer above the body; `change` adds a Change link. */
  bar?: null | 'plain' | 'change';
  /** Called when the view is replaced (stop timers, observers). */
  dispose?: () => void;
}

let current: ViewParts | null = null;

export function mountView(name: string, parts: ViewParts, selected: any, onChange: () => void) {
  try { current?.dispose?.(); } catch { /* view already gone */ }
  current = parts;
  document.body.dataset.view = name;
  const body = $('view')!;
  body.replaceChildren(parts.body);
  body.scrollTop = 0;
  const actions = $('actions')!;
  actions.replaceChildren(...(parts.actions ? [parts.actions] : []));
  actions.hidden = !parts.actions;
  paintBar(parts.bar ? selected : null, parts.bar === 'change', onChange);
  const title = body.querySelector('.view-title') as HTMLElement | null;
  if (title && document.activeElement !== title && !body.contains(document.activeElement)) title.focus({ preventScroll: true });
}

function paintBar(profile: any, withChange: boolean, onChange: () => void) {
  const bar = $('cust-bar')!;
  if (!profile) { bar.hidden = true; bar.replaceChildren(); return; }
  const name = profile.name || 'Customer';
  bar.hidden = false;
  bar.replaceChildren(...[
    h('div', { class: 'avatar', 'aria-hidden': 'true' }, initialsFor(name)),
    h('div', { class: 'cust-copy' },
      h('div', { class: 'cust-name' }, name),
      h('div', { class: 'cust-sub' }, getPhone(profile) || 'No phone on file')),
    withChange ? h('button', { type: 'button', class: 'link-btn', onClick: onChange, 'aria-label': 'Choose another customer' }, 'Change') : null,
  ].filter(Boolean) as HTMLElement[]);
}

let statusTimer: any = null;

/** One status line above the action bar. Errors stay until dismissed; others go after 5 s. */
export function status(text: string, tone: Tone = 'info') {
  const el = $('status')!;
  clearTimeout(statusTimer);
  if (!text) { el.hidden = true; el.replaceChildren(); return; }
  el.hidden = false;
  el.dataset.tone = tone;
  el.replaceChildren(
    h('span', { class: 'status-icon', 'aria-hidden': 'true' }, tone === 'danger' ? '!' : tone === 'success' ? '✓' : 'i'),
    h('span', { class: 'status-text' }, text),
    h('button', { type: 'button', class: 'icon-btn small', 'aria-label': 'Dismiss', onClick: () => status('') }, '×'),
  );
  if (tone !== 'danger') statusTimer = setTimeout(() => status(''), 5000);
}

export interface ConnPill { tone: 'ok' | 'wait' | 'off'; text: string; title: string }

export function paintConn(c: ConnPill) {
  const el = $('conn')!;
  el.dataset.tone = c.tone;
  el.title = c.title;
  $('conn-text')!.textContent = c.text;
}

export function paintSettingsDot(on: boolean, label: string) {
  const btn = $('settings-btn')!;
  btn.classList.toggle('has-dot', on);
  btn.setAttribute('aria-label', on ? `Settings (${label})` : 'Settings');
}
