/**
 * Filling. No Cancel: neither the extension nor the server can stop a fill once it started,
 * so the screen does not offer one. The server path reports only start and end, so this shows
 * one honest step and the elapsed time, not invented phases.
 */
import { elapsed, h, heading } from '../dom';
import { state } from '../state';
import type { ViewParts } from '../shell';

export function runningView(): ViewParts & { update: () => void } {
  const step = h('div', { class: 'run-step' });
  const time = h('span', { class: 'mono' });
  const fill = h('div', { class: 'bar-fill' });
  const bar = h('div', {
    class: 'bar', role: 'progressbar', 'aria-label': 'Fill progress', 'aria-valuemin': '0', 'aria-valuemax': '100',
  }, fill);

  const update = () => {
    const run = state.run;
    if (!run) return;
    step.textContent = run.text;
    const pct = Math.max(5, Math.min(100, run.pct));
    fill.style.width = pct + '%';
    bar.setAttribute('aria-valuenow', String(pct));
    time.textContent = elapsed(Date.now() - run.startedAt);
  };
  update();
  const timer = setInterval(() => { time.textContent = state.run ? elapsed(Date.now() - state.run.startedAt) : ''; }, 1000);

  return {
    bar: 'plain',
    body: h('div', { class: 'stack' },
      h('div', { class: 'card' },
        h('div', { class: 'card-row' },
          h('span', { class: 'spinner', 'aria-hidden': 'true' }),
          heading('Filling the form')),
        h('div', { 'aria-live': 'polite' }, step),
        bar,
        h('div', { class: 'muted small' }, 'Time: ', time)),
      h('p', { class: 'muted small center' }, 'Keep this tab open and do not click on the form until this finishes.')),
    actions: null,
    update,
    dispose: () => clearInterval(timer),
  };
}
