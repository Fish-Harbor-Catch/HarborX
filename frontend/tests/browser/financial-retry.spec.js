import { test, expect } from '@playwright/test';
import { DEMO_PASSWORD } from '../../../backend/src/seed.js';
test.use({ serviceWorkers: 'block' });

async function setup(page) {
  await page.goto('/login'); await page.getByLabel('Email address').fill('admin@harborx.demo'); await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD); await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  const fixture = await page.evaluate(async () => (await (await fetch('/__test/payment-fixture',{method:'POST'})).json()));
  await page.reload(); await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  const more=page.getByRole('button',{name:'More navigation options'}); if(await more.isVisible()) await more.click();
  await page.getByRole('complementary',{name:'Harbor navigation'}).getByRole('button',{name:'Payments',exact:true}).click();
  return fixture;
}
async function openLot(page,fixture) {
  await page.getByRole('row').filter({hasText:fixture.code}).getByRole('button',{name:/Details/}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Payments',exact:true}).click();
}
async function audit(page,id) { return page.evaluate(async id=>(await (await fetch(`/__test/financial-audit/${id}`)).json()),id); }

test('fully settled payment lost response replays original intent without duplication',async ({page})=>{
  const fixture=await setup(page);await openLot(page,fixture);
  const form=page.locator('form').filter({has:page.getByRole('heading',{name:'Record a received payment'})});
  await form.getByLabel('Amount (LKR)').fill('100000');await form.getByLabel('Receipt / bank reference').fill('LOST-PAYMENT');
  let first,replay;
  await page.route(`**/api/lots/${fixture.id}/payments`,async route=>{first=route.request().postDataJSON();const response=await route.fetch();expect(response.status()).toBe(201);await route.abort('failed');},{times:1});
  await form.getByRole('button',{name:'Record payment'}).click();
  await expect(form.getByRole('button',{name:'Retry payment'})).toBeVisible();
  const stored=await page.evaluate(()=>Object.entries(localStorage).find(([k])=>k.startsWith('harborx.payment-intent.')));expect(JSON.parse(stored[1])).toEqual(first);
  await page.getByRole('dialog').getByRole('button',{name:'Close dialog'}).click();await openLot(page,fixture);
  const retry=page.locator('form').filter({has:page.getByRole('heading',{name:'Record a received payment'})});
  await expect(retry.getByLabel('Amount (LKR)')).toHaveValue('100000');await expect(retry.getByLabel('Receipt / bank reference')).toHaveValue('LOST-PAYMENT');
  await page.route(`**/api/lots/${fixture.id}/payments`,async route=>{replay=route.request().postDataJSON();await route.continue();},{times:1});
  await retry.getByRole('button',{name:'Retry payment'}).click(); await expect.poll(()=>replay).toEqual(first);
  await expect.poll(()=>page.evaluate(key=>localStorage.getItem(key),stored[0])).toBeNull();
  const history=await page.evaluate(async id=>(await (await fetch(`/api/lots/${id}/payments`)).json()),fixture.id);
  expect(history.payments).toHaveLength(1);expect(Number(history.balance)).toBe(0);expect((await audit(page,fixture.id))['Payment recorded']).toBe(1);
});

test('correction lost response restores and replays original correction without duplication',async ({page})=>{
  const fixture=await setup(page);
  const payment=await page.evaluate(async id=>{const r=await fetch(`/api/lots/${id}/payments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:60000,method:'cash',reference:'CORRECTION-SEED',request_key:crypto.randomUUID()})});return r.json();},fixture.id);
  expect(payment.payment).toBeTruthy();await openLot(page,fixture);
  await page.getByRole('row').filter({hasText:'CORRECTION-SEED'}).getByRole('button',{name:'Correct payment'}).click();
  let form=page.locator('form').filter({has:page.getByRole('heading',{name:/Correct payment/})});
  await form.getByLabel('Corrected amount (LKR)').fill('45000');await form.getByLabel('Correction reason').fill('Correct receipt amount');
  let first,replay;const path=`**/api/lots/${fixture.id}/payments/${payment.payment.id}/corrections`;
  await page.route(path,async route=>{first=route.request().postDataJSON();const response=await route.fetch();expect(response.status()).toBe(201);await route.abort('failed');},{times:1});
  await form.getByRole('button',{name:'Confirm correction'}).click();await expect(form.getByRole('button',{name:'Retry correction'})).toBeVisible();
  const stored=await page.evaluate(()=>Object.entries(localStorage).find(([k])=>k.startsWith('harborx.correction-intent.')));expect(JSON.parse(stored[1])).toEqual(first);
  await page.getByRole('dialog').getByRole('button',{name:'Close dialog'}).click();await openLot(page,fixture);
  await page.getByRole('row').filter({hasText:'CORRECTION-SEED'}).getByRole('button',{name:'Correct payment'}).click();
  form=page.locator('form').filter({has:page.getByRole('heading',{name:/Correct payment/})});await expect(form.getByLabel('Corrected amount (LKR)')).toHaveValue('45000');await expect(form.getByLabel('Correction reason')).toHaveValue('Correct receipt amount');
  await page.route(path,async route=>{replay=route.request().postDataJSON();await route.continue();},{times:1});await form.getByRole('button',{name:'Retry correction'}).click();await expect.poll(()=>replay).toEqual(first);
  await expect.poll(()=>page.evaluate(key=>localStorage.getItem(key),stored[0])).toBeNull();
  const history=await page.evaluate(async id=>(await (await fetch(`/api/lots/${id}/payments`)).json()),fixture.id);
  expect(history.payments).toHaveLength(1);expect(Number(history.payments[0].amount)).toBe(60000);expect(history.corrections).toHaveLength(1);expect(Number(history.paid_amount)).toBe(45000);expect(Number(history.balance)).toBe(55000);expect((await audit(page,fixture.id))['Payment corrected']).toBe(1);
});

test('payment storage read failure and malformed intent block new submissions',async ({page})=>{
  const fixture=await setup(page), user=await page.evaluate(async()=>(await(await fetch('/api/auth/me')).json()).user);
  const key=`harborx.payment-intent.${user.id}.${fixture.id}`;let sent=0;
  page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith(`/api/lots/${fixture.id}/payments`))sent++;});
  await page.evaluate(key=>{localStorage.setItem(key,'{broken');},key);await openLot(page,fixture);
  await expect(page.getByText('Cannot safely retain the payment retry. Check browser storage.')).toBeVisible();await expect(page.getByRole('button',{name:'Record payment'})).toBeDisabled();
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe('{broken');expect(sent).toBe(0);
  await page.getByRole('dialog').getByRole('button',{name:'Close dialog'}).click();
  await page.evaluate(key=>{localStorage.removeItem(key);const original=Storage.prototype.getItem;Storage.prototype.getItem=function(k){if(k===key)throw new Error('blocked');return original.call(this,k);};},key);
  await openLot(page,fixture);await expect(page.getByText('Cannot safely retain the payment retry. Check browser storage.')).toBeVisible();await expect(page.getByRole('button',{name:'Record payment'})).toBeDisabled();expect(sent).toBe(0);
});

test('correction storage write failure blocks the financial mutation',async ({page})=>{
  const fixture=await setup(page);const payment=await page.evaluate(async id=>(await(await fetch(`/api/lots/${id}/payments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:60000,method:'cash',reference:'CORR-WRITE',request_key:crypto.randomUUID()})})).json()),fixture.id);
  await openLot(page,fixture);await page.getByRole('row').filter({hasText:'CORR-WRITE'}).getByRole('button',{name:'Correct payment'}).click();
  const form=page.locator('form').filter({has:page.getByRole('heading',{name:/Correct payment/})});await form.getByLabel('Corrected amount (LKR)').fill('45000');await form.getByLabel('Correction reason').fill('Correct receipt amount');
  await page.evaluate(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k.startsWith('harborx.correction-intent.'))throw new Error('blocked');return original.call(this,k,v);};});
  let sent=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith(`/payments/${payment.payment.id}/corrections`))sent++;});
  await form.getByRole('button',{name:'Confirm correction'}).click();await expect(page.getByText('Cannot safely retain the correction retry.')).toBeVisible();expect(sent).toBe(0);
});

