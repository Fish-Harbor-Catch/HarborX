import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { createDatabase } from '../../src/db.js';
import { createApp } from '../../src/app.js';
import { seedDemo, DEMO_PASSWORD } from '../../src/seed.js';
import { financialReport } from '../../src/reports.js';
import { cleanupExpiredSessions } from '../../src/session-cleanup.js';

const raw = process.env.TEST_DATABASE_URL;
if (!raw) throw new Error('TEST_DATABASE_URL is required; no embedded fallback is allowed.');
const controlUrl = new URL(raw);
if (!['postgres:', 'postgresql:'].includes(controlUrl.protocol) || decodeURIComponent(controlUrl.pathname) !== '/harborx_test' || controlUrl.search) throw new Error('Expected isolated harborx_test control database.');
let control, db, app, admin, seller, buyer, dbName;
async function login(email) {
  const agent = request.agent(app);
  const result = await agent.post('/api/auth/login').send({ email, password: DEMO_PASSWORD });
  assert.equal(result.status, 200); return agent;
}
async function invoice() {
  const created = await seller.post('/api/lots').send({ species: 'Yellowfin Tuna', grade: 'A', weight: 100, base_price: 1000, min_increment: 50, harbor: 'Galle', boat_name: 'Test boat', arrival_at: new Date(Date.now()+3600000).toISOString(), notes: '', image_key: 'tuna' });
  assert.equal(created.status, 201, JSON.stringify(created.body)); const id = created.body.lot.id;
  for (const [agent, action, body] of [[admin,'publish',{}],[admin,'start-round',{minutes:10}],[buyer,'bids',{amount:1000,request_key:randomUUID()}],[admin,'arrival',{actual_weight:100}],[admin,'end-round',{}],[admin,'close',{}]]) {
    const result = await agent.post(`/api/lots/${id}/${action}`).send(body); assert.ok([200,201].includes(result.status), `${action}: ${result.status}`);
  }
  return id;
}
before(async () => {
  control = new pg.Client({ connectionString: raw }); await control.connect();
  const { rows: [identity] } = await control.query('SELECT current_database() AS db, current_user AS username, current_setting(\'server_version\') AS version');
  assert.equal(identity.db, 'harborx_test'); assert.match(identity.version, /^(?:16|17)(?:\.|$)/);
  dbName = `harborx_test_${randomUUID().replaceAll('-', '')}`;
  await control.query(`CREATE DATABASE "${dbName}" TEMPLATE template0`);
  const target = new URL(controlUrl); target.pathname = `/${dbName}`;
  db = await createDatabase({ url: target.href }); assert.equal(db.kind, 'postgresql');
  assert.equal(Number((await db.query('SELECT count(*) AS n FROM schema_migrations')).rows[0].n), 11);
  await seedDemo(db); app = createApp(db, { testing: true, monitoringPreview: 'true', secret: 'postgres-integration-test-only-secret' });
  admin = await login('admin@harborx.demo'); seller = await login('seller@harborx.demo'); buyer = await login('buyer@harborx.demo');
});
after(async () => {
  await db?.close();
  if (dbName && control) await control.query(`DROP DATABASE "${dbName}"`);
  await control?.end();
});

test('PostgreSQL concurrent payment requests prevent overpayment and replay idempotently', async () => {
  const id = await invoice(), path = `/api/lots/${id}/payments`, key = randomUUID();
  const body = { amount: 60000, method: 'cash', reference: 'PG-ONE', request_key: key };
  const [a,b] = await Promise.all([admin.post(path).send(body), admin.post(path).send(body)]);
  assert.deepEqual([a.status,b.status].sort(), [200,201]); assert.equal(a.body.payment.id,b.body.payment.id);
  assert.equal((await admin.post(path).send({ ...body, amount: 50000 })).status,409);
  const results = await Promise.all([admin.post(path).send({ amount: 40000, method:'cash',reference:'PG-TWO',request_key:randomUUID() }), admin.post(path).send({ amount: 40000, method:'cash',reference:'PG-THREE',request_key:randomUUID() })]);
  assert.deepEqual(results.map(r=>r.status).sort(), [201,409]);
  const history = (await admin.get(path)).body; assert.equal(history.payments.length,2); assert.equal(Number(history.paid_amount),100000); assert.equal(Number(history.balance),0);
});

