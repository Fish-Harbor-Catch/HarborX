import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { DEMO_PASSWORD } from '../../../backend/src/seed.js';
test.use({serviceWorkers:'block'});

test('admin filters financial reports and downloads the authorized auction CSV',async({page})=>{
  await page.goto('/login');await page.getByLabel('Email address').fill('admin@harborx.demo');await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  const fixture=await page.evaluate(async()=>(await(await fetch('/__test/payment-fixture',{method:'POST'})).json()));
  await page.goto('/admin/reports');await page.getByRole('combobox',{name:'Report sections'}).selectOption('auctions');
  await page.getByLabel('Period').selectOption('daily');await page.getByText('More filters',{exact:true}).click();await page.getByLabel('Search reports').fill(fixture.code);await page.getByRole('button',{name:'Apply filters'}).click();
  await expect(page.getByRole('row').filter({hasText:fixture.code})).toContainText('100,000.00');
  const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Export CSV'}).click();const download=await pending;const csv=await readFile(await download.path(),'utf8');expect(csv).toContain(fixture.code);expect(csv).toContain('100000');
});

test('buyer and seller cannot access admin reporting endpoints',async({browser})=>{
  for(const email of ['buyer@harborx.demo','seller@harborx.demo']) {const context=await browser.newContext();try{const login=await context.request.post('http://127.0.0.1:4173/api/auth/login',{data:{email,password:DEMO_PASSWORD}});expect(login.status()).toBe(200);for(const path of ['/api/reports/analytics','/api/reports/analytics/export']) expect((await context.request.get(`http://127.0.0.1:4173${path}?period=daily&date=2026-12-01`)).status()).toBe(403);}finally{await context.close();}}
});

