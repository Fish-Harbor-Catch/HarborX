import { test, expect } from "@playwright/test";
import { DEMO_PASSWORD } from "../../../backend/src/seed.js";

async function setup(page) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill('admin@harborx.demo');
  await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('#main-content h1')).toBeVisible();
  const { invoices, user } = await page.evaluate(async () => ({ invoices: (await (await fetch('/api/payments')).json()).invoices, user: (await (await fetch('/api/auth/me')).json()).user }));
  const invoice = invoices.find((item) => item.payment_due_at && Number(item.outstanding_balance) > 0);
  expect(invoice).toBeTruthy();
  const mobile = page.getByRole('button', { name: 'More navigation options' });
  if (await mobile.isVisible()) await mobile.click();
  await page.getByRole('complementary', { name: 'Harbor navigation' }).getByRole('button', { name: 'Payments', exact: true }).click();
  return { invoice, key: `harborx.deadline-intent.${user.id}.${invoice.id}` };
}
async function openForm(page, invoice) {
  await page.getByRole('row').filter({ hasText: invoice.code }).getByRole('button', { name: /Details/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Payments', exact: true }).click();
  await page.getByRole('button', { name: 'Extend payment deadline' }).click();
  return page.locator('form').filter({ has: page.getByLabel('New date') });
}
async function fillForm(form, invoice) {
  const year = new Date(invoice.payment_due_at).getUTCFullYear() + 1;
  await form.getByLabel('New date').fill(`${year}-12-01`);
  await form.getByLabel('New time').fill('12:00');
  await form.getByLabel('Extension reason').fill('Browser safety verification');
}
const warning = 'Storage is unavailable. Reconcile the prior request before proceeding.';
function mutations(page, invoice) {
  const found = [];
  page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().endsWith(`/api/lots/${invoice.id}/payment-deadline`)) found.push(r.postDataJSON()); });
  return found;
}
async function counts(page, invoice) {
  return page.evaluate(async (id) => ({ history: (await (await fetch(`/api/lots/${id}/payments`)).json()).extensions.length, audit: (await (await fetch(`/__test/extension-audit/${id}`)).json()).count }), invoice.id);
}

test('storage read failure blocks extension without replacing an intent', async ({ page }) => {
  const { invoice, key } = await setup(page); const sent = mutations(page, invoice);
  await page.evaluate((key) => { const original = Storage.prototype.getItem; Storage.prototype.getItem = function(k) { if (k === key) throw new Error('blocked'); return original.call(this, k); }; }, key);
  await openForm(page, invoice);
  await expect(page.getByText(warning)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm extension' })).toBeDisabled();
  expect(sent).toHaveLength(0);
});

test('storage write failure prevents a deadline mutation', async ({ page }) => {
  const { invoice, key } = await setup(page); const sent = mutations(page, invoice);
  const form = await openForm(page, invoice); await fillForm(form, invoice);
  await page.evaluate((key) => { const original = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v) { if (k === key) throw new Error('blocked'); return original.call(this, k, v); }; }, key);
  page.on('dialog', (d) => d.accept());
  await form.getByRole('button', { name: 'Confirm extension' }).click();
  await expect(page.getByText(warning)).toBeVisible(); expect(sent).toHaveLength(0);
});

test('malformed retained extension is preserved and blocks submission', async ({ page }) => {
  const { invoice, key } = await setup(page); const sent = mutations(page, invoice);
  await page.evaluate((key) => localStorage.setItem(key, '{broken'), key);
  await openForm(page, invoice);
  await expect(page.getByText(warning)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm extension' })).toBeDisabled();
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe('{broken'); expect(sent).toHaveLength(0);
});

test('confirmed extension survives storage removal failure and can be reconciled', async ({ page }) => {
  const { invoice, key } = await setup(page); const before = await counts(page, invoice); const sent = mutations(page, invoice);
  const form = await openForm(page, invoice); await fillForm(form, invoice);
  await page.evaluate((key) => { const original = Storage.prototype.removeItem; Storage.prototype.removeItem = function(k) { if (k === key) throw new Error('blocked'); return original.call(this, k); }; }, key);
  page.on('dialog', (d) => d.accept()); await form.getByRole('button', { name: 'Confirm extension' }).click();
  await expect(page.getByText(/Deadline extension confirmed/)).toBeVisible(); await expect(page.getByText(/Storage is unavailable/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry extension' })).toBeVisible();
  const retained = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), key));
  expect(retained.request_key).toBe(sent[0].request_key); expect(sent).toHaveLength(1);
  const after = await counts(page, invoice); expect(after.history).toBe(before.history + 1); expect(after.audit).toBe(before.audit + 1);
  await page.getByRole('button', { name: 'Retry extension' }).click();
  await expect.poll(() => sent.length).toBe(2); expect(sent[1]).toEqual(sent[0]);
  const replay = await counts(page, invoice); expect(replay).toEqual(after);
});

