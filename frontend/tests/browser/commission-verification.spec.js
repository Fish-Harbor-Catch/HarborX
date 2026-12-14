import {test,expect} from '@playwright/test';
import {DEMO_PASSWORD} from '../../../backend/src/seed.js';
test.use({serviceWorkers:'block'});
test('admin commission boundary updates persist and preserve historical invoice snapshots',async({page})=>{
  await page.goto('/login');await page.getByLabel('Email address').fill('admin@harborx.demo');await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  const before=await page.evaluate(async()=>(await(await fetch('/api/payments')).json()).invoices.map(i=>({id:i.id,commission:i.commission,commission_rate:i.commission_rate})));
  const more=page.getByRole('button',{name:'More navigation options'});if(await more.isVisible())await more.click();await page.getByRole('complementary',{name:'Harbor navigation'}).getByRole('button',{name:'Settings',exact:true}).click();
  const form=page.locator('form').filter({has:page.getByRole('heading',{name:'Harbor commission'})}), field=form.getByLabel('Commission rate (%)');
  await expect(form.getByRole('button',{name:'Save commission'})).toBeEnabled();
  for(const rate of ['0','100']) {await field.fill(rate);await form.getByRole('button',{name:'Save commission'}).click();await expect(form).toContainText(`Current rate: ${rate}%`);await expect(form.getByRole('status')).toBeVisible();}
  await page.reload();await expect(form).toContainText('Current rate: 100%');
  const after=await page.evaluate(async()=>(await(await fetch('/api/payments')).json()).invoices.map(i=>({id:i.id,commission:i.commission,commission_rate:i.commission_rate})));expect(after).toEqual(before);
});

test('commission form rejects invalid values, prevents duplicate saves and preserves confirmed rate after failure', async ({page}) => {
  await page.goto('/login'); await page.getByLabel('Email address').fill('admin@harborx.demo'); await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD); await page.getByRole('button',{name:'Sign in',exact:true}).click(); await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  const more=page.getByRole('button',{name:'More navigation options'}); if(await more.isVisible()) await more.click(); await page.getByRole('complementary',{name:'Harbor navigation'}).getByRole('button',{name:'Settings',exact:true}).click();
  const form=page.locator('form').filter({has:page.getByRole('heading',{name:'Harbor commission'})}), field=form.getByLabel('Commission rate (%)'), save=form.getByRole('button',{name:'Save commission'}); await expect(save).toBeEnabled();
  let calls=0, release, entered; const gate=new Promise(r=>release=r), started=new Promise(r=>entered=r);
  await page.route('**/api/settings/commission',async route=>{if(route.request().method() !== 'PATCH') return route.continue(); calls++; if(calls===1){entered(); await gate; await route.continue();} else await route.fulfill({status:500,contentType:'application/json',body:'{"error":"test failure"}'});});
  for(const invalid of ['-1','101','7.256','']) {await field.fill(invalid); await save.click(); expect(calls).toBe(0);}
  await field.fill('7.25'); await save.click(); await started; await expect(form.getByRole('button',{name:'Saving…'})).toBeDisabled(); expect(calls).toBe(1); release(); await expect(form).toContainText('Current rate: 7.25%'); await expect(form.getByRole('status')).toHaveText('Commission rate updated.');
  await field.fill('8'); await save.click(); await expect(form.getByRole('status')).toHaveText('Could not update the commission rate. Please try again.'); await expect(form).toContainText('Current rate: 7.25%'); await expect(save).toBeEnabled(); expect(calls).toBe(2);
  const stored=await page.evaluate(async()=>(await(await fetch('/api/health')).json()).commission_rate); expect(Number(stored)).toBe(7.25);
});

test('buyer and seller cannot access commission modification in actual settings', async ({page}) => {
  for(const email of ['buyer@harborx.demo','seller@harborx.demo']) {
    await page.goto('/login'); await page.getByLabel('Email address').fill(email); await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD); await page.getByRole('button',{name:'Sign in',exact:true}).click(); await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
    const more=page.getByRole('button',{name:'More navigation options'}); if(await more.isVisible()) await more.click(); await page.getByRole('complementary',{name:'Harbor navigation'}).getByRole('button',{name:'Settings',exact:true}).click();
    await expect(page.getByRole('button',{name:'Save commission'})).toHaveCount(0); expect(await page.evaluate(async()=> (await fetch('/api/settings/commission',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({rate:5})})).status)).toBe(403);
    await page.getByRole('button',{name:'Sign out'}).click(); await page.getByRole("dialog", { name: "Sign out?", exact: true }).getByRole("button", { name: "Sign out", exact: true }).click();
  }
});