test('report sections display and export filtered signed collection events',async({page})=>{
  await page.goto('/login');await page.getByLabel('Email address').fill('admin@harborx.demo');await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  const fixture=await page.evaluate(async()=>{const lot=await(await fetch('/__test/payment-fixture',{method:'POST'})).json();const p=await(await fetch(`/api/lots/${lot.id}/payments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:60000,method:'cash',reference:'REPORT-CASH',request_key:crypto.randomUUID()})})).json();const correction=await fetch(`/api/lots/${lot.id}/payments/${p.payment.id}/corrections`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({corrected_amount:45000,reason:'Browser reporting correction',request_key:crypto.randomUUID()})});if(!correction.ok)throw new Error('fixture');return lot;});
  await page.goto('/admin/reports');const nav=page.getByRole('combobox',{name:'Report sections'});await nav.selectOption('collections');await page.getByLabel('Period').selectOption('daily');await page.getByText('More filters',{exact:true}).click();await page.getByLabel('Search reports').fill(fixture.code);await page.getByLabel('Payment method').selectOption('cash');await page.getByLabel('Recorded event type').selectOption('correction');await page.getByRole('button',{name:'Apply filters'}).click();
  const row=page.getByRole('row').filter({hasText:'REPORT-CASH'});await expect(row).toContainText('-15,000.00');await expect(row).toContainText('Correction adjustment');const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Export CSV'}).click();const csv=await readFile(await(await pending).path(),'utf8');expect(csv).toContain('REPORT-CASH');expect(csv).toMatch(/-15000/);expect(csv).toContain('correction');
  await nav.selectOption('outstanding');await expect(page.getByText('Current balances for the selected auction cohort; not historical period-end balances.')).toBeVisible();
  await expect(page.getByRole('combobox',{name:'Period',exact:true})).toBeVisible();await expect(page.getByRole('textbox',{name:'Search reports'})).toBeVisible();await expect(page.getByRole('textbox',{name:'Fish species'})).toBeVisible();
});

test('report filters remain labelled, keyboard accessible and usable at the viewport width',async({page})=>{
  await page.goto('/login');await page.getByLabel('Email address').fill('admin@harborx.demo');await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();await page.goto('/admin/reports');
  await expect(page.getByLabel('Search reports')).toBeHidden();
  const period=page.getByLabel('Period');await expect(period).toBeVisible();await period.focus();await expect(period).toBeFocused();const outline=await period.evaluate(e=>getComputedStyle(e).outlineStyle);expect(outline).not.toBe('none');
  await page.keyboard.press('Tab');await expect(page.getByLabel('Date',{exact:true})).toBeFocused();const box=await period.boundingBox(),viewport=page.viewportSize();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(viewport.width+1);
  await page.getByRole('combobox',{name:'Report sections'}).selectOption('auctions');await expect(page.getByRole('button',{name:'Export CSV'})).toBeVisible();
});

test('report errors recover, failed exports report failure and offline access is blocked',async({page,context})=>{
  await page.goto('/login');await page.getByLabel('Email address').fill('admin@harborx.demo');await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  await page.route('**/api/reports/analytics?*',route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":"unavailable"}'}),{times:1});await page.goto('/admin/reports');await expect(page.getByText('Unable to load report. Check the date range and connection.')).toBeVisible();await page.getByRole('button',{name:'Retry'}).click();await expect(page.getByRole('button',{name:'Export CSV'})).toBeVisible();
  await page.route('**/api/reports/analytics/export?*',route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":"unavailable"}'}),{times:1});await page.getByRole('button',{name:'Export CSV'}).click();await expect(page.getByText('Could not export the report.')).toBeVisible();
  await context.setOffline(true);await expect(page.getByText('Reports are unavailable while offline.')).toBeVisible();await expect(page.getByRole('button',{name:'Apply filters'})).toBeDisabled();await expect(page.getByRole('button',{name:'Export CSV'})).toHaveCount(0);await context.setOffline(false);
});

test('financial report data is cleared when switching from admin to buyer',async({page})=>{
  await page.goto('/login');await page.getByLabel('Email address').fill('admin@harborx.demo');await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();await page.goto('/admin/reports');await expect(page.getByRole('combobox',{name:'Report sections'})).toBeVisible();await page.getByRole('button',{name:'Sign out'}).click(); await page.getByRole("dialog", { name: "Sign out?", exact: true }).getByRole("button", { name: "Sign out", exact: true }).click();await expect(page.getByLabel('Email address')).toBeVisible();
  await page.getByLabel('Email address').fill('buyer@harborx.demo');await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();await page.goto('/admin/reports');await expect(page.getByRole('combobox',{name:'Report sections'})).toHaveCount(0);expect(await page.evaluate(async()=>(await fetch('/api/reports/analytics?period=daily&date=2026-12-01')).status)).toBe(403);
});

test('a pending admin report cannot restore financial data after logout and account switch',async({page})=>{
  await page.goto('/login');await page.getByLabel('Email address').fill('admin@harborx.demo');await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  let release, received;const held=new Promise(resolve=>{release=resolve;});const requested=new Promise(resolve=>{received=resolve;});
  await page.route('**/api/reports/analytics?*',async route=>{const response=await route.fetch();received();await held;await route.fulfill({response}).catch(()=>{});},{times:1});
  await page.goto('/admin/reports');await requested;await page.getByRole('button',{name:'Sign out'}).click(); await page.getByRole("dialog", { name: "Sign out?", exact: true }).getByRole("button", { name: "Sign out", exact: true }).click();await expect(page.getByLabel('Email address')).toBeVisible();
  expect(await page.evaluate(async()=>(await fetch('/api/auth/me')).status)).toBe(401);expect(await page.evaluate(async()=>(await fetch('/api/reports/analytics?period=daily&date=2026-12-01')).status)).toBe(401);
  await page.getByLabel('Email address').fill('buyer@harborx.demo');await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();release();
  await page.goto('/admin/reports');await expect(page.getByRole('combobox',{name:'Report sections'})).toHaveCount(0);expect(await page.evaluate(async()=>(await fetch('/api/reports/analytics?period=daily&date=2026-12-01')).status)).toBe(403);
});

test('admin visits all report sections using a custom Colombo date and actual invoice data',async({page})=>{
  await page.goto('/login');await page.getByLabel('Email address').fill('admin@harborx.demo');await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  const fixture=await page.evaluate(async()=>{const lot=await(await fetch('/__test/payment-fixture',{method:'POST'})).json();const response=await fetch(`/api/lots/${lot.id}/payments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:25000,method:'cash',reference:'ALL-SECTIONS',request_key:crypto.randomUUID()})});if(!response.ok)throw new Error('fixture');return lot;});
  await page.goto('/admin/reports');await page.getByLabel('Period').selectOption('custom');const today=await page.evaluate(()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));await page.getByLabel('Start date').fill(today);await page.getByLabel('End date').fill(today);await page.getByText('More filters',{exact:true}).click();await page.getByLabel('Search reports').fill(fixture.code);await page.getByRole('button',{name:'Apply filters'}).click();
  const nav=page.getByRole('combobox',{name:'Report sections'});await expect(page.getByText('LKR 100,000.00').first()).toBeVisible();
  for(const [section,expected] of [['auctions',fixture.code],['commission',fixture.code],['sellers','LKR 95,000.00'],['collections','ALL-SECTIONS'],['outstanding','LKR 75,000.00'],['species','Yellowfin Tuna']]){await nav.selectOption(section);await expect(page.getByText(expected,{exact:false}).first()).toBeVisible();}
  await page.getByLabel('Sort by').selectOption('gross');await page.getByRole('button',{name:'Apply filters'}).click();await expect(page.getByText('Yellowfin Tuna').first()).toBeVisible();
});
