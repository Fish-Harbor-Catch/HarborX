import { test, expect } from '@playwright/test';
import { DEMO_PASSWORD } from '../../../backend/src/seed.js';
test.use({ serviceWorkers: 'block' });

async function setup(page, context) {
  await page.goto('/login'); await page.getByLabel('Email address').fill('admin@harborx.demo'); await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD); await page.getByRole('button',{name:'Sign in',exact:true}).click(); await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  const fixture=await page.evaluate(async()=>(await(await fetch('/__test/payment-fixture',{method:'POST'})).json()));
  const other=await context.newPage(); await Promise.all([page.reload(),other.goto('/admin/dashboard')]);
  for(const tab of [page,other]) { await expect(tab.getByRole('button',{name:'Sign out'})).toBeVisible(); const more=tab.getByRole('button',{name:'More navigation options'});if(await more.isVisible())await more.click();await tab.getByRole('complementary',{name:'Harbor navigation'}).getByRole('button',{name:'Payments',exact:true}).click();await tab.getByRole('row').filter({hasText:fixture.code}).getByRole('button',{name:/Details/}).click();await tab.getByRole('dialog').getByRole('button',{name:'Payments',exact:true}).click(); }
  return {fixture,other};
}
const paymentForm = page => page.locator('form').filter({has:page.getByRole('heading',{name:'Record a received payment'})});
const correctionForm = page => page.locator('form').filter({has:page.getByRole('heading',{name:/Correct payment/})});
async function history(page,id) { return page.evaluate(async id=>(await(await fetch(`/api/lots/${id}/payments`)).json()),id); }
async function audit(page,id) { return page.evaluate(async id=>(await(await fetch(`/__test/financial-audit/${id}`)).json()),id); }

test('two tabs preserve and replay an unresolved payment without replacing its payload',async({page,context})=>{
  const {fixture,other}=await setup(page,context), firstForm=paymentForm(page), secondForm=paymentForm(other);
  await firstForm.getByLabel('Amount (LKR)').fill('60000');await firstForm.getByLabel('Receipt / bank reference').fill('TAB-PAY');
  await secondForm.getByLabel('Amount (LKR)').fill('70000');await secondForm.getByLabel('Receipt / bank reference').fill('CONFLICT-PAY');
  let original,replay;const path=`**/api/lots/${fixture.id}/payments`;
  await page.route(path,async route=>{original=route.request().postDataJSON();const response=await route.fetch();expect(response.status()).toBe(201);await route.abort('failed');},{times:1});
  await firstForm.getByRole('button',{name:'Record payment'}).click();await expect(firstForm.getByRole('button',{name:'Retry payment'})).toBeVisible();
  await secondForm.getByRole('button',{name:'Record payment'}).click();await expect(other.getByText('This payment request key was used for different data.')).toBeVisible();
  expect((await history(page,fixture.id)).payments).toHaveLength(1);
  await other.getByRole('dialog').getByRole('button',{name:'Close dialog'}).click(); await other.getByRole('row').filter({hasText:fixture.code}).getByRole('button',{name:/Details/}).click();await other.getByRole('dialog').getByRole('button',{name:'Payments',exact:true}).click();
  const retry=paymentForm(other);await expect(retry.getByLabel('Receipt / bank reference')).toHaveValue('TAB-PAY');await other.route(path,async route=>{replay=route.request().postDataJSON();await route.continue();},{times:1});await retry.getByRole('button',{name:'Retry payment'}).click();await expect.poll(()=>replay).toEqual(original);
  const result=await history(page,fixture.id);expect(result.payments).toHaveLength(1);expect(Number(result.paid_amount)).toBe(60000);expect(Number(result.balance)).toBe(40000);expect((await audit(page,fixture.id))['Payment recorded']).toBe(1);
});

