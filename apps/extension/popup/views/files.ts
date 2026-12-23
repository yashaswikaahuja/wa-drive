/** Files: the customer's photos and PDFs. Tap a file, then the highlighted upload box on the page. */
import { button, getPhone, h, heading } from '../dom';
import { state } from '../state';
import {
  FILES_RENDER_MAX, armFile, cachedFiles, cancelThumbs, disarmFile, groupByTag, loadFiles, peopleIds, requestThumb, thumbUrls,
  type DriveFile,
} from '../files-data';
import type { ViewParts } from '../shell';

export function filesView(profile: any, a: { back: () => void; openInHub: () => void; say: (t: string, tone: any) => void }): ViewParts {
  const host = h('div', { class: 'stack' });
  let unsortedOpen = false;
  let armed: string | null = null;
  let observer: IntersectionObserver | null = null;
  const body = h('div', { class: 'stack' },
    h('div', { class: 'side-head' }, button('←', 'icon-btn', a.back, { 'aria-label': 'Back' }), heading('Files')),
    h('p', { class: 'muted small' }, 'Tap a file, then the highlighted upload box on the form. You can also drag a file onto the box.'),
    host);

  function tile(f: DriveFile): HTMLElement {
    const thumb = h('span', { class: 'file-thumb', 'aria-hidden': 'true' }, f.kind === 'pdf' ? 'PDF' : 'IMG');
    const url = thumbUrls.get(f.id);
    if (url) thumb.replaceChildren(h('img', { alt: '', src: url }));
    else thumb.dataset.thumb = f.id;
    const el = h('button', {
      type: 'button', class: 'file-tile' + (armed === f.id ? ' armed' : ''), draggable: 'true',
      'aria-pressed': armed === f.id ? 'true' : 'false', 'aria-label': `${f.fileName}, ${f.kind === 'pdf' ? 'PDF' : f.tag || 'image'}`,
    }, thumb, h('span', { class: 'file-name' }, f.fileName), h('span', { class: 'file-kind' }, f.kind === 'pdf' ? 'PDF' : f.tag || 'Image'));
    const arm = async (autoPlace: boolean) => {
      armed = f.id;
      host.querySelectorAll('.file-tile.armed').forEach((x) => { x.classList.remove('armed'); x.setAttribute('aria-pressed', 'false'); });
      el.classList.add('armed');
      el.setAttribute('aria-pressed', 'true');
      a.say(autoPlace ? 'Now click the highlighted upload box on the form' : 'Drop it on the highlighted upload box', 'info');
      const err = await armFile(state.page.tabId, f, autoPlace);
      if (err) a.say(err, 'danger');
    };
    el.addEventListener('click', (e) => { e.preventDefault(); void arm(true); });
    el.addEventListener('dragstart', (e: DragEvent) => {
      try { e.dataTransfer!.setData('text/plain', f.id); e.dataTransfer!.effectAllowed = 'copy'; } catch { /* stay */ }
      void arm(false);
    });
    el.addEventListener('dragend', () => { armed = null; el.classList.remove('armed'); disarmFile(); });
    return el;
  }

  function groups(files: DriveFile[]): HTMLElement[] {
    const visible = files.slice(0, FILES_RENDER_MAX);
    const out = groupByTag(visible).map((g) => h('section', { class: 'card' },
      h('h3', { class: 'section-title' }, g.title), h('div', { class: 'file-grid' }, g.items.map(tile))));
    if (files.length > visible.length) out.push(h('p', { class: 'muted small' }, `Showing ${visible.length} of ${files.length}. Open the Hub for the rest.`));
    return out;
  }

  function observe() {
    observer?.disconnect();
    const scroller = document.getElementById('view');
    observer = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const el = en.target as HTMLElement;
        observer!.unobserve(el);
        const files = cachedFiles(profile.id) || [];
        const f = files.find((x) => x.id === el.dataset.thumb);
        if (f) requestThumb(f, (url) => { if (url && el.isConnected) el.replaceChildren(h('img', { alt: '', src: url })); });
      }
    }, { root: scroller, rootMargin: '120px', threshold: 0.01 });
    host.querySelectorAll('[data-thumb]').forEach((el) => observer!.observe(el));
  }

  function paint(files: DriveFile[]) {
    const ids = peopleIds(profile, state.profiles);
    const own = files.filter((f) => f.personId === String(profile.id));
    const unsorted = files.filter((f) => !f.personId || !ids.has(f.personId));
    const parts: (HTMLElement | null)[] = own.length
      ? groups(own)
      : [h('div', { class: 'empty-state' }, h('p', { class: 'muted' }, files.length ? `No files filed under ${profile.name || 'this customer'} yet.` : 'No photos or PDFs for this customer yet.'))];
    if (unsorted.length) {
      parts.push(h('button', {
        type: 'button', class: 'btn secondary block', 'aria-expanded': String(unsortedOpen),
        onClick: () => { unsortedOpen = !unsortedOpen; paint(files); },
      }, `${unsortedOpen ? 'Hide' : 'Show'} files not sorted yet (${unsorted.length})`));
      if (unsortedOpen) parts.push(...groups(unsorted));
    }
    host.replaceChildren(...parts.filter(Boolean) as HTMLElement[]);
    observe();
  }

  if (!getPhone(profile)) {
    host.replaceChildren(h('div', { class: 'empty-state' }, h('p', { class: 'muted' }, 'No phone on file. Files are stored by phone number.')));
  } else {
    const cached = cachedFiles(profile.id);
    if (cached) paint(cached);
    else host.replaceChildren(h('div', { class: 'card skeleton', 'aria-busy': 'true', 'aria-label': 'Loading files' }, h('div', { class: 'sk-grid' }, h('div'), h('div'), h('div'))));
    loadFiles(profile).then((files) => { if (host.isConnected) paint(files); }).catch(() => {
      if (!host.isConnected || cached) return;
      host.replaceChildren(h('div', { class: 'empty-state', role: 'alert' },
        h('div', { class: 'empty-title' }, 'Could not load the files'),
        h('p', { class: 'muted' }, 'Check the connection, then open Files again.')));
    });
  }

  return {
    bar: 'plain',
    body,
    actions: h('div', { class: 'action-row' }, button('Back', 'btn secondary grow', a.back), button('Open in Hub', 'btn ghost', a.openInHub)),
    dispose: () => { observer?.disconnect(); cancelThumbs(); if (armed) disarmFile(); },
  };
}

/** Called when the page reports a placed file (runtime message cc_file_placed). */
export function clearArmedTiles() {
  document.querySelectorAll('.file-tile.armed').forEach((x) => { x.classList.remove('armed'); x.setAttribute('aria-pressed', 'false'); });
}
