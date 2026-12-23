/** Settings: AI client access to customer data (approvals), and build information. */
import { button, h, heading } from '../dom';
import { decideRequest, loadPrivacy, setSessionAccess, type PrivacyState } from '../privacy';
import { provenanceLine, type Provenance } from '../session';
import type { ViewParts } from '../shell';

export interface SettingsActions {
  back: () => void;
  say: (t: string, tone: any) => void;
  onPending: (n: number) => void;
}

export function settingsView(prov: Provenance | null, a: SettingsActions): ViewParts {
  const ai = h('div', { class: 'stack' });

  function paint(p: PrivacyState) {
    a.onPending(p.requests.length);
    const policy = h('p', { class: 'small' },
      h('span', { class: 'pill ' + (p.enabled ? 'ok' : 'low') }, p.enabled ? 'Allowed for this cafe' : 'Off for this cafe'),
      ' ',
      p.enabled ? 'Each AI client session still needs your approval.' : 'A workspace admin can turn it on in Hub Settings.');

    const sessions = p.sessions.length
      ? h('ul', { class: 'box-list' }, p.sessions.map((s) => h('li', { class: 'box-row' },
        h('div', { class: 'row-copy' }, h('span', { class: 'row-name' }, s.clientName), h('span', { class: 'row-sub' }, s.active ? 'Can read customer data' : 'Cannot read customer data')),
        button(s.active ? 'Turn off' : 'Allow', 'btn tiny' + (s.active ? '' : ' primary'), async (e) => {
          (e.currentTarget as HTMLButtonElement).disabled = true;
          try { await setSessionAccess(s.sessionId, !s.active); await refresh(); } catch (err) { a.say((err as Error).message, 'danger'); await refresh(); }
        }, { disabled: !p.enabled && !s.active }))))
      : h('p', { class: 'muted small' }, 'No AI client is connected.');

    const requests = p.requests.map((r) => {
      const agree = h('input', { type: 'checkbox', id: 'agree-' + r.id }) as HTMLInputElement;
      const approve = button('Approve for 5 minutes', 'btn primary grow', async () => {
        approve.disabled = true;
        try { await decideRequest(r.id, true, agree.checked); a.say('Approved for 5 minutes. Ask the AI client to try again.', 'success'); }
        catch (err) { a.say((err as Error).message, 'danger'); }
        await refresh();
      }, { disabled: true });
      agree.addEventListener('change', () => { (approve as HTMLButtonElement).disabled = !agree.checked; });
      return h('div', { class: 'card tone-warn' },
        h('div', { class: 'card-title' }, r.profileLabel),
        h('div', { class: 'muted small' }, 'Asked by ' + r.clientName),
        h('div', { class: 'small' }, 'Fields: ' + (r.fields.join(', ') || 'none')),
        r.categories.length ? h('div', { class: 'muted small' }, 'Categories: ' + r.categories.join(', ')) : null,
        h('label', { class: 'check small', for: 'agree-' + r.id }, agree,
          ' I told this customer and they agreed to share these fields with this AI client for form filling.'),
        h('div', { class: 'action-row' }, approve, button('Reject', 'btn secondary', async () => {
          try { await decideRequest(r.id, false, false); a.say('Request rejected.', 'warning'); } catch (err) { a.say((err as Error).message, 'danger'); }
          await refresh();
        })));
    });

    ai.replaceChildren(...[policy, h('h3', { class: 'section-title' }, 'Connected AI clients'), sessions,
      requests.length ? h('h3', { class: 'section-title' }, `Waiting for you (${requests.length})`) : null, ...requests].filter(Boolean) as HTMLElement[]);
  }

  async function refresh() {
    try { paint(await loadPrivacy()); }
    catch {
      ai.replaceChildren(h('div', { class: 'empty-state', role: 'alert' },
        h('p', { class: 'muted' }, 'Could not load AI access settings. Customer data stays blocked unless the server allows it.'),
        button('Retry', 'btn secondary', () => void refresh())));
    }
  }

  ai.replaceChildren(h('div', { class: 'card skeleton', 'aria-busy': 'true' }, h('div', { class: 'sk-lines' }, h('div'), h('div'))));
  void refresh();
  const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 5000);

  const build = prov
    ? h('section', { class: 'card' },
      h('h3', { class: 'section-title' }, 'Build'),
      h('p', { class: 'mono small' }, provenanceLine(prov)),
      prov.mismatch ? h('p', { class: 'small tone-danger-text', role: 'note' }, 'Extension and server builds differ. Load the latest extension zip.') : null)
    : null;

  return {
    bar: null,
    body: h('div', { class: 'stack' },
      h('div', { class: 'side-head' }, button('←', 'icon-btn', a.back, { 'aria-label': 'Back' }), heading('Settings')),
      h('section', { class: 'card' }, h('h3', { class: 'section-title' }, 'AI access to customer data'), ai),
      h('section', { class: 'card' }, h('h3', { class: 'section-title' }, 'Theme'), h('p', { class: 'muted small' }, 'Follows the theme chosen in Hub Settings.')),
      build),
    actions: h('div', { class: 'action-row' }, button('Back', 'btn secondary grow', a.back)),
    dispose: () => clearInterval(timer),
  };
}

/** Pending approvals count, for the header dot, without opening Settings. */
export async function pendingApprovals(): Promise<number> {
  try { return (await loadPrivacy()).requests.length; } catch { return 0; }
}
