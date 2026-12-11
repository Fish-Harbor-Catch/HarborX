import { test, expect } from '@playwright/test';
import { DEMO_PASSWORD } from '../../../backend/src/seed.js';

test('countdown advances monotonically, refreshes once at deadline and cleans up on navigation', async ({ page }) => {
  await page.addInitScript(() => {
    let elapsed = 1000; const original = window.setInterval.bind(window); const timers = new Map(); let next = 100000;
    Object.defineProperty(performance, 'now', { value: () => elapsed });
    window.setInterval = (fn, delay, ...args) => {
      if (delay === 30000 || delay === 8000) { const id = next++; timers.set(id, { fn, delay, args }); return id; }
      return original(fn, delay, ...args);
    };
    const clear = window.clearInterval.bind(window);
    window.clearInterval = (id) => { if (!timers.delete(id)) clear(id); };
    window.advanceTestCountdown = (ms) => { elapsed += ms; for (const timer of timers.values()) if (timer.delay === 30000) timer.fn(...timer.args); };
    window.testCountdownTimers = () => [...timers.values()].filter((t) => t.delay === 30000).length;
  });
  let calls = 0;
  await page.route('**/api/payments', async (route) => {
    calls++; const response = await route.fetch(); const body = await response.json();
    body.invoices = body.invoices.slice(0, 1).map((i) => ({ ...i, payment_status: 'Pending', server_time: '2030-01-01T00:00:00Z', payment_due_at: '2030-01-01T00:02:00Z' }));
    await route.fulfill({ response, json: body });
  });
  await page.goto('/login'); await page.getByLabel('Email address').fill('admin@harborx.demo'); await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await expect(page.locator('#main-content h1')).toBeVisible();
  const more = page.getByRole('button', { name: 'More navigation options' }); if (await more.isVisible()) await more.click();
  await page.getByRole('complementary', { name: 'Harbor navigation' }).getByRole('button', { name: 'Payments', exact: true }).click();
  await expect(page.getByText('Time remaining: 0h 2m')).toBeVisible();
  await page.evaluate(() => { Date.now = () => 4102444800000; window.advanceTestCountdown(30000); });
  await expect(page.getByText('Time remaining: 0h 1m')).toBeVisible();
  const before = calls; await page.evaluate(() => window.advanceTestCountdown(90000));
  await expect.poll(() => calls).toBe(before + 1);
  await page.evaluate(() => window.advanceTestCountdown(30000));
  expect(calls).toBe(before + 1);
  const mobile = page.getByRole('button', { name: 'More navigation options' }); if (await mobile.isVisible()) await mobile.click();
  await page.getByRole('complementary', { name: 'Harbor navigation' }).getByRole('button', { name: 'Overview', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.testCountdownTimers())).toBe(0);
  const after = calls; await page.evaluate(() => window.advanceTestCountdown(120000)); expect(calls).toBe(after);
});

test('paid and missing deadline or server context never display an active countdown', async ({ page }) => {
  let active = 0;
  await page.route('**/api/payments', async (route) => { active++; try { const response = await route.fetch(); const body = await response.json(); const item = body.invoices[0];
    body.invoices = [ { ...item, id: 'paid-test', code: 'PAID-TEST', payment_status: 'Paid' }, { ...item, id: 'missing-test', code: 'MISSING-TEST', payment_status: 'Pending', payment_due_at: null, server_time: null } ];
    await route.fulfill({ response, json: body }); } finally { active--; } });
  await page.goto('/login'); await page.getByLabel('Email address').fill('admin@harborx.demo'); await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD); await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('#main-content h1')).toBeVisible(); const more = page.getByRole('button', { name: 'More navigation options' }); if (await more.isVisible()) await more.click();
  await page.getByRole('complementary', { name: 'Harbor navigation' }).getByRole('button', { name: 'Payments', exact: true }).click();
  const paid = page.getByRole('row').filter({ hasText: 'PAID-TEST' }); await expect(paid).toContainText('Paid'); await expect(paid).not.toContainText('Time remaining');
  const missing = page.getByRole('row').filter({ hasText: 'MISSING-TEST' }); await expect(missing).toContainText('Deadline or server time unavailable'); await expect(missing).not.toContainText('Overdue by');
  await expect.poll(() => active).toBe(0);
  await page.unrouteAll({ behavior: 'wait' });
});

