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
