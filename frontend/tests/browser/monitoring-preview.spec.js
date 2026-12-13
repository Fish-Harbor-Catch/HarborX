import { test, expect } from '@playwright/test';
import { DEMO_PASSWORD } from '../../../backend/src/seed.js';

async function login(page, email = 'admin@harborx.demo') {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}
async function payments(page) {
  const direct = page.getByRole('navigation', { name: 'Mobile navigation bar' }).getByRole('button', { name: 'Payments', exact: true });
  if (await direct.isVisible()) { await direct.click(); return; }
  const more = page.getByRole('button', { name: 'More navigation options' });
  if (await more.isVisible()) await more.click();
  await page.getByRole('complementary', { name: 'Harbor navigation' }).getByRole('button', { name: 'Payments', exact: true }).click();
}

test('enabled admin monitoring loads authorized backend data and supports search and sorting', async ({ page }) => {
  await login(page); await payments(page);
  const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Payment monitoring preview' }) });
  await expect(panel.getByText(/verification pending/i)).toBeVisible();
  let release; const gate = new Promise((resolve) => { release = resolve; }); let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  let requests = 0;
  await page.route('**/api/admin/payment-monitoring', async (route) => { requests++; if (requests === 1) { entered(); await gate; } await route.continue(); });
  await panel.getByRole('button', { name: 'Refresh monitoring' }).click(); await started;
  await expect(panel.getByRole('status')).toHaveText('Loading monitoring information…'); release();
  const backend = await page.evaluate(async () => (await (await fetch('/api/admin/payment-monitoring')).json()));
  expect(backend.buyers.length).toBeGreaterThan(0);
  const buyer = backend.buyers[0];
  const colombo = await page.evaluate((value) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)), backend.window_start);
  await expect(panel).toContainText(colombo);
  await expect(panel.getByRole('heading', { name: buyer.buyer_name })).toBeVisible();
  const article = panel.locator('article').filter({ has: page.getByRole('heading', { name: buyer.buyer_name }) });
  await expect(article).toContainText(`Recorded overdue invoices: ${buyer.recorded_overdue_invoice_count}`);
  await expect(article).toContainText('Confirmed buyer lateness: unknown');
  await expect(article).toContainText(`LKR ${Number(buyer.current_overdue_outstanding).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  const search = panel.getByRole('textbox', { name: 'Search buyers' });
  await search.fill(buyer.buyer_name.toUpperCase()); await expect(article).toBeVisible();
  await search.fill('not-a-real-buyer'); await expect(panel.getByText('No monitoring records.')).toBeVisible(); await search.clear();
  for (const value of ['balance', 'count']) {
    await panel.getByLabel('Sort by').selectOption(value);
    const names = await panel.locator('article h3').allTextContents();
    const expected = [...backend.buyers].sort((a,b) => value === 'count' ? b.recorded_overdue_invoice_count - a.recorded_overdue_invoice_count : Number(b.current_overdue_outstanding) - Number(a.current_overdue_outstanding)).map(b => b.buyer_name);
    expect(names).toEqual(expected);
  }
  await panel.getByRole('button', { name: 'Refresh monitoring' }).click(); await expect.poll(() => requests).toBeGreaterThanOrEqual(3);
});

test('monitoring displays errors and recovers on manual refresh', async ({ page }) => {
  await login(page); await payments(page);
  const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Payment monitoring preview' }) });
  await page.route('**/api/admin/payment-monitoring', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"test failure"}' }), { times: 1 });
  await panel.getByRole('button', { name: 'Refresh monitoring' }).click(); await expect(panel.getByText('Could not load monitoring information.')).toBeVisible();
  await panel.getByRole('button', { name: 'Refresh monitoring' }).click(); await expect(panel.getByText('Could not load monitoring information.')).toHaveCount(0);
  await expect(panel.getByText('Confirmed buyer lateness: unknown').first()).toBeVisible();
});

test('buyer and seller cannot access enabled admin monitoring', async ({ page }) => {
  for (const email of ['buyer@harborx.demo', 'seller@harborx.demo']) {
    await login(page, email); let requests = 0;
    page.on('request', (r) => { if (r.url().includes('/api/admin/payment-monitoring')) requests++; });
    await payments(page); await expect(page.getByRole('heading', { name: 'Payment monitoring preview' })).toHaveCount(0);
    expect(requests).toBe(0);
    expect(await page.evaluate(async () => (await fetch('/api/admin/payment-monitoring')).status)).toBe(403);
    await page.getByRole('button', { name: 'Sign out' }).click(); await page.getByRole("dialog", { name: "Sign out?", exact: true }).getByRole("button", { name: "Sign out", exact: true }).click();
  }
});

test('payment details render actual historical evidence in enabled preview', async ({ page }) => {
  await login(page); await payments(page);
  const invoices = await page.evaluate(async () => (await (await fetch('/api/payments')).json()).invoices);
  const invoice = invoices[0]; expect(invoice).toBeTruthy();
  const history = await page.evaluate(async (id) => (await (await fetch(`/api/lots/${id}/payments`)).json()), invoice.id);
  expect(history.historical).toBeTruthy();
  await page.getByRole('row').filter({ hasText: invoice.code }).getByRole('button', { name: /Details/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Payments', exact: true }).click();
  const section = page.getByRole('heading', { name: 'Historical payment information' }).locator('..');
  await expect(section.getByText('Confirmed buyer lateness: unknown')).toBeVisible();
  if (history.historical.historical_evidence === 'insufficient') await expect(section.getByText('Insufficient historical evidence')).toBeVisible();
  await expect(section).toContainText('Recorded settlement'); await expect(section).toContainText('Recorded late settlement');
  const format = (value) => page.evaluate((v) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v)), value);
  if (history.historical.recorded_settlement_at) await expect(section).toContainText(await format(history.historical.recorded_settlement_at));
  for (const occurrence of history.historical.recorded_overdue_occurrences) await expect(section).toContainText(await format(occurrence));
});

test('monitoring sorts distinct buyers by count and outstanding balance', async ({ page }) => {
  await login(page);
  const fixture=await page.evaluate(async()=>(await(await fetch('/__test/monitor-fixture',{method:'POST'})).json()));
  await payments(page);const panel=page.locator('section').filter({has:page.getByRole('heading',{name:'Payment monitoring preview'})});
  await panel.getByRole('button',{name:'Refresh monitoring'}).click();await expect(panel.getByRole('heading',{name:fixture.names[0]})).toBeVisible();
  await panel.getByRole('textbox',{name:'Search buyers'}).fill(fixture.names[0].split(' ')[1]);
  await panel.getByLabel('Sort by').selectOption('count');await expect(panel.locator('article h3')).toHaveText(fixture.names);
  await panel.getByLabel('Sort by').selectOption('balance');await expect(panel.locator('article h3')).toHaveText([...fixture.names].reverse());
  await expect(panel.locator('article').first()).toContainText('LKR 100.00');
  await expect(panel.getByText('Confirmed buyer lateness: unknown')).toHaveCount(2);
});

test('historical preview distinguishes recorded late settlement and insufficient evidence',async({page})=>{
  await login(page);const fixture=await page.evaluate(async()=>(await(await fetch('/__test/historical-fixture',{method:'POST'})).json()));await page.reload();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();await payments(page);
  for(const lot of fixture.lots){const actual=await page.evaluate(async id=>(await(await fetch(`/api/lots/${id}/payments`)).json()).historical,lot.id);await page.getByRole('row').filter({hasText:lot.code}).getByRole('button',{name:/Details/}).click();await page.getByRole('dialog').getByRole('button',{name:'Payments',exact:true}).click();const section=page.getByRole('heading',{name:'Historical payment information'}).locator('..');await expect(section).toContainText('Confirmed buyer lateness: unknown');if(lot.kind==='late'){expect(actual.recorded_late_settlement).toBe(true);await expect(section).toContainText('Recorded late settlement: Yes');}else{expect(actual.historical_evidence).toBe('insufficient');await expect(section).toContainText('Insufficient historical evidence');await expect(section).toContainText('Recorded late settlement: Unknown or unavailable');}await page.getByRole('dialog').getByRole('button',{name:'Close dialog'}).click();}
});

test('monitoring preview displays an empty response without implying buyer lateness',async({page})=>{
  await login(page);await payments(page);const panel=page.locator('section').filter({has:page.getByRole('heading',{name:'Payment monitoring preview'})});
  await page.route('**/api/admin/payment-monitoring',async route=>{const response=await route.fetch(),body=await response.json();body.buyers=[];await route.fulfill({response,json:body});},{times:1});await panel.getByRole('button',{name:'Refresh monitoring'}).click();await expect(panel.getByText('No monitoring records.')).toBeVisible();await expect(panel.locator('article')).toHaveCount(0);await expect(panel.getByText(/does not establish confirmed buyer lateness/)).toBeVisible();
});
