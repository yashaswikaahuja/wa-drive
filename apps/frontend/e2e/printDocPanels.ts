import { expect, type Locator, type Page } from '@playwright/test';

/** Print Doc side panels on tablet/desktop (PrintToolbar.tsx). */
export type PrintDocPanel = 'files' | 'pages' | 'photo' | 'edit' | 'print';

/** Open one side panel (no-op on the phone layout, which has no rail). */
export async function openPanel(page: Page, id: PrintDocPanel) {
  const tab = page.locator(`[data-doc-print-panel-tab="${id}"]`);
  if (!(await tab.count())) return;
  if ((await tab.getAttribute('aria-pressed')) !== 'true') await tab.click();
  await expect(page.locator(`[data-doc-print-panel="${id}"]`)).toBeVisible();
}

/**
 * The control for `selector`, made visible: on tablet/desktop the panel that
 * holds it is opened. On the phone layout nothing changes (callers open More).
 */
export async function reveal(page: Page, selector: string): Promise<Locator> {
  const el = page.locator(selector).first();
  if (await el.isVisible().catch(() => false)) return el;
  const tabs = page.locator('[data-doc-print-panel-tab]');
  const n = await tabs.count();
  for (let i = 0; i < n; i++) {
    const id = (await tabs.nth(i).getAttribute('data-doc-print-panel-tab')) as PrintDocPanel;
    await openPanel(page, id);
    if (await el.isVisible().catch(() => false)) return el;
  }
  return el;
}