test('correction malformed and unreadable intent blocks submission without deletion',async ({page})=>{
  const fixture=await setup(page), user=await page.evaluate(async()=>(await(await fetch('/api/auth/me')).json()).user);
  const payment=await page.evaluate(async id=>(await(await fetch(`/api/lots/${id}/payments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:60000,method:'cash',reference:'CORR-READ',request_key:crypto.randomUUID()})})).json()),fixture.id);
  const key=`harborx.correction-intent.${user.id}.${fixture.id}.${payment.payment.id}`; await page.evaluate(key=>localStorage.setItem(key,'{broken'),key);
  await openLot(page,fixture);await page.getByRole('row').filter({hasText:'CORR-READ'}).getByRole('button',{name:'Correct payment'}).click();
  await expect(page.getByText('Cannot safely retain the correction retry.')).toBeVisible();await expect(page.getByRole('button',{name:'Retry correction'})).toBeDisabled();expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe('{broken');
  await page.getByRole('button',{name:'Cancel correction'}).click();await page.evaluate(key=>{localStorage.removeItem(key);const original=Storage.prototype.getItem;Storage.prototype.getItem=function(k){if(k===key)throw new Error('blocked');return original.call(this,k);};},key);
  await page.getByRole('row').filter({hasText:'CORR-READ'}).getByRole('button',{name:'Correct payment'}).click();await expect(page.getByText('Cannot safely retain the correction retry.')).toBeVisible();await expect(page.getByRole('button',{name:'Retry correction'})).toBeDisabled();
});

test('payment storage write failure prevents recording',async ({page})=>{
  const fixture=await setup(page);await openLot(page,fixture);const form=page.locator('form').filter({has:page.getByRole('heading',{name:'Record a received payment'})});
  await form.getByLabel('Amount (LKR)').fill('1000');await form.getByLabel('Receipt / bank reference').fill('WRITE-FAIL');
  await page.evaluate(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k.startsWith('harborx.payment-intent.'))throw new Error('blocked');return original.call(this,k,v);};});
  let sent=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith(`/api/lots/${fixture.id}/payments`))sent++;});
  await form.getByRole('button',{name:'Record payment'}).click();await expect(page.getByText('Cannot safely retain the payment retry. Check browser storage.')).toBeVisible();expect(sent).toBe(0);
});

test('confirmed payment remains confirmed when intent removal fails',async ({page})=>{
  const fixture=await setup(page);await openLot(page,fixture);const form=page.locator('form').filter({has:page.getByRole('heading',{name:'Record a received payment'})});
  await form.getByLabel('Amount (LKR)').fill('1000');await form.getByLabel('Receipt / bank reference').fill('REMOVE-FAIL');
  await page.evaluate(()=>{const original=Storage.prototype.removeItem;Storage.prototype.removeItem=function(k){if(k.startsWith('harborx.payment-intent.'))throw new Error('blocked');return original.call(this,k);};});
  let sent=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith(`/api/lots/${fixture.id}/payments`))sent++;});
  await form.getByRole('button',{name:'Record payment'}).click();
  await expect(page.getByRole('status').filter({hasText:'Payment recorded successfully.'}).first()).toBeVisible();
  await expect(page.getByText('Cannot safely retain the payment retry. Check browser storage.').first()).toBeVisible();
  expect(sent).toBe(1);expect((await audit(page,fixture.id))['Payment recorded']).toBe(1);
  const history=await page.evaluate(async id=>(await(await fetch(`/api/lots/${id}/payments`)).json()),fixture.id);expect(history.payments).toHaveLength(1);
});

test('confirmed correction remains confirmed when intent removal fails',async ({page})=>{
  const fixture=await setup(page);const payment=await page.evaluate(async id=>(await(await fetch(`/api/lots/${id}/payments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:60000,method:'cash',reference:'CORR-REMOVE',request_key:crypto.randomUUID()})})).json()),fixture.id);
  await openLot(page,fixture);await page.getByRole('row').filter({hasText:'CORR-REMOVE'}).getByRole('button',{name:'Correct payment'}).click();const form=page.locator('form').filter({has:page.getByRole('heading',{name:/Correct payment/})});
  await form.getByLabel('Corrected amount (LKR)').fill('45000');await form.getByLabel('Correction reason').fill('Correct receipt amount');
  await page.evaluate(()=>{const original=Storage.prototype.removeItem;Storage.prototype.removeItem=function(k){if(k.startsWith('harborx.correction-intent.'))throw new Error('blocked');return original.call(this,k);};});
  let sent=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith(`/payments/${payment.payment.id}/corrections`))sent++;});
  await form.getByRole('button',{name:'Confirm correction'}).click();await expect(page.getByRole('status').filter({hasText:'Payment correction recorded.'}).first()).toBeVisible();await expect(page.getByText('Cannot safely retain the correction retry.').first()).toBeVisible();
  expect(sent).toBe(1);expect((await audit(page,fixture.id))['Payment corrected']).toBe(1);
});