test('two tabs reject conflicting correction data and replay the original correction once',async({page,context})=>{
  const {fixture,other}=await setup(page,context);
  const seed=await page.evaluate(async id=>(await(await fetch(`/api/lots/${id}/payments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:60000,method:'cash',reference:'TAB-CORR',request_key:crypto.randomUUID()})})).json()),fixture.id);
  for(const tab of [page,other]) {await tab.getByRole('dialog').getByRole('button',{name:'Close dialog'}).click();await tab.getByRole('row').filter({hasText:fixture.code}).getByRole('button',{name:/Details/}).click();await tab.getByRole('dialog').getByRole('button',{name:'Payments',exact:true}).click();await tab.getByRole('row').filter({hasText:'TAB-CORR'}).getByRole('button',{name:'Correct payment'}).click();}
  const a=correctionForm(page),b=correctionForm(other);await a.getByLabel('Corrected amount (LKR)').fill('45000');await a.getByLabel('Correction reason').fill('Original correction reason');await b.getByLabel('Corrected amount (LKR)').fill('30000');await b.getByLabel('Correction reason').fill('Conflicting correction reason');
  const path=`**/api/lots/${fixture.id}/payments/${seed.payment.id}/corrections`;let original,replay;
  await page.route(path,async route=>{original=route.request().postDataJSON();const response=await route.fetch();expect(response.status()).toBe(201);await route.abort('failed');},{times:1});await a.getByRole('button',{name:'Confirm correction'}).click();await expect(a.getByRole('button',{name:'Retry correction'})).toBeVisible();
  await b.getByRole('button',{name:'Confirm correction'}).click();await expect(other.getByText('Retry the unresolved correction with its original amount and reason.')).toBeVisible();
  await b.getByRole('button',{name:'Cancel correction'}).click();await other.getByRole('row').filter({hasText:'TAB-CORR'}).getByRole('button',{name:'Correct payment'}).click();const retry=correctionForm(other);await expect(retry.getByLabel('Corrected amount (LKR)')).toHaveValue('45000');await other.route(path,async route=>{replay=route.request().postDataJSON();await route.continue();},{times:1});await retry.getByRole('button',{name:'Retry correction'}).click();await expect.poll(()=>replay).toEqual(original);
  const result=await history(page,fixture.id);expect(result.corrections).toHaveLength(1);expect(Number(result.payments[0].amount)).toBe(60000);expect(Number(result.paid_amount)).toBe(45000);expect((await audit(page,fixture.id))['Payment corrected']).toBe(1);
});

test('two tabs preserve an unresolved deadline extension and replay its original key',async({page,context})=>{
  const {fixture,other}=await setup(page,context);const before=await history(page,fixture.id);let original,replay;
  for(const tab of [page,other]) {tab.on('dialog',dialog=>dialog.accept());await tab.getByRole('button',{name:'Extend payment deadline'}).click();const form=tab.locator('form').filter({has:tab.getByLabel('New date')});await form.getByLabel('New date').fill(`${new Date(before.payment_due_at).getUTCFullYear()+1}-12-01`);await form.getByLabel('New time').fill('12:00');await form.getByLabel('Extension reason').fill(tab===page?'First tab extension':'Different tab extension');}
  const path=`**/api/lots/${fixture.id}/payment-deadline`;
  await page.route(path,async route=>{original=route.request().postDataJSON();const response=await route.fetch();expect(response.status()).toBe(201);await route.abort('failed');},{times:1});await page.getByRole('button',{name:'Confirm extension'}).click();await expect(page.getByRole('button',{name:'Retry extension'})).toBeVisible();
  await other.getByRole('button',{name:'Confirm extension'}).click();await expect(other.getByRole('button',{name:'Retry extension'})).toBeVisible();await expect(other.getByText('First tab extension')).toBeVisible();
  await other.route(path,async route=>{replay=route.request().postDataJSON();await route.continue();},{times:1});await other.getByRole('button',{name:'Retry extension'}).click();await expect.poll(()=>replay).toEqual(original);
  const result=await history(page,fixture.id);expect(result.extensions).toHaveLength(1);expect(Date.parse(result.original_payment_due_at)).toBe(Date.parse(before.original_payment_due_at));expect(Date.parse(result.payment_due_at)).toBe(Date.parse(original.payment_deadline));const count=await page.evaluate(async id=>(await(await fetch(`/__test/extension-audit/${id}`)).json()).count,fixture.id);expect(count).toBe(1);
});

test('simultaneous two-tab payment submissions cannot overpay the invoice',async({page,context})=>{
  const {fixture,other}=await setup(page,context), a=paymentForm(page),b=paymentForm(other);
  await a.getByLabel('Amount (LKR)').fill('70000');await a.getByLabel('Receipt / bank reference').fill('CONCURRENT-A');await b.getByLabel('Amount (LKR)').fill('70000');await b.getByLabel('Receipt / bank reference').fill('CONCURRENT-B');
  const responses=[];for(const tab of [page,other])tab.on('response',r=>{if(r.request().method()==='POST'&&r.url().endsWith(`/api/lots/${fixture.id}/payments`))responses.push(r.status());});
  await Promise.all([a.evaluate(form=>form.requestSubmit()),b.evaluate(form=>form.requestSubmit())]);await expect.poll(async()=>Number((await history(page,fixture.id)).paid_amount)).toBe(70000);
  const result=await history(page,fixture.id);expect(result.payments).toHaveLength(1);expect(Number(result.balance)).toBe(30000);expect((await audit(page,fixture.id))['Payment recorded']).toBe(1);await expect.poll(()=>responses.filter(status=>status===201).length).toBe(1);
});
