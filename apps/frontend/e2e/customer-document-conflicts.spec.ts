import { test, expect, type Page } from '@playwright/test';

/**
 * Customer page (#437 roadmap 2.1): a warning lists fields where the person's documents
 * disagree, from GET /customers/persons/:id/conflicts. No warning when the list is empty.
 */

const AUTH = {
  state: {
    accessToken: 'e2e-token',
    refreshToken: 'e2e-refresh',
    user: { id: 'u1', workspaceId: 'ws_e2e0001', name: 'Test Operator', email: 'qa@example.com', role: 'admin' },
    isAuthenticated: true,
  },
  version: 0,
};

const PHONE = '919800000001';
const PERSON = { id: 'p-ravi', name: 'Ravi Kumar', displayLabel: 'Ravi Kumar', relationship: 'self', createdAt: '2026-12-01', updatedAt: '2026-12-01' };

const CONFLICTS = [
  {
    field: 'name', kind: 'differs', closeSpelling: false,
    values: [
      { value: 'RAVI KUMAR SINGH', sources: [{ documentId: 'a', documentType: 'aadhaar', label: 'Aadhaar' }, { documentId: 'p', documentType: 'pan', label: 'PAN' }] },
      { value: 'RAVI KUMAR', sources: [{ documentId: 'm', documentType: 'marksheet_10th', label: '10th Marksheet' }] },
    ],
  },
  {
    field: 'father_name', kind: 'differs', closeSpelling: true,
    values: [
      { value: 'Ramesh Prasad', sources: [{ documentId: 'a', documentType: 'aadhaar', label: 'Aadhaar' }] },
      { value: 'Ramesh Parsad', sources: [{ documentId: 'm', documentType: 'marksheet_10th', label: '10th Marksheet' }] },
    ],
  },
];

async function setup(page: Page, conflicts: unknown[]) {
  await page.addInitScript((auth) => localStorage.setItem('cc-auth', JSON.stringify(auth)), AUTH);
  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.endsWith('/customers/households')) return json([{ phone: PHONE, person_count: '1', persons: [PERSON] }]);
    if (url.pathname.endsWith(`/customers/persons/${PERSON.id}/conflicts`)) return json({ conflicts });
    if (url.pathname.endsWith(`/customers/persons/${PERSON.id}`)) {
      return json({ id: PERSON.id, phone: PHONE, name: PERSON.name, displayLabel: PERSON.displayLabel, relationship: 'self', data: { name: { value: 'RAVI KUMAR SINGH', source: 'document', documentType: 'aadhaar' } } });
    }
    return json([]);
  });
}

test('documents that disagree are listed with their sources', async ({ page }) => {
  await setup(page, CONFLICTS);
  await page.goto(`/app/customers/${PHONE}?person=${PERSON.id}`, { waitUntil: 'domcontentloaded' });
  const box = page.locator('[data-doc-conflicts]');
  await expect(box).toBeVisible({ timeout: 30000 });
  await expect(box).toContainText('Documents disagree');
  const name = box.locator('[data-conflict-field="name"]');
  await expect(name).toContainText('RAVI KUMAR SINGH');
  await expect(name).toContainText('Aadhaar, PAN');
  await expect(name).toContainText('10th Marksheet');
  await expect(box.locator('[data-conflict-field="father_name"]')).toContainText('reading error');
});

test('no warning when the documents agree', async ({ page }) => {
  await setup(page, []);
  await page.goto(`/app/customers/${PHONE}?person=${PERSON.id}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Form readiness')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('[data-doc-conflicts]')).toHaveCount(0);
});

test('a failed check says so instead of looking like agreement', async ({ page }) => {
  await setup(page, []);
  await page.route(`**/api/customers/persons/${PERSON.id}/conflicts`, (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'boom' }) }));
  await page.goto(`/app/customers/${PHONE}?person=${PERSON.id}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-doc-conflicts-unavailable]')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('[data-doc-conflicts]')).toHaveCount(0);
});

test('the warning appears after an upload once background extraction has run', async ({ page }) => {
  await page.clock.install();
  await setup(page, []);
  // Extraction is slow here: the server reports the job pending for the first nine checks after
  // the upload (past 60 s), then the conflict the new file created and pending 0.
  let uploaded = false;
  let checksAfterUpload = 0;
  await page.route(`**/api/customers/persons/${PERSON.id}/conflicts`, (route) => {
    const n = uploaded ? ++checksAfterUpload : 0;
    const ready = n > 9;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conflicts: ready ? CONFLICTS : [], pending: uploaded && !ready ? 1 : 0 }) });
  });
  let uploadBody = '';
  await page.route('**/api/customers/upload', (route) => {
    uploaded = true;
    uploadBody = route.request().postDataBuffer()?.toString('latin1') || '';
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, fileId: 'f1', fileName: 'scan.jpg' }) });
  });
  await page.goto(`/app/customers/${PHONE}?person=${PERSON.id}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Form readiness')).toBeVisible({ timeout: 30000 });
  await page.locator('input[type="file"][accept="image/*,.pdf"]').first().setInputFiles({ name: 'scan.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  await expect.poll(() => checksAfterUpload, { timeout: 10000 }).toBe(1);
  expect(uploadBody).toMatch(/name="personId"\r\n\r\np-ravi\r\n/);
  await expect(page.locator('[data-doc-conflicts]')).toHaveCount(0);
  // Step the clock: each re-check is scheduled only after the previous answer arrives.
  while (checksAfterUpload < 10) {
    const before = checksAfterUpload;
    await page.clock.runFor(10000);
    await expect.poll(() => checksAfterUpload, { timeout: 10000 }).toBeGreaterThan(before);
  }
  await expect(page.locator('[data-doc-conflicts]')).toBeVisible({ timeout: 10000 });
  // pending is 0 now: no more checks.
  const done = checksAfterUpload;
  await page.clock.runFor(60000);
  await page.waitForTimeout(500);
  expect(checksAfterUpload).toBe(done);
});

test('an extraction still pending after 15 minutes is shown, not read as agreement', async ({ page }) => {
  await page.clock.install();
  await setup(page, []);
  let uploaded = false;
  let checksAfterUpload = 0;
  await page.route(`**/api/customers/persons/${PERSON.id}/conflicts`, (route) => {
    if (uploaded) checksAfterUpload++;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conflicts: [], pending: uploaded ? 1 : 0 }) });
  });
  await page.route('**/api/customers/upload', (route) => {
    uploaded = true;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, fileId: 'f2', fileName: 'scan.jpg' }) });
  });
  await page.goto(`/app/customers/${PHONE}?person=${PERSON.id}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Form readiness')).toBeVisible({ timeout: 30000 });
  await page.locator('input[type="file"][accept="image/*,.pdf"]').first().setInputFiles({ name: 'scan.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  await expect.poll(() => checksAfterUpload, { timeout: 10000 }).toBe(1);
  await expect(page.locator('[data-doc-conflicts-reading]')).toHaveCount(0);
  await page.clock.fastForward('16:00');
  await expect(page.locator('[data-doc-conflicts-reading]')).toBeVisible({ timeout: 10000 });
  const done = checksAfterUpload;
  await page.clock.runFor(60000);
  await page.waitForTimeout(500);
  expect(checksAfterUpload).toBe(done);
});