test('confirmed payment reports dashboard refresh failure separately',async ({page})=>{
  const fixture=await setup(page);await openLot(page,fixture);const form=page.locator('form').filter({has:page.getByRole('heading',{name:'Record a received payment'})});
  await form.getByLabel('Amount (LKR)').fill('1000');await form.getByLabel('Receipt / bank reference').fill('REFRESH-FAIL');
  let fail=false,sent=0;
  await page.route('**/api/payments',async route=>{if(fail)await route.fulfill({status:503,contentType:'application/json',body:'{"error":"test failure"}'});else await route.continue();});
  await page.route(`**/api/lots/${fixture.id}/payments`,async route=>{if(route.request().method()==='POST'){sent++;const response=await route.fetch();expect(response.status()).toBe(201);fail=true;await route.fulfill({response});}else await route.continue();});
  await form.getByRole('button',{name:'Record payment'}).click();
  await expect(page.getByRole('status').filter({hasText:'Payment recorded successfully.'}).first()).toBeVisible();await expect(page.getByText('The transaction was confirmed, but the latest financial data could not be refreshed.')).toBeVisible();
  expect(sent).toBe(1);expect((await audit(page,fixture.id))['Payment recorded']).toBe(1);
});

test('payment remains offline until explicit reconnect submission and blocks duplicate submits',async ({page,context})=>{
  const fixture=await setup(page);await openLot(page,fixture);const form=page.locator('form').filter({has:page.getByRole('heading',{name:'Record a received payment'})});
  await form.getByLabel('Amount (LKR)').fill('1000');await form.getByLabel('Receipt / bank reference').fill('OFFLINE-PAY');
  let sent=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith(`/api/lots/${fixture.id}/payments`))sent++;});
  await context.setOffline(true);await expect(page.getByText('A live connection is required to record payments.')).toBeVisible();await expect(form.getByRole('button',{name:'Record payment'})).toBeDisabled();expect(sent).toBe(0);
  await context.setOffline(false);await expect(form.getByRole('button',{name:'Record payment'})).toBeEnabled();expect(sent).toBe(0);
  await form.evaluate(node=>{node.requestSubmit();node.requestSubmit();});await expect(page.getByRole('status').filter({hasText:'Payment recorded successfully.'}).first()).toBeVisible();expect(sent).toBe(1);expect((await audit(page,fixture.id))['Payment recorded']).toBe(1);
});