test('payment dialog supports keyboard focus, tab containment and escape dismissal', async ({ page }) => {
  await page.goto('/login'); await page.getByLabel('Email address').fill('admin@harborx.demo'); await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD); await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('#main-content h1')).toBeVisible(); const more = page.getByRole('button', { name: 'More navigation options' }); if (await more.isVisible()) await more.click();
  await page.getByRole('complementary', { name: 'Harbor navigation' }).getByRole('button', { name: 'Payments', exact: true }).click();
  const details = page.getByRole('row').nth(1).getByRole('button', { name: /Details/ }); await details.focus(); await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog'); await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true); }
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); await expect(details).toBeFocused();
});

test('background recovery and deadline crossing share one refresh',async ({page})=>{
  await page.addInitScript(()=>{let elapsed=1000,state='visible';const original=setInterval.bind(window);Object.defineProperty(performance,'now',{value:()=>elapsed});Object.defineProperty(document,'visibilityState',{get:()=>state,configurable:true});window.setInterval=(fn,delay,...args)=>delay===8000?0:original(fn,delay,...args);window.changeTestVisibility=(next,ms=0)=>{elapsed+=ms;state=next;document.dispatchEvent(new Event('visibilitychange'));};});
  let calls=0,active=0;await page.route('**/api/payments',async route=>{calls++;active++;try {const response=await route.fetch(),body=await response.json();body.invoices=body.invoices.slice(0,1).map(i=>({...i,payment_status:'Pending',server_time:'2030-01-01T00:00:00Z',payment_due_at:'2030-01-01T00:10:00Z'}));await route.fulfill({response,json:body});} finally {active--;}});
  await page.goto('/login');await page.getByLabel('Email address').fill('admin@harborx.demo');await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.locator('#main-content h1')).toBeVisible();
  const more=page.getByRole('button',{name:'More navigation options'});if(await more.isVisible())await more.click();await page.getByRole('complementary',{name:'Harbor navigation'}).getByRole('button',{name:'Payments',exact:true}).click();await expect(page.getByText('Time remaining: 0h 10m')).toBeVisible();
  await expect.poll(()=>active).toBe(0);const before=calls;await page.evaluate(()=>{window.changeTestVisibility('hidden');window.changeTestVisibility('visible',600000);});await expect.poll(()=>calls).toBe(before+1);await expect.poll(()=>active).toBe(0);await expect(page.getByText('Time remaining: 0h 10m')).toBeVisible();
  await page.evaluate(()=>window.changeTestVisibility('visible'));expect(calls).toBe(before+1);
  await page.unrouteAll({ behavior: 'wait' });
});