test('updated commission is applied by authorized auction closure while prior invoices stay unchanged', async ({page, browser}) => {
  await page.goto('/login'); await page.getByLabel('Email address').fill('admin@harborx.demo'); await page.getByLabel('Password',{exact:true}).fill(DEMO_PASSWORD); await page.getByRole('button',{name:'Sign in',exact:true}).click(); await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  const prior=await page.evaluate(async()=>(await(await fetch('/api/payments')).json()).invoices.map(i=>({id:i.id,commission:i.commission,rate:i.commission_rate,net:i.seller_net})));
  const more=page.getByRole('button',{name:'More navigation options'});if(await more.isVisible())await more.click();await page.getByRole('complementary',{name:'Harbor navigation'}).getByRole('button',{name:'Settings',exact:true}).click();
  const settings=page.locator('form').filter({has:page.getByRole('heading',{name:'Harbor commission'})});await settings.getByLabel('Commission rate (%)').fill('7.25');await settings.getByRole('button',{name:'Save commission'}).click();await expect(settings).toContainText('Current rate: 7.25%');
  const seller=await browser.newContext(), buyer=await browser.newContext();
  try {
    for(const [context,email] of [[seller,'seller@harborx.demo'],[buyer,'buyer@harborx.demo']]) expect((await context.request.post('http://127.0.0.1:4173/api/auth/login',{data:{email,password:DEMO_PASSWORD}})).status()).toBe(200);
    const created=await seller.request.post('http://127.0.0.1:4173/api/lots',{data:{species:'Yellowfin Tuna',grade:'A',weight:100,base_price:1000,min_increment:50,harbor:'Dikkowita',boat_name:'Browser Test Boat',arrival_at:new Date(Date.now()+3600000).toISOString(),notes:'Commission workflow',image_key:'tuna'}});expect(created.status()).toBe(201);const lot=(await created.json()).lot;
    const adminPost=async (suffix,data={})=>page.evaluate(async ({id,suffix,data})=>{const r=await fetch(`/api/lots/${id}/${suffix}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});return r.status;},{id:lot.id,suffix,data});
    expect(await adminPost('publish')).toBe(200);expect(await adminPost('start-round',{minutes:10})).toBe(200);
    expect((await buyer.request.post(`http://127.0.0.1:4173/api/lots/${lot.id}/bids`,{data:{amount:1000,request_key:crypto.randomUUID()}})).status()).toBe(201);
    expect(await adminPost('arrival',{actual_weight:100})).toBe(200);expect(await adminPost('end-round')).toBe(200);
    await page.goto('/admin/auctions');await page.getByRole('button',{name:new RegExp(`View .* ${lot.code}`)}).click();await page.getByRole('button',{name:'Finalize auction'}).click();const confirmation=page.locator('form').filter({has:page.getByRole('heading',{name:'Finalize this auction?'})});await confirmation.getByRole('button',{name:'Confirm',exact:true}).click();
    await expect.poll(async()=>page.evaluate(async id=>(await(await fetch(`/api/lots/${id}`)).json()).lot.status,lot.id)).toBe('closed');
    const invoices=await page.evaluate(async()=>(await(await fetch('/api/payments')).json()).invoices), current=invoices.find(i=>i.id===lot.id);expect(current).toBeTruthy();expect(Number(current.final_price)).toBe(100000);expect(Number(current.commission_rate)).toBe(7.25);expect(Number(current.commission)).toBe(7250);expect(Number(current.seller_net)).toBe(92750);expect(invoices.filter(i=>i.id!==lot.id).map(i=>({id:i.id,commission:i.commission,rate:i.commission_rate,net:i.seller_net}))).toEqual(prior);
  } finally {await seller.close();await buyer.close();}
});