test('correction remains offline until explicit reconnect submission and blocks duplicate submits',async ({page,context})=>{
  const fixture=await setup(page);const payment=await page.evaluate(async id=>(await(await fetch(`/api/lots/${id}/payments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:60000,method:'cash',reference:'CORR-OFFLINE',request_key:crypto.randomUUID()})})).json()),fixture.id);
  await openLot(page,fixture);await page.getByRole('row').filter({hasText:'CORR-OFFLINE'}).getByRole('button',{name:'Correct payment'}).click();const form=page.locator('form').filter({has:page.getByRole('heading',{name:/Correct payment/})});
  await form.getByLabel('Corrected amount (LKR)').fill('45000');await form.getByLabel('Correction reason').fill('Correct receipt amount');let sent=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith(`/payments/${payment.payment.id}/corrections`))sent++;});
  await context.setOffline(true);await expect(page.getByText('A live connection is required to correct a payment.')).toBeVisible();await expect(form.getByRole('button',{name:'Confirm correction'})).toBeDisabled();expect(sent).toBe(0);
  await context.setOffline(false);await expect(form.getByRole('button',{name:'Confirm correction'})).toBeEnabled();expect(sent).toBe(0);
  await form.evaluate(node=>{node.requestSubmit();node.requestSubmit();});await expect(page.getByRole('status').filter({hasText:'Payment correction recorded.'}).first()).toBeVisible();expect(sent).toBe(1);expect((await audit(page,fixture.id))['Payment corrected']).toBe(1);
});

test('payment intent remains account scoped through authentication rejection and UI sign-in',async ({page})=>{
  const fixture=await setup(page);await openLot(page,fixture);let form=page.locator('form').filter({has:page.getByRole('heading',{name:'Record a received payment'})});
  await form.getByLabel('Amount (LKR)').fill('1000');await form.getByLabel('Receipt / bank reference').fill('ACCOUNT-SCOPE');let first,replay;
  await page.route(`**/api/lots/${fixture.id}/payments`,async route=>{first=route.request().postDataJSON();const response=await route.fetch();expect(response.status()).toBe(201);await route.abort('failed');},{times:1});
  await form.getByRole('button',{name:'Record payment'}).click();await expect(form.getByRole('button',{name:'Retry payment'})).toBeVisible();
  const stored=await page.evaluate(()=>Object.entries(localStorage).find(([k])=>k.startsWith('harborx.payment-intent.')));expect(JSON.parse(stored[1])).toEqual(first);
  await page.evaluate(()=>fetch('/api/auth/logout',{method:'POST'}));
  await form.getByRole('button',{name:'Retry payment'}).click();await expect(page).toHaveURL(/\/login/);await expect(page.getByLabel('Email address')).toBeVisible();await expect.poll(async()=>{try{return JSON.parse(await page.evaluate(key=>localStorage.getItem(key),stored[0]));}catch{return null;}}).toEqual(first);
  async function signin(email){await page.getByLabel('Email address').fill(email);await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();const more=page.getByRole('button',{name:'More navigation options'});if(await more.isVisible())await more.click();await page.getByRole('complementary',{name:'Harbor navigation'}).getByRole('button',{name:'Payments',exact:true}).click();}
  await signin('browser-admin@harborx.demo');await openLot(page,fixture);form=page.locator('form').filter({has:page.getByRole('heading',{name:'Record a received payment'})});await expect(form.getByLabel('Amount (LKR)')).toHaveValue('');await expect(form.getByRole('button',{name:'Retry payment'})).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button',{name:'Close dialog'}).click();await page.getByRole('button',{name:'Sign out'}).click(); await page.getByRole("dialog", { name: "Sign out?", exact: true }).getByRole("button", { name: "Sign out", exact: true }).click();await signin('admin@harborx.demo');await openLot(page,fixture);
  form=page.locator('form').filter({has:page.getByRole('heading',{name:'Record a received payment'})});await expect(form.getByLabel('Receipt / bank reference')).toHaveValue('ACCOUNT-SCOPE');
  await page.route(`**/api/lots/${fixture.id}/payments`,async route=>{replay=route.request().postDataJSON();await route.continue();},{times:1});await form.getByRole('button',{name:'Retry payment'}).click();await expect.poll(()=>replay).toEqual(first);await expect.poll(()=>page.evaluate(key=>localStorage.getItem(key),stored[0])).toBeNull();expect((await audit(page,fixture.id))['Payment recorded']).toBe(1);
});

test('correction intent remains account scoped through authentication rejection and UI sign-in',async ({page})=>{
  const fixture=await setup(page);const payment=await page.evaluate(async id=>(await(await fetch(`/api/lots/${id}/payments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:60000,method:'cash',reference:'CORR-SCOPE',request_key:crypto.randomUUID()})})).json()),fixture.id);
  await openLot(page,fixture);await page.getByRole('row').filter({hasText:'CORR-SCOPE'}).getByRole('button',{name:'Correct payment'}).click();let form=page.locator('form').filter({has:page.getByRole('heading',{name:/Correct payment/})});
  await form.getByLabel('Corrected amount (LKR)').fill('45000');await form.getByLabel('Correction reason').fill('Account isolation reason');let first,replay;const path=`**/api/lots/${fixture.id}/payments/${payment.payment.id}/corrections`;
  await page.route(path,async route=>{first=route.request().postDataJSON();const response=await route.fetch();expect(response.status()).toBe(201);await route.abort('failed');},{times:1});await form.getByRole('button',{name:'Confirm correction'}).click();await expect(form.getByRole('button',{name:'Retry correction'})).toBeVisible();
  const stored=await page.evaluate(()=>Object.entries(localStorage).find(([k])=>k.startsWith('harborx.correction-intent.')));expect(JSON.parse(stored[1])).toEqual(first);
  await page.evaluate(()=>fetch('/api/auth/logout',{method:'POST'}));const rejected=page.waitForResponse(response=>response.url().includes(`/payments/${payment.payment.id}/corrections`)&&response.status()===401);await form.getByRole('button',{name:'Retry correction'}).click();await rejected;await expect(page).toHaveURL(/\/login/);await expect(page.getByLabel('Email address')).toBeVisible();await expect.poll(async()=>{try{return JSON.parse(await page.evaluate(key=>localStorage.getItem(key),stored[0]));}catch{return null;}}).toEqual(first);
  async function signin(email){await page.getByLabel('Email address').fill(email);await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();const more=page.getByRole('button',{name:'More navigation options'});if(await more.isVisible())await more.click();await page.getByRole('complementary',{name:'Harbor navigation'}).getByRole('button',{name:'Payments',exact:true}).click();}
  async function openCorrection(){await openLot(page,fixture);await page.getByRole('row').filter({hasText:'CORR-SCOPE'}).getByRole('button',{name:'Correct payment'}).click();return page.locator('form').filter({has:page.getByRole('heading',{name:/Correct payment/})});}
  await signin('browser-admin@harborx.demo');form=await openCorrection();await expect(form.getByLabel('Corrected amount (LKR)')).toHaveValue('');await expect(form.getByRole('button',{name:'Retry correction'})).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button',{name:'Close dialog'}).click();await page.getByRole('button',{name:'Sign out'}).click(); await page.getByRole("dialog", { name: "Sign out?", exact: true }).getByRole("button", { name: "Sign out", exact: true }).click();await signin('admin@harborx.demo');form=await openCorrection();await expect(form.getByLabel('Correction reason')).toHaveValue('Account isolation reason');
  await page.route(path,async route=>{replay=route.request().postDataJSON();await route.continue();},{times:1});await form.getByRole('button',{name:'Retry correction'}).click();await expect.poll(()=>replay).toEqual(first);await expect.poll(()=>page.evaluate(key=>localStorage.getItem(key),stored[0])).toBeNull();expect((await audit(page,fixture.id))['Payment corrected']).toBe(1);
});