test.describe('extended deadline countdown', () => {
  test.use({ serviceWorkers: 'block' });
  test('confirmed extension replaces the old countdown boundary without refresh loops', async ({ page }) => {
    await page.addInitScript(() => {
      let elapsed = 1000; const original = window.setInterval.bind(window); const timers = new Map(); let next = 100000;
      Object.defineProperty(performance, 'now', { value: () => elapsed });
      window.setInterval = (fn, delay, ...args) => { if (delay === 30000 || delay === 8000) { const id = next++; timers.set(id, { fn, delay, args }); return id; } return original(fn, delay, ...args); };
      const clear = window.clearInterval.bind(window); window.clearInterval = (id) => { if (!timers.delete(id)) clear(id); };
      window.advanceExtensionClock = (ms) => { elapsed += ms; for (const timer of timers.values()) if (timer.delay === 30000) timer.fn(...timer.args); };
    });
    await page.goto('/login'); await page.getByLabel('Email address').fill('admin@harborx.demo'); await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD); await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.locator('#main-content h1')).toBeVisible();
    const fixture = await page.evaluate(async () => (await (await fetch('/__test/payment-fixture', { method: 'POST' })).json()));
    const initial = await page.evaluate(async (id) => (await (await fetch('/api/payments')).json()).invoices.find(i => i.id === id), fixture.id);
    const oldDue = Date.parse(initial.payment_due_at); const serverTime = new Date(oldDue - 120000).toISOString(); let calls = 0, active = 0;
    await page.route('**/api/payments', async route => { calls++; active++; try { const response = await route.fetch(), body = await response.json(); body.invoices = body.invoices.filter(i => i.id === fixture.id).map(i => ({ ...i, server_time: serverTime })); await route.fulfill({ response, json: body }); } finally { active--; } });
    await page.reload(); await expect(page.locator('#main-content h1')).toBeVisible();
    const more = page.getByRole('button', { name: 'More navigation options' }); if (await more.isVisible()) await more.click();
    await page.getByRole('complementary', { name: 'Harbor navigation' }).getByRole('button', { name: 'Payments', exact: true }).click();
    const row = page.getByRole('row').filter({ hasText: fixture.code }); await expect(row).toContainText('Time remaining: 0h 2m');
    await row.getByRole('button', { name: /Details/ }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Payments', exact: true }).click(); await page.getByRole('button', { name: 'Extend payment deadline' }).click();
    const form = page.locator('form').filter({ has: page.getByLabel('New date') }); const year = new Date(oldDue).getUTCFullYear() + 1;
    await form.getByLabel('New date').fill(`${year}-01-01`); await form.getByLabel('New time').fill('12:00'); await form.getByLabel('Extension reason').fill('Countdown boundary test');
    page.on('dialog', dialog => dialog.accept()); await form.getByRole('button', { name: 'Confirm extension' }).click(); await expect(page.getByText('Deadline extension confirmed.')).toBeVisible();
    const history = await page.evaluate(async id => (await (await fetch(`/api/lots/${id}/payments`)).json()), fixture.id);
    expect(Date.parse(history.original_payment_due_at)).toBe(Date.parse(initial.original_payment_due_at));
    const newDue = Date.parse(history.payment_due_at); expect(newDue).toBeGreaterThan(oldDue);
    await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click(); await expect(row).toContainText(String(year)); await expect.poll(() => active).toBe(0);
    const before = calls; await page.evaluate(() => window.advanceExtensionClock(120000)); await expect(row).toContainText('Time remaining:'); expect(calls).toBe(before);
    await page.evaluate(ms => window.advanceExtensionClock(ms), newDue - oldDue); await expect.poll(() => calls).toBe(before + 1); await expect.poll(() => active).toBe(0);
    await page.evaluate(() => window.advanceExtensionClock(30000)); expect(calls).toBe(before + 1);
    await page.unrouteAll({ behavior: 'wait' });
  });
});

test('background recovery refreshes stale countdown context once', async ({ page }) => {
  await page.addInitScript(() => { let elapsed=1000,state='visible'; const original=setInterval.bind(window); Object.defineProperty(performance,'now',{value:()=>elapsed}); Object.defineProperty(document,'visibilityState',{get:()=>state,configurable:true}); window.setInterval=(fn,delay,...args)=>delay===8000?0:original(fn,delay,...args); window.changeTestVisibility=(next,ms=0)=>{elapsed+=ms;state=next;document.dispatchEvent(new Event('visibilitychange'));}; });
  let calls=0,active=0; await page.route('**/api/payments',async route=>{calls++;active++;try {const response=await route.fetch(),body=await response.json();body.invoices=body.invoices.slice(0,1).map(i=>({...i,payment_status:'Pending',server_time:'2030-01-01T00:00:00Z',payment_due_at:'2030-01-01T00:10:00Z'}));await route.fulfill({response,json:body});} finally {active--;}});
  await page.goto('/login'); await page.getByLabel('Email address').fill('admin@harborx.demo'); await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD); await page.getByRole('button',{name:'Sign in',exact:true}).click(); await expect(page.locator('#main-content h1')).toBeVisible();
  const more=page.getByRole('button',{name:'More navigation options'}); if(await more.isVisible())await more.click(); await page.getByRole('complementary',{name:'Harbor navigation'}).getByRole('button',{name:'Payments',exact:true}).click(); await expect(page.getByText('Time remaining: 0h 10m')).toBeVisible();
  await expect.poll(()=>active).toBe(0); const before=calls; await page.evaluate(()=>{window.changeTestVisibility('hidden');window.changeTestVisibility('visible',31000);}); await expect.poll(()=>calls).toBe(before+1); await expect.poll(()=>active).toBe(0); await expect(page.getByText('Time remaining: 0h 10m')).toBeVisible();
  await page.evaluate(()=>window.changeTestVisibility('visible')); expect(calls).toBe(before+1); await page.unrouteAll({behavior:'wait'});
});