test('rapid duplicate extension submissions produce one mutation', async ({ page }) => {
  const { invoice } = await setup(page); const before = await counts(page, invoice); const sent = mutations(page, invoice);
  const form = await openForm(page, invoice); await fillForm(form, invoice); page.on('dialog', (d) => d.accept());
  await page.route(`**/api/lots/${invoice.id}/payment-deadline`, async (route) => { await new Promise((resolve) => setTimeout(resolve, 200)); await route.continue(); });
  await form.evaluate((node) => { node.requestSubmit(); node.requestSubmit(); });
  await expect(page.getByText('Deadline extension confirmed.')).toBeVisible(); expect(sent).toHaveLength(1);
  const after = await counts(page, invoice); expect(after.history).toBe(before.history + 1); expect(after.audit).toBe(before.audit + 1);
});

test('offline extension waits for explicit submission after reconnect', async ({ page, context }) => {
  const { invoice } = await setup(page); const before = await counts(page, invoice); const sent = mutations(page, invoice);
  const form = await openForm(page, invoice); await fillForm(form, invoice); page.on('dialog', (d) => d.accept());
  await context.setOffline(true);
  await expect(page.getByText('A live connection is required.')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Confirm extension' })).toBeDisabled(); expect(sent).toHaveLength(0);
  await context.setOffline(false); await expect(form.getByRole('button', { name: 'Confirm extension' })).toBeEnabled();
  expect(sent).toHaveLength(0); await expect(form.getByLabel('Extension reason')).toHaveValue('Browser safety verification');
  await form.getByRole('button', { name: 'Confirm extension' }).click(); await expect(page.getByText('Deadline extension confirmed.')).toBeVisible();
  expect(sent).toHaveLength(1); const after = await counts(page, invoice); expect(after.history).toBe(before.history + 1); expect(after.audit).toBe(before.audit + 1);
});

async function signIn(page, email) {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('#main-content h1')).toBeVisible();
}
async function navigatePayments(page) {
  const mobile = page.getByRole('button', { name: 'More navigation options' });
  if (await mobile.isVisible()) await mobile.click();
  await page.getByRole('complementary', { name: 'Harbor navigation' }).getByRole('button', { name: 'Payments', exact: true }).click();
}

test('retained extension is isolated between admins and survives UI reauthentication', async ({ page }) => {
  const { invoice, key } = await setup(page); const before = await counts(page, invoice); const sent = mutations(page, invoice);
  const form = await openForm(page, invoice); await fillForm(form, invoice); page.on('dialog', (d) => d.accept());
  await page.route(`**/api/lots/${invoice.id}/payment-deadline`, async (route) => { const response = await route.fetch(); expect(response.status()).toBe(201); await route.abort('failed'); }, { times: 1 });
  await form.getByRole('button', { name: 'Confirm extension' }).click();
  await expect(page.getByText('The result is uncertain. Retry the same request to reconcile it.')).toBeVisible();
  const original = sent[0];
  await page.route(`**/api/lots/${invoice.id}/payment-deadline`, (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Session expired"}' }), { times: 1 });
  await page.getByRole('button', { name: 'Retry extension' }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), key)).request_key).toBe(original.request_key);
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click(); await page.getByRole("dialog", { name: "Sign out?", exact: true }).getByRole("button", { name: "Sign out", exact: true }).click(); await signIn(page, 'browser-admin@harborx.demo'); await navigatePayments(page);
  const other = await openForm(page, invoice); await expect(other.getByLabel('Extension reason')).toHaveValue(''); expect(sent).toHaveLength(2);
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).not.toBeNull();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click(); await page.getByRole("dialog", { name: "Sign out?", exact: true }).getByRole("button", { name: "Sign out", exact: true }).click(); await signIn(page, 'admin@harborx.demo'); await navigatePayments(page);
  await page.getByRole('row').filter({ hasText: invoice.code }).getByRole('button', { name: /Details/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Payments', exact: true }).click(); await page.getByRole('button', { name: 'Extend payment deadline' }).click();
  await expect(page.locator('form').filter({ has: page.getByRole('button', { name: 'Retry extension' }) })).toContainText('Browser safety verification');
  await page.getByRole('button', { name: 'Retry extension' }).click(); await expect(page.getByText('Deadline extension confirmed.')).toBeVisible();
  expect(sent[2]).toEqual(original); const after = await counts(page, invoice); expect(after.history).toBe(before.history + 1); expect(after.audit).toBe(before.audit + 1);
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
});