test('PostgreSQL corrections and extensions are idempotent with atomic audit rollback', async () => {
  const id = await invoice(), path = `/api/lots/${id}/payments`;
  const payment = await admin.post(path).send({ amount:60000, method:'cash',reference:'PG-CORRECT',request_key:randomUUID() }); assert.equal(payment.status,201);
  const body = { corrected_amount:45000, reason:'Correct recorded amount', request_key:randomUUID() };
  const correctionPath = `${path}/${payment.body.payment.id}/corrections`;
  const pair = await Promise.all([admin.post(correctionPath).send(body),admin.post(correctionPath).send(body)]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,201]);
  assert.equal((await admin.post(correctionPath).send({...body,corrected_amount:40000})).status,409);
  const deadlinePath = `/api/lots/${id}/payment-deadline`;
  const extension = { payment_deadline:new Date(Date.now()+4*3600000).toISOString(),reason:'PostgreSQL extension',request_key:randomUUID() };
  const ext = await Promise.all([admin.patch(deadlinePath).send(extension),admin.patch(deadlinePath).send(extension)]);
  assert.deepEqual(ext.map(r=>r.status).sort(),[200,201]);
  assert.equal((await admin.patch(deadlinePath).send({...extension,reason:'Conflicting payload'})).status,409);
  const before = (await admin.get(path)).body;
  await db.query(`ALTER TABLE audit_events ADD CONSTRAINT pg_test_extension_failure CHECK (action <> 'Payment deadline extended' OR lot_id <> '${id}'::uuid) NOT VALID`);
  try {
    const rejected = await admin.patch(deadlinePath).send({ payment_deadline:new Date(Date.now()+6*3600000).toISOString(),reason:'Rollback verification',request_key:randomUUID() });
    assert.equal(rejected.status,500); const after = (await admin.get(path)).body;
    assert.equal(new Date(after.payment_due_at).getTime(),new Date(before.payment_due_at).getTime()); assert.equal(after.extensions.length,1); assert.equal(after.corrections.length,1); assert.equal(Number(after.paid_amount),45000);
    assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment deadline extended'",[id])).rows[0].n),1);
  } finally { await db.query('ALTER TABLE audit_events DROP CONSTRAINT pg_test_extension_failure'); }
});

