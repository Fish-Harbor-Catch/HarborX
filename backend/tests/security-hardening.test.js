import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedDemo, DEMO_PASSWORD } from '../src/seed.js';
import { cleanupExpiredSessions, startSessionCleanup } from '../src/session-cleanup.js';
let db,app,admin,user;
before(async()=>{db=await createDatabase({url:null,memory:true});await seedDemo(db);app=createApp(db,{testing:true,secret:'security-hardening-isolated-test-secret'});admin=request.agent(app);assert.equal((await admin.post('/api/auth/login').send({email:'admin@harborx.demo',password:DEMO_PASSWORD})).status,200);user=(await admin.get('/api/auth/me')).body.user;});
after(async()=>{await db?.close();});
test('bounded session cleanup removes only expired rows and preserves active sessions',async()=>{
  const expired=[randomUUID(),randomUUID()],active=randomUUID();for(const id of expired)await db.query("INSERT INTO auth_sessions(id,user_id,expires_at) VALUES($1,$2,NOW()-INTERVAL '1 hour')",[id,user.id]);await db.query("INSERT INTO auth_sessions(id,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 hour')",[active,user.id]);
  await cleanupExpiredSessions(db,1);const first=(await db.query('SELECT id FROM auth_sessions WHERE id=ANY($1::uuid[])',[expired])).rows;assert.equal(first.length,1);await cleanupExpiredSessions(db,1);assert.equal((await db.query('SELECT id FROM auth_sessions WHERE id=$1',[active])).rows.length,1);assert.equal((await admin.get('/api/auth/me')).status,200);await db.query('DELETE FROM auth_sessions WHERE id=$1',[active]);
});
test('session cleanup scheduler avoids overlapping work and waits during shutdown',async()=>{
  let release,started=0,finished=0;const gate=new Promise(r=>{release=r});let entered;const ready=new Promise(r=>{entered=r});const fake={withOrm:async()=>{started++;entered();await gate;finished++;return {rowCount:0};}};const stop=startSessionCleanup(fake,{intervalMs:5,logger:{error(){throw new Error('unexpected');}}});await ready;await new Promise(r=>setTimeout(r,25));assert.equal(started,1);const stopping=stop();release();await stopping;assert.equal(finished,1);assert.equal(started,1);
});
test('cross-site mutations without Origin and untrusted Referer are rejected without logout',async()=>{
  assert.equal((await admin.post('/api/auth/logout').set('Sec-Fetch-Site','cross-site')).status,403);
  assert.equal((await admin.post('/api/auth/logout').set('Referer','https://attacker.invalid/form')).status,403);
  assert.equal((await admin.post('/api/auth/logout').set('Origin','https://harbor.example').set('Host','harbor.example')).status,403);
  assert.equal((await admin.get('/api/auth/me')).status,200);
});
test('same-origin and configured frontend mutations remain available',async()=>{
  assert.equal((await admin.post('/api/auth/logout').set('Origin','http://localhost:5173')).status,200);
});
test('expired database sessions and tampered tokens cannot authenticate',async()=>{
  const sid=randomUUID();await db.query("INSERT INTO auth_sessions(id,user_id,expires_at) VALUES($1,$2,NOW()-INTERVAL '1 hour')",[sid,user.id]);
  const token=jwt.sign({sub:user.id,sid},'security-hardening-isolated-test-secret',{algorithm:'HS256',expiresIn:'1h'});
  assert.equal((await request(app).get('/api/auth/me').set('Cookie',`harborx_session=${token}`)).status,401);
  assert.equal((await request(app).get('/api/auth/me').set('Cookie',`harborx_session=${token}tampered`)).status,401);
});
test('unrelated buyers cannot read another invoice balance or financial audit details',async()=>{
  const records=(await db.query("SELECT id,role,email FROM users WHERE email IN ('seller@harborx.demo','buyer@harborx.demo','buyer2@harborx.demo')")).rows;
  const owner=records.find(u=>u.role==='seller'),winner=records.find(u=>u.email==='buyer@harborx.demo'),otherUser=records.find(u=>u.email==='buyer2@harborx.demo'),other=request.agent(app),buyer=request.agent(app),seller=request.agent(app),lot=randomUUID();
  assert.equal((await other.post('/api/auth/login').send({email:'buyer2@harborx.demo',password:DEMO_PASSWORD})).status,200);assert.equal((await buyer.post('/api/auth/login').send({email:'buyer@harborx.demo',password:DEMO_PASSWORD})).status,200);
  await db.query("INSERT INTO lots(id,code,seller_id,species,grade,weight,actual_weight,base_price,harbor,arrival_at,status,winner_id,highest_buyer_id,final_price,commission,closed_at,payment_due_at) VALUES($1,$2,$3,'Sardine','A',1,1,100,'Galle',NOW(),'closed',$4,$4,100,5,NOW(),NOW()+INTERVAL '1 hour')",[lot,`PRIVATE-${lot}`,owner.id,winner.id]);
  await db.query("INSERT INTO audit_events(id,lot_id,actor_id,action,detail) VALUES($1,$2,$3,'Payment recorded','Private receipt reference')",[randomUUID(),lot,user.id]);
  await db.query("INSERT INTO audit_events(id,lot_id,actor_id,action,detail) VALUES($1,$2,$3,'Payment corrected','Private former-actor detail')",[randomUUID(),lot,otherUser.id]);
  await db.query("INSERT INTO audit_events(id,lot_id,actor_id,action,detail) VALUES($1,$2,$3,'Bid placed','Visible own activity')",[randomUUID(),lot,otherUser.id]);
  await db.query("INSERT INTO bids(id,lot_id,buyer_id,amount,round,request_key) VALUES($1,$2,$3,50,1,$4)",[randomUUID(),lot,otherUser.id,randomUUID()]);
  const details=await other.get(`/api/lots/${lot}`);assert.equal(details.status,200);for(const key of ['paid_amount','balance','outstanding_balance','payment_status','payment_due_at','commission','seller_net','highest_buyer_id'])assert.equal(Object.hasOwn(details.body.lot,key),false,key);assert.equal(details.body.events.some(e=>e.action==='Payment recorded'),false);
  const listed=(await other.get('/api/lots')).body.lots.find(item=>item.id===lot);assert.ok(listed);assert.equal(Object.hasOwn(listed,'paid_amount'),false);assert.equal((await other.get(`/api/lots/${lot}/payments`)).status,403);
  const ownBid=(await other.get('/api/my-bids')).body.bids.find(item=>item.lot_id===lot);assert.ok(ownBid);assert.equal(ownBid.highest_buyer_id,null);
  const activity=await other.get('/api/activity');assert.equal(activity.status,200);assert.equal(activity.body.events.some(e=>e.detail==='Private former-actor detail'),false);assert.ok(activity.body.events.some(e=>e.detail==='Visible own activity'));
  const allowed=await buyer.get(`/api/lots/${lot}`);assert.equal(allowed.status,200);assert.equal(Object.hasOwn(allowed.body.lot,'paid_amount'),true);assert.ok(allowed.body.events.some(e=>e.action==='Payment recorded'));
  assert.ok((await buyer.get('/api/activity')).body.events.some(e=>e.detail==='Private former-actor detail'));
  assert.equal((await seller.post('/api/auth/login').send({email:'seller@harborx.demo',password:DEMO_PASSWORD})).status,200);assert.ok((await seller.get('/api/activity')).body.events.some(e=>e.detail==='Private former-actor detail'));
});
test('injection-like report search is treated as data and invalid sort is rejected',async()=>{
  const signed=request.agent(app);assert.equal((await signed.post('/api/auth/login').send({email:'admin@harborx.demo',password:DEMO_PASSWORD})).status,200);
  const result=await signed.get('/api/reports/analytics').query({period:'daily',date:'2026-12-01',search:"' OR 1=1 --"});assert.equal(result.status,200);assert.equal(result.body.summary.auction_count,0);
  assert.equal((await signed.get('/api/reports/analytics').query({period:'daily',date:'2026-12-01',sort:'closed_at;DROP TABLE lots'})).status,400);
  assert.equal((await db.query("SELECT to_regclass('public.lots') AS name")).rows[0].name,'lots');
});
test('authentication attempts are rate limited without disclosing account details',async()=>{
  const guarded=createApp(db,{testing:false,secret:'rate-limit-isolated-test-secret'});let response;
  for(let i=0;i<41;i++)response=await request(guarded).post('/api/auth/login').send({email:'not-present@example.invalid',password:'incorrect'});
  assert.equal(response.status,429);assert.match(response.body.error,/Too many attempts/);
});
test('HSTS is restricted to production with secure cookies',async()=>{
  const previous=process.env.NODE_ENV,previousCookie=process.env.COOKIE_SECURE;
  try{process.env.NODE_ENV='development';delete process.env.COOKIE_SECURE;const local=createApp(db,{testing:true,secret:'local-headers-isolated-secret'});assert.equal((await request(local).get('/api/health')).headers['strict-transport-security'],undefined);
    process.env.NODE_ENV='production';process.env.COOKIE_SECURE='true';const secure=createApp(db,{testing:true,secret:'secure-headers-isolated-secret'});assert.match((await request(secure).get('/api/health')).headers['strict-transport-security'],/max-age=/);
  }finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;if(previousCookie===undefined)delete process.env.COOKIE_SECURE;else process.env.COOKIE_SECURE=previousCookie;}
});
test('trusted proxy HTTPS preserves origin validation and secure session cookies',async()=>{
  const names=['NODE_ENV','COOKIE_SECURE','TRUST_PROXY_CIDRS','CLIENT_ORIGIN'], saved=Object.fromEntries(names.map(name=>[name,process.env[name]]));
  try{
    process.env.NODE_ENV='production';process.env.COOKIE_SECURE='true';process.env.TRUST_PROXY_CIDRS='127.0.0.1/32,::1/128';process.env.CLIENT_ORIGIN='https://configured.example';
    const proxied=createApp(db,{testing:true,secret:'proxy-test-isolated-secret'});
    const login=await request(proxied).post('/api/auth/login').set('Host','harbor.example').set('X-Forwarded-Proto','https').set('Origin','https://harbor.example').send({email:'admin@harborx.demo',password:DEMO_PASSWORD});
    assert.equal(login.status,200);assert.match(login.headers['set-cookie'][0],/;\s*Secure/i);assert.match(login.headers['set-cookie'][0],/;\s*HttpOnly/i);assert.match(login.headers['strict-transport-security'],/max-age=/);
    const invalid=await request(proxied).post('/api/auth/logout').set('Host','harbor.example').set('X-Forwarded-Proto','https').set('Origin','http://harbor.example');assert.equal(invalid.status,403);
    const external=createApp(db,{testing:true,secret:'proxy-test-isolated-secret'});
    assert.equal((await request(external).post('/api/auth/logout').set('Host','harbor.example').set('X-Forwarded-Proto','https').set('Origin','https://attacker.invalid')).status,403);
  }finally{for(const name of names){if(saved[name]===undefined)delete process.env[name];else process.env[name]=saved[name];}}
});
test('oversized authentication identifiers are rejected safely',async()=>{
  const result=await request(app).post('/api/auth/login').send({email:`${'a'.repeat(240)}@example.invalid`,password:'wrong'});assert.equal(result.status,400);assert.doesNotMatch(JSON.stringify(result.body),/stack|password_hash|secret/i);
});
test('a valid session identifier cannot be rebound to another user',async()=>{
  const sid=randomUUID(),buyer=(await db.query("SELECT id FROM users WHERE email='buyer@harborx.demo'")).rows[0];await db.query("INSERT INTO auth_sessions(id,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 hour')",[sid,user.id]);
  try{const token=jwt.sign({sub:buyer.id,sid},'security-hardening-isolated-test-secret',{algorithm:'HS256',expiresIn:'1h'});assert.equal((await request(app).get('/api/auth/me').set('Cookie',`harborx_session=${token}`)).status,401);}finally{await db.query('DELETE FROM auth_sessions WHERE id=$1',[sid]);}
});
test('unknown and known accounts receive the same invalid-login response',async()=>{
  const missing=await request(app).post('/api/auth/login').send({email:'unknown@example.invalid',password:'incorrect'});const known=await request(app).post('/api/auth/login').send({email:'admin@harborx.demo',password:'incorrect'});assert.equal(missing.status,401);assert.equal(known.status,401);assert.deepEqual(missing.body,known.body);
});