test('confirmed extension reports dashboard refresh failure and recovers', async ({ page }) => {
  const { invoice } = await setup(page); const before = await counts(page, invoice); const sent = mutations(page, invoice);
  const form = await openForm(page, invoice); await fillForm(form, invoice); page.on('dialog', (d) => d.accept());
  let failRefresh = false;
  await page.route('**/api/payments', async (route) => { if (failRefresh) await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"test refresh failure"}' }); else await route.continue(); });
  await page.route(`**/api/lots/${invoice.id}/payment-deadline`, async (route) => { const result = await route.fetch(); expect(result.status()).toBe(201); failRefresh = true; await route.fulfill({ response: result }); }, { times: 1 });
  await form.getByRole('button', { name: 'Confirm extension' }).click();
  await expect(page.getByText('Deadline extension confirmed.')).toBeVisible();
  await expect(page.getByText('Extension confirmed, but refresh failed.')).toBeVisible(); expect(sent).toHaveLength(1);
  const after = await counts(page, invoice); expect(after.history).toBe(before.history + 1); expect(after.audit).toBe(before.audit + 1);
  failRefresh = false;
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await page.reload(); await expect(page.getByRole('row').filter({ hasText: invoice.code })).toContainText(String(new Date(sent[0].payment_deadline).getUTCFullYear()));
  expect(sent).toHaveLength(1);
});

test.describe('extension history network control', () => {
test.use({ serviceWorkers: 'block' });
test('extension history distinguishes loading failure and empty recovery', async ({ page }) => {
  await setup(page);
  const invoice = await page.evaluate(async () => (await (await fetch('/__test/payment-fixture', { method: 'POST' })).json()));
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: invoice.code })).toBeVisible();
  let release, arrived;
  const waiting = new Promise((resolve) => { release = resolve; });
  const received = new Promise((resolve) => { arrived = resolve; });
  await page.route(`**/api/lots/${invoice.id}/payments`, async (route) => { arrived(); await waiting; await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"history unavailable"}' }); }, { times: 1 });
  await page.getByRole('row').filter({ hasText: invoice.code }).getByRole('button', { name: /Details/ }).click();
  await received;
  await page.getByRole('dialog').getByRole('button', { name: 'Payments', exact: true }).click();
  const section = page.getByRole('region', { name: 'Deadline extension history' });
  await expect(section.getByRole('status')).toBeVisible(); release();
  await expect(section.getByText('Could not load deadline extension history.')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
  await openForm(page, invoice);
  await expect(section.getByText('No deadline extensions recorded.')).toBeVisible();
});
});

test('extension history administrative details are hidden from buyers and sellers', async ({ page }) => {
  for (const email of ['buyer@harborx.demo', 'seller@harborx.demo']) {
    await page.goto('/login'); await signIn(page, email);
    const invoices = await page.evaluate(async () => (await (await fetch('/api/payments')).json()).invoices);
    expect(invoices.length).toBeGreaterThan(0);
    const direct = page.getByRole('navigation', { name: 'Mobile navigation bar' }).getByRole('button', { name: 'Payments', exact: true });
    if (await direct.isVisible()) await direct.click(); else await navigatePayments(page);
    await page.getByRole('row').filter({ hasText: invoices[0].code }).getByRole('button', { name: /Details/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Payments', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Deadline extension history' })).toHaveCount(0);
    await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click(); await page.getByRole("dialog", { name: "Sign out?", exact: true }).getByRole("button", { name: "Sign out", exact: true }).click();
  }
});