test('PostgreSQL payment history uses a repeatable-read snapshot across concurrent payment', async () => {
  const id = await invoice(); let entered, release; const reached = new Promise(r=>{entered=r}); const gate = new Promise(r=>{release=r}); let isolation;
  const wrapped = { ...db, transaction: (fn) => db.transaction((client) => fn({ ...client, query: async (sql, params) => {
    if (sql === 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY') { const out=await client.query(sql,params); isolation=(await client.query('SHOW transaction_isolation')).rows[0].transaction_isolation; return out; }
    if (sql.startsWith('SELECT p.id,p.lot_id,p.amount')) { entered(); await gate; }
    return client.query(sql,params);
  } })) };
  const reader = request.agent(createApp(wrapped,{testing:true,monitoringPreview:'true',secret:'snapshot-only-test-secret'}));
  assert.equal((await reader.post('/api/auth/login').send({email:'admin@harborx.demo',password:DEMO_PASSWORD})).status,200);
  const pending = reader.get(`/api/lots/${id}/payments`).then(x=>x); await reached;
  try {
    const mutation = await admin.post(`/api/lots/${id}/payments`).send({amount:25000,method:'cash',reference:'PG-SNAPSHOT',request_key:randomUUID()}); assert.equal(mutation.status,201);
  } finally { release(); }
  const old = await pending; assert.equal(old.status,200); assert.equal(isolation,'repeatable read'); assert.equal(old.body.payments.length,0); assert.equal(Number(old.body.paid_amount),0);
  const fresh = await admin.get(`/api/lots/${id}/payments`); assert.equal(fresh.body.payments.length,1); assert.equal(Number(fresh.body.paid_amount),25000);
});

test('PostgreSQL transaction pool uses distinct concurrent backend connections', async () => {
  let count = 0, release; const gate = new Promise(r=>{release=r});
  const operation = () => db.transaction(async (client) => { const pid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid; if (++count === 2) release(); await gate; return pid; });
  const pids = await Promise.all([operation(),operation()]); assert.notEqual(pids[0],pids[1]);
});

test('PostgreSQL monitoring uses one repeatable-read snapshot during concurrent payment', async () => {
  const id = await invoice();
  await db.query("UPDATE lots SET closed_at=NOW()-INTERVAL '3 hours',original_payment_due_at=NOW()-INTERVAL '1 hour',payment_due_at=NOW()-INTERVAL '1 hour' WHERE id=$1", [id]);
  const buyerId = (await buyer.get('/api/auth/me')).body.user.id;
  const baseline = (await admin.get('/api/admin/payment-monitoring')).body.buyers.find(row=>row.buyer_id===buyerId);
  let entered, release, isolation; const reached=new Promise(r=>{entered=r}), gate=new Promise(r=>{release=r});
  const wrapped = { ...db, transaction: (fn) => db.transaction((client) => fn({ ...client, query: async (sql, params) => {
    if (sql === 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY') { const out=await client.query(sql,params); isolation=(await client.query('SHOW transaction_isolation')).rows[0].transaction_isolation; return out; }
    if (sql === 'SELECT id,lot_id,amount,created_at FROM payments') { entered(); await gate; }
    return client.query(sql,params);
  } })) };
  const reader=request.agent(createApp(wrapped,{testing:true,monitoringPreview:'true',secret:'monitor-snapshot-only-test-secret'}));
  assert.equal((await reader.post('/api/auth/login').send({email:'admin@harborx.demo',password:DEMO_PASSWORD})).status,200);
  const pending=reader.get('/api/admin/payment-monitoring').then(x=>x); await reached;
  try { assert.equal((await admin.post(`/api/lots/${id}/payments`).send({amount:25000,method:'cash',reference:'PG-MONITOR-SNAPSHOT',request_key:randomUUID()})).status,201); } finally { release(); }
  const old=await pending; assert.equal(old.status,200); assert.equal(isolation,'repeatable read');
  assert.equal(old.body.buyers.find(row=>row.buyer_id===buyerId).current_overdue_outstanding,baseline.current_overdue_outstanding);
  const fresh=(await admin.get('/api/admin/payment-monitoring')).body.buyers.find(row=>row.buyer_id===buyerId);
  assert.equal(Number(baseline.current_overdue_outstanding)-Number(fresh.current_overdue_outstanding),25000);
});

test('PostgreSQL monitoring benchmark verifies one thousand invoices and exact totals', async () => {
  const sellerId=(await seller.get('/api/auth/me')).body.user.id, actorId=(await admin.get('/api/auth/me')).body.user.id;
  const buyers=Array.from({length:10},()=>randomUUID());
  for(const id of buyers) await db.query("INSERT INTO users(id,name,email,password_hash,role,verified,verification_status) VALUES($1,'Benchmark buyer',$2,'test','buyer',TRUE,'verified')",[id,`${id}@example.invalid`]);
  await db.query(`INSERT INTO lots(id,code,seller_id,species,grade,weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,closed_at,original_payment_due_at,payment_due_at) SELECT gen_random_uuid(),'PG-BENCH-'||n,$1,'Tuna','A',1,100,'Galle',NOW(),'closed',($2::uuid[])[1+((n-1)%10)],100,5,NOW()-INTERVAL '5 hours',CASE WHEN n%5=0 THEN NOW()-INTERVAL '2 hours' ELSE NOW()-INTERVAL '1 hour' END,NOW()-INTERVAL '1 hour' FROM generate_series(1,1000) n`,[sellerId,buyers]);
  await db.query(`INSERT INTO payments(id,lot_id,amount,reference,recorded_by,created_at) SELECT gen_random_uuid(),id,CASE WHEN substring(code from 10)::int%4=2 THEN 100 ELSE 50 END,'BENCH',$1,NOW()-INTERVAL '30 minutes' FROM lots WHERE code LIKE 'PG-BENCH-%' AND substring(code from 10)::int%4<>0`,[actorId]);
  await db.query(`INSERT INTO payment_corrections(id,payment_id,previous_amount,corrected_amount,reason,actor_id,request_key,created_at) SELECT gen_random_uuid(),p.id,50,40,'Benchmark correction',$1,gen_random_uuid(),NOW()-INTERVAL '20 minutes' FROM payments p JOIN lots l ON l.id=p.lot_id WHERE l.code LIKE 'PG-BENCH-%' AND substring(l.code from 10)::int%4=3`,[actorId]);
  await db.query(`INSERT INTO payment_deadline_extensions(id,lot_id,previous_deadline,new_deadline,reason,actor_id,request_key,created_at) SELECT gen_random_uuid(),id,original_payment_due_at,payment_due_at,'Benchmark extension',$1,gen_random_uuid(),NOW()-INTERVAL '3 hours' FROM lots WHERE code LIKE 'PG-BENCH-%' AND substring(code from 10)::int%5=0`,[actorId]);
  const times=[];let result;for(let i=0;i<3;i++){const start=performance.now();result=await admin.get('/api/admin/payment-monitoring');times.push(Math.round((performance.now()-start)*10)/10);assert.equal(result.status,200);}
  const rows=result.body.buyers.filter(row=>buyers.includes(row.buyer_id));assert.equal(rows.length,10);assert.equal(rows.reduce((sum,row)=>sum+row.recorded_overdue_invoice_count,0),1000);assert.equal(rows.reduce((sum,row)=>sum+Math.round(Number(row.current_overdue_outstanding)*100),0),5250000);
  console.log(`PostgreSQL benchmark: buyers=10 invoices=1000 payments=750 corrections=250 extensions=200 requests=3 elapsed_ms=${times.join(',')} response_bytes=${Buffer.byteLength(JSON.stringify(result.body))} rss_bytes=${process.memoryUsage().rss}`);
});

test('PostgreSQL 90-day monitoring window includes exact endpoints only', async () => {
  const sellerId=(await seller.get('/api/auth/me')).body.user.id;
  const cutoff=Date.parse('2030-04-15T12:00:00.000Z'), start=cutoff-90*86400000;
  const due=[start-1,start,start+1,cutoff,cutoff+1], buyerIds=[];
  for(const [index,time] of due.entries()) {
    const id=randomUUID(); buyerIds.push(id);
    await db.query("INSERT INTO users(id,name,email,password_hash,role,verified,verification_status) VALUES($1,'Boundary buyer',$2,'test','buyer',TRUE,'verified')",[id,`${id}@example.invalid`]);
    await db.query("INSERT INTO lots(id,code,seller_id,species,grade,weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,closed_at,original_payment_due_at,payment_due_at) VALUES($1,$2,$3,'Tuna','A',1,100,'Galle',NOW(),'closed',$4,100,5,$5,$6,$6)",[randomUUID(),`PG-BOUNDARY-${index}`,sellerId,id,new Date(time-3600000).toISOString(),new Date(time).toISOString()]);
  }
  const wrapped={...db,transaction:(fn)=>db.transaction(client=>fn({ ...client, query:(sql,params)=>sql==='SELECT NOW() AS server_time' ? Promise.resolve({rows:[{server_time:new Date(cutoff)}]}) : client.query(sql,params)}))};
  const agent=request.agent(createApp(wrapped,{testing:true,monitoringPreview:'true',secret:'boundary-test-only-secret'}));
  assert.equal((await agent.post('/api/auth/login').send({email:'admin@harborx.demo',password:DEMO_PASSWORD})).status,200);
  const result=await agent.get('/api/admin/payment-monitoring');assert.equal(result.status,200);
  for(const [index,id] of buyerIds.entries()) {const row=result.body.buyers.find(x=>x.buyer_id===id);assert.equal(row.recorded_overdue_invoice_count,[0,1,1,1,0][index],`boundary index ${index}`);assert.equal(row.confirmed_repeat_late_payer,null);}
});

test('PostgreSQL extension races with final payment and correction preserve financial state', async () => {
  for(const useCorrection of [false,true]) {
    const id=await invoice(),path=`/api/lots/${id}/payments`; let operation;
    if(useCorrection) {const p=await admin.post(path).send({amount:60000,method:'cash',reference:'PG-RACE',request_key:randomUUID()});assert.equal(p.status,201);operation=()=>admin.post(`${path}/${p.body.payment.id}/corrections`).send({corrected_amount:100000,reason:'Correct settlement',request_key:randomUUID()});}
    else operation=()=>admin.post(path).send({amount:100000,method:'cash',reference:'PG-FINAL',request_key:randomUUID()});
    const body={payment_deadline:new Date(Date.now()+4*3600000).toISOString(),reason:'Concurrent extension',request_key:randomUUID()};
    const [financial,extension]=await Promise.all([operation(),admin.patch(`/api/lots/${id}/payment-deadline`).send(body)]);
    assert.equal(financial.status,201);assert.ok([201,409].includes(extension.status));
    const state=(await admin.get(path)).body;assert.equal(Number(state.paid_amount),100000);assert.equal(Number(state.balance),0);assert.equal(state.extensions.length,extension.status===201?1:0);
    assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment deadline extended'",[id])).rows[0].n),state.extensions.length);
  }
});

test('PostgreSQL rejects ineligible and invalid deadline extensions without mutation', async () => {
  const scenarios=[['live','keep'],['unsold','none'],['cancelled','none'],['rejected','none'],['closed','none'],['closed','missing-deadline'],['closed','paid']];
  for(const [status,mode] of scenarios) {
    const id=await invoice(),path=`/api/lots/${id}/payments`;
    if(mode==='paid') assert.equal((await admin.post(path).send({amount:100000,method:'cash',reference:'PAID-REJECT',request_key:randomUUID()})).status,201);
    if(mode==='none') await db.query('UPDATE lots SET status=$2,winner_id=NULL WHERE id=$1',[id,status]);
    else if(mode==='missing-deadline') await db.query('UPDATE lots SET payment_due_at=NULL WHERE id=$1',[id]);
    else if(status!=='closed') await db.query('UPDATE lots SET status=$2 WHERE id=$1',[id,status]);
    const before=(await db.query('SELECT status,payment_due_at,original_payment_due_at,final_price,commission FROM lots WHERE id=$1',[id])).rows[0];
    const body={payment_deadline:new Date(Date.now()+4*3600000).toISOString(),reason:'Rejection verification',request_key:randomUUID()};
    assert.equal((await admin.patch(`/api/lots/${id}/payment-deadline`).send(body)).status,409,`${status} ${mode}`);
    const after=(await db.query('SELECT status,payment_due_at,original_payment_due_at,final_price,commission FROM lots WHERE id=$1',[id])).rows[0];assert.deepEqual(after,before);
    assert.equal(Number((await db.query('SELECT count(*) AS n FROM payment_deadline_extensions WHERE lot_id=$1',[id])).rows[0].n),0);
    assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment deadline extended'",[id])).rows[0].n),0);
  }
  const id=await invoice(),path=`/api/lots/${id}/payment-deadline`, current=(await admin.get(`/api/lots/${id}`)).body.lot.payment_due_at;
  const base={payment_deadline:new Date(Date.now()+4*3600000).toISOString(),reason:'Valid test reason',request_key:randomUUID()};
  for(const [body,status] of [[{...base,payment_deadline:current},409],[{...base,payment_deadline:new Date(Date.now()-3600000).toISOString()},409],[{...base,payment_deadline:'invalid'},400],[{...base,reason:''},400]]) assert.equal((await admin.patch(path).send(body)).status,status);
  assert.equal(Number((await db.query('SELECT count(*) AS n FROM payment_deadline_extensions WHERE lot_id=$1',[id])).rows[0].n),0);
});

test('PostgreSQL payment audit failure rolls back the entire payment', async () => {
  const id=await invoice(),path=`/api/lots/${id}/payments`, before=(await admin.get(path)).body;
  await db.query(`ALTER TABLE audit_events ADD CONSTRAINT pg_payment_fail CHECK (action <> 'Payment recorded' OR lot_id <> '${id}'::uuid) NOT VALID`);
  try { const result=await admin.post(path).send({amount:25000,method:'cash',reference:'ROLLBACK',request_key:randomUUID()});assert.equal(result.status,500);
    const after=(await admin.get(path)).body;assert.equal(after.payments.length,0);assert.equal(Number(after.paid_amount),Number(before.paid_amount));assert.equal(Number(after.balance),Number(before.balance));
    assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment recorded'",[id])).rows[0].n),0);
  } finally {await db.query('ALTER TABLE audit_events DROP CONSTRAINT pg_payment_fail');}
});
test('PostgreSQL correction audit failure preserves original payment and balance', async () => {
  const id=await invoice(),path=`/api/lots/${id}/payments`;
  const payment=await admin.post(path).send({amount:60000,method:'cash',reference:'ROLLBACK-CORR',request_key:randomUUID()});assert.equal(payment.status,201);
  await db.query(`ALTER TABLE audit_events ADD CONSTRAINT pg_correction_fail CHECK (action <> 'Payment corrected' OR lot_id <> '${id}'::uuid) NOT VALID`);
  try {const result=await admin.post(`${path}/${payment.body.payment.id}/corrections`).send({corrected_amount:40000,reason:'Rollback verification',request_key:randomUUID()});assert.equal(result.status,500);
    const after=(await admin.get(path)).body;assert.equal(after.corrections.length,0);assert.equal(Number(after.payments[0].amount),60000);assert.equal(Number(after.paid_amount),60000);assert.equal(Number(after.balance),40000);
    assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment corrected'",[id])).rows[0].n),0);
  } finally {await db.query('ALTER TABLE audit_events DROP CONSTRAINT pg_correction_fail');}
});
test('PostgreSQL conflicting payments reach the lot lock on independent connections', async () => {
  const id=await invoice(),path=`/api/lots/${id}/payments`;let count=0,release;const gate=new Promise(r=>{release=r}), pids=[];
  const wrapped={...db,transaction:(fn)=>db.transaction(client=>fn({ ...client, query:async(sql,params)=>{
    if(sql==='SELECT * FROM lots WHERE id=$1 FOR UPDATE' && params?.[0]===id){pids.push((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);if(++count===2)release();await gate;}
    return client.query(sql,params);
  }}))};
  const agent=request.agent(createApp(wrapped,{testing:true,secret:'independent-race-test-secret'}));assert.equal((await agent.post('/api/auth/login').send({email:'admin@harborx.demo',password:DEMO_PASSWORD})).status,200);
  const pair=await Promise.all([agent.post(path).send({amount:60000,method:'cash',reference:'RACE-A',request_key:randomUUID()}),agent.post(path).send({amount:60000,method:'cash',reference:'RACE-B',request_key:randomUUID()})]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[201,409]);assert.equal(pids.length,2);assert.notEqual(pids[0],pids[1]);
  const history=(await admin.get(path)).body;assert.equal(history.payments.length,1);assert.equal(Number(history.paid_amount),60000);assert.equal(Number(history.balance),40000);
});

test('PostgreSQL forced lock orders serialize extension against settlement and correction', async () => {
  for (const mode of ['payment-first','extension-first-payment','correction-first','extension-first-correction']) {
    const id=await invoice(),path=`/api/lots/${id}/payments`; let paymentId;
    if(mode.includes('correction')) {const p=await admin.post(path).send({amount:60000,method:'cash',reference:'ORDER-SEED',request_key:randomUUID()});assert.equal(p.status,201);paymentId=p.body.payment.id;}
    let firstLocked,secondAttempt,release;const locked=new Promise(r=>{firstLocked=r}),attempted=new Promise(r=>{secondAttempt=r}),gate=new Promise(r=>{release=r});const pids=[];
    const wrapped={...db,transaction:(fn)=>db.transaction(client=>fn({ ...client, query:async(sql,params)=>{
      if(sql==='SELECT * FROM lots WHERE id=$1 FOR UPDATE' && params?.[0]===id) {
        pids.push((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
        if(pids.length===1){const result=await client.query(sql,params);firstLocked();await gate;return result;}
        secondAttempt();
      }
      return client.query(sql,params);
    }}))};
    const agent=request.agent(createApp(wrapped,{testing:true,secret:'forced-order-test-secret'}));assert.equal((await agent.post('/api/auth/login').send({email:'admin@harborx.demo',password:DEMO_PASSWORD})).status,200);
    const financial=()=> mode.includes('correction') ? agent.post(`${path}/${paymentId}/corrections`).send({corrected_amount:100000,reason:'Forced order correction',request_key:randomUUID()}) : agent.post(path).send({amount:100000,method:'cash',reference:'ORDER-FINAL',request_key:randomUUID()});
    const extension=()=>agent.patch(`/api/lots/${id}/payment-deadline`).send({payment_deadline:new Date(Date.now()+4*3600000).toISOString(),reason:'Forced order extension',request_key:randomUUID()});
    const extensionFirst=mode.startsWith('extension');const first=(extensionFirst?extension():financial()).then(r=>r);await locked;
    const second=(extensionFirst?financial():extension()).then(r=>r);await attempted;release();
    const [a,b]=await Promise.all([first,second]);const ext=extensionFirst?a:b,fin=extensionFirst?b:a;
    assert.equal(fin.status,201,mode);assert.equal(ext.status,extensionFirst?201:409,mode);assert.equal(pids.length,2);assert.notEqual(pids[0],pids[1]);
    const state=(await admin.get(path)).body;assert.equal(Number(state.paid_amount),100000);assert.equal(Number(state.balance),0);assert.equal(state.extensions.length,extensionFirst?1:0);
    if(paymentId){assert.equal(Number(state.payments[0].amount),60000);assert.equal(state.corrections.length,1);}
    assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment deadline extended'",[id])).rows[0].n),state.extensions.length);
  }
});

test('PostgreSQL reporting uses stored invoice snapshots and signed collection movements', async () => {
  const id=await invoice();
  const payment=await admin.post(`/api/lots/${id}/payments`).send({amount:60000,method:'cash',reference:'PG-REPORT',request_key:randomUUID()});assert.equal(payment.status,201);
  assert.equal((await admin.post(`/api/lots/${id}/payments/${payment.body.payment.id}/corrections`).send({corrected_amount:45000,reason:'Reporting correction',request_key:randomUUID()})).status,201);
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const response=await admin.get('/api/reports/analytics').query({period:'daily',date,search:'PG-REPORT'});assert.equal(response.status,200);
  const invoiceRow=(await admin.get('/api/reports/analytics').query({period:'daily',date})).body.rows.find(row=>row.id===id);assert.ok(invoiceRow);assert.equal(Number(invoiceRow.final_price),100000);assert.equal(Number(invoiceRow.paid_amount),45000);assert.equal(Number(invoiceRow.outstanding_balance),55000);
  const collection=await admin.get('/api/reports/analytics/export').query({period:'daily',date,type:'collections'});assert.equal(collection.status,200);assert.match(collection.text,/PG-REPORT/);assert.match(collection.text,/-15000/);
  assert.equal((await seller.get('/api/reports/analytics').query({period:'daily',date})).status,403);
});

test('PostgreSQL financial reporting retains one repeatable-read snapshot during payment', async () => {
  const id=await invoice(), lot=(await admin.get(`/api/lots/${id}`)).body.lot;
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  let entered,release;const reached=new Promise(r=>{entered=r}),gate=new Promise(r=>{release=r});let paused=false;
  const wrapped={...db,transaction:fn=>db.transaction(client=>fn({ ...client, query:async(sql,parameters)=>{const result=await client.query(sql,parameters);if(!paused&&sql.includes('AS auction_count')&&sql.includes('AS inconsistent')){paused=true;entered();await gate;}return result;}}))};
  const pending=financialReport(wrapped,{period:'daily',date,search:lot.code});await reached;
  try{assert.equal((await admin.post(`/api/lots/${id}/payments`).send({amount:25000,method:'cash',reference:'REPORT-SNAPSHOT',request_key:randomUUID()})).status,201);}finally{release();}
  const old=await pending;assert.equal(Number(old.summary.paid),0);assert.equal(Number(old.rows[0].paid_amount),0);
  const fresh=await financialReport(db,{period:'daily',date,search:lot.code});assert.equal(Number(fresh.summary.paid),25000);assert.equal(Number(fresh.rows[0].paid_amount),25000);
});

test('PostgreSQL expired session cleanup preserves active sessions', async () => {
  const user=(await admin.get('/api/auth/me')).body.user, expired=randomUUID(),active=randomUUID();
  await db.query("INSERT INTO auth_sessions(id,user_id,expires_at) VALUES($1,$3,NOW()-INTERVAL '1 hour'),($2,$3,NOW()+INTERVAL '1 hour')",[expired,active,user.id]);
  await cleanupExpiredSessions(db,500);
  assert.equal((await db.query('SELECT id FROM auth_sessions WHERE id=$1',[expired])).rows.length,0);assert.equal((await db.query('SELECT id FROM auth_sessions WHERE id=$1',[active])).rows.length,1);assert.equal((await admin.get('/api/auth/me')).status,200);
});

test('PostgreSQL reporting benchmark preserves totals for the isolated thousand-invoice fixture', async () => {
  const secondSeller=randomUUID(),actor=(await admin.get('/api/auth/me')).body.user.id;
  await db.query("INSERT INTO users(id,name,email,password_hash,role,verified,verification_status) VALUES($1,'Benchmark seller',$2,'fixture','seller',TRUE,'verified')",[secondSeller,`${secondSeller}@example.invalid`]);
  await db.query(`UPDATE lots SET actual_weight=weight,species=CASE WHEN substring(code from 10)::int%2=0 THEN 'Sardine' ELSE 'Tuna' END,seller_id=CASE WHEN substring(code from 10)::int%2=0 THEN $1 ELSE seller_id END,commission=CASE WHEN substring(code from 10)::int%2=0 THEN 8 ELSE 5 END,commission_rate=CASE WHEN substring(code from 10)::int%2=0 THEN 8 ELSE 5 END,closed_at=NOW()-(5+substring(code from 10)::int%3)*INTERVAL '1 hour' WHERE code LIKE 'PG-BENCH-%'`,[secondSeller]);
  await db.query("UPDATE payments SET method=CASE WHEN substring(l.code from 10)::int%2=0 THEN 'bank_transfer' ELSE 'cash' END FROM lots l WHERE l.id=payments.lot_id AND l.code LIKE 'PG-BENCH-%'");
  await db.query("INSERT INTO payment_corrections(id,payment_id,previous_amount,corrected_amount,reason,actor_id,request_key,created_at) SELECT gen_random_uuid(),p.id,40,0,'Benchmark reversal',$1,gen_random_uuid(),NOW() FROM payments p JOIN lots l ON l.id=p.lot_id WHERE l.code='PG-BENCH-3'",[actor]);
  const format=date=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
  const query={period:'custom',start_date:format(new Date(Date.now()-86400000)),end_date:format(new Date()),search:'PG-BENCH'};
  const times=[];let result;
  for(let i=0;i<3;i++){const start=performance.now();result=await admin.get('/api/reports/analytics').query(query);times.push(performance.now()-start);assert.equal(result.status,200);}
  assert.equal(result.body.summary.auction_count,1000);assert.equal(Number(result.body.summary.gross),100000);assert.equal(Number(result.body.summary.commission),6500);assert.equal(Number(result.body.summary.seller_net),93500);assert.equal(Number(result.body.summary.paid),47460);assert.equal(Number(result.body.summary.outstanding),52540);assert.equal(result.body.summary.sellers,2);
  const collectionStart=performance.now(),collection=await admin.get('/api/reports/analytics').query({...query,method:'cash',event_type:'reversal'}),collectionMs=performance.now()-collectionStart;assert.equal(collection.status,200);assert.equal(collection.body.activity.event_count,1);assert.equal(Number(collection.body.activity.net),-40);
  const filteredStart=performance.now(),filtered=await admin.get('/api/reports/analytics').query({...query,species:'Sardine'}),filteredMs=performance.now()-filteredStart;assert.equal(filtered.status,200);assert.equal(filtered.body.summary.auction_count,500);assert.equal(Number(filtered.body.summary.gross),50000);
  const start=performance.now(),csv=await admin.get('/api/reports/analytics/export').query({...query,type:'auctions'}),exportMs=performance.now()-start;assert.equal(csv.status,200);assert.equal(csv.text.split('\r\n').length,1001);
  console.log(`PostgreSQL report benchmark: invoices=1000 sellers=2 buyers=10 species=2 payments=750 corrections=250 reversals=1 report_ms=${times.map(n=>n.toFixed(1)).join(',')} collection_ms=${collectionMs.toFixed(1)} filtered_ms=${filteredMs.toFixed(1)} export_ms=${exportMs.toFixed(1)} report_bytes=${Buffer.byteLength(JSON.stringify(result.body))} csv_bytes=${Buffer.byteLength(csv.text)}`);
  const plans=[];const profiled={...db,transaction:fn=>db.transaction(client=>fn({ ...client, query:async(sql,values)=>{const result=await client.query(sql,values);if(sql.startsWith('WITH ')){const explained=(await client.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`,values)).rows[0]['QUERY PLAN'][0];plans.push({kind:sql.includes('SELECT * FROM cohort')?'invoice_page':sql.includes('activity_events')?'activity':sql.includes('AS auction_count')?'aggregate':'other',ms:explained['Execution Time'],node:explained.Plan['Node Type']});}return result;}}))};
  const profile=await financialReport(profiled,{...query,species:'Sardine'});assert.equal(profile.summary.auction_count,500);plans.sort((a,b)=>b.ms-a.ms);console.log('PostgreSQL filtered report slowest plans:',JSON.stringify(plans.slice(0,3)));
});