test('confirmed correction reports dashboard refresh failure separately',async ({page})=>{
  const fixture=await setup(page);const payment=await page.evaluate(async id=>(await(await fetch(`/api/lots/${id}/payments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:60000,method:'cash',reference:'CORR-REFRESH',request_key:crypto.randomUUID()})})).json()),fixture.id);
  await openLot(page,fixture);await page.getByRole('row').filter({hasText:'CORR-REFRESH'}).getByRole('button',{name:'Correct payment'}).click();const form=page.locator('form').filter({has:page.getByRole('heading',{name:/Correct payment/})});await form.getByLabel('Corrected amount (LKR)').fill('45000');await form.getByLabel('Correction reason').fill('Correct receipt amount');
  let fail=false,sent=0;await page.route('**/api/payments',async route=>{if(fail)await route.fulfill({status:503,contentType:'application/json',body:'{"error":"test failure"}'});else await route.continue();});
  await page.route(`**/api/lots/${fixture.id}/payments/${payment.payment.id}/corrections`,async route=>{sent++;const response=await route.fetch();expect(response.status()).toBe(201);fail=true;await route.fulfill({response});});
  await form.getByRole('button',{name:'Confirm correction'}).click();await expect(page.getByRole('status').filter({hasText:'Payment correction recorded.'}).first()).toBeVisible();await expect(page.getByText('The transaction was confirmed, but the latest financial data could not be refreshed.')).toBeVisible();expect(sent).toBe(1);expect((await audit(page,fixture.id))['Payment corrected']).toBe(1);
});

test('lost-response payment reversal reuses intent without duplicate correction',async ({page})=>{
  const fixture=await setup(page);const payment=await page.evaluate(async id=>(await(await fetch(`/api/lots/${id}/payments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:60000,method:'cash',reference:'REVERSAL-SEED',request_key:crypto.randomUUID()})})).json()),fixture.id);
  await openLot(page,fixture);await page.getByRole('row').filter({hasText:'REVERSAL-SEED'}).getByRole('button',{name:'Correct payment'}).click();let form=page.locator('form').filter({has:page.getByRole('heading',{name:/Correct payment/})});
  await form.getByLabel('Corrected amount (LKR)').fill('0');await form.getByLabel('Correction reason').fill('Reverse incorrect receipt');page.on('dialog',dialog=>dialog.accept());let first,replay;const path=`**/api/lots/${fixture.id}/payments/${payment.payment.id}/corrections`;
  await page.route(path,async route=>{first=route.request().postDataJSON();const response=await route.fetch();expect(response.status()).toBe(201);await route.abort('failed');},{times:1});await form.getByRole('button',{name:'Confirm correction'}).click();await expect(form.getByRole('button',{name:'Retry correction'})).toBeVisible();
  await page.getByRole('dialog').getByRole('button',{name:'Close dialog'}).click();await openLot(page,fixture);await page.getByRole('row').filter({hasText:'REVERSAL-SEED'}).getByRole('button',{name:'Correct payment'}).click();form=page.locator('form').filter({has:page.getByRole('heading',{name:/Correct payment/})});await expect(form.getByLabel('Corrected amount (LKR)')).toHaveValue('0');
  await page.route(path,async route=>{replay=route.request().postDataJSON();await route.continue();},{times:1});await form.getByRole('button',{name:'Retry correction'}).click();await expect.poll(()=>replay).toEqual(first);
  const history=await page.evaluate(async id=>(await(await fetch(`/api/lots/${id}/payments`)).json()),fixture.id);expect(history.corrections).toHaveLength(1);expect(Number(history.payments[0].amount)).toBe(60000);expect(Number(history.paid_amount)).toBe(0);expect(Number(history.balance)).toBe(100000);expect((await audit(page,fixture.id))['Payment corrected']).toBe(1);
});
