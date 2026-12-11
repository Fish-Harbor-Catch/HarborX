import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedDemo, DEMO_PASSWORD } from '../src/seed.js';
let db, app, admin, seller, buyer, id;
before(async () => {
  db=await createDatabase({url:null,memory:true});await seedDemo(db);app=createApp(db,{testing:true,secret:'reporting-test-only-secret'});
  admin=request.agent(app);seller=request.agent(app);buyer=request.agent(app);
  assert.equal((await admin.post('/api/auth/login').send({email:'admin@harborx.demo',password:DEMO_PASSWORD})).status,200);
  assert.equal((await seller.post('/api/auth/login').send({email:'seller@harborx.demo',password:DEMO_PASSWORD})).status,200);
  assert.equal((await buyer.post('/api/auth/login').send({email:'buyer@harborx.demo',password:DEMO_PASSWORD})).status,200);
  const users=(await db.query("SELECT id,role FROM users WHERE email IN ('admin@harborx.demo','seller@harborx.demo','buyer@harborx.demo')")).rows;
  const user=role=>users.find(row=>row.role===role).id;id=randomUUID();const payment=randomUUID();
  await db.query("INSERT INTO lots(id,code,seller_id,species,grade,weight,actual_weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,commission_rate,closed_at,original_payment_due_at,payment_due_at) VALUES($1,$2,$3,'Sardine','A',10,10,10,'Galle','2026-12-01T00:00:00Z','closed',$4,100.05,5.00,5,'2026-12-01T00:00:00Z','2027-01-01T00:00:00Z','2027-01-01T00:00:00Z')",[id,`REPORT-${id}`,user('seller'),user('buyer')]);
  await db.query("INSERT INTO payments(id,lot_id,amount,reference,recorded_by,method,created_at) VALUES($1,$2,60.00,'REPORT',$3,'cash','2026-12-01T01:00:00Z')",[payment,id,user('admin')]);
  await db.query("INSERT INTO payment_corrections(id,payment_id,previous_amount,corrected_amount,reason,actor_id,request_key,created_at) VALUES($1,$2,60.00,45.00,'Fixture correction',$3,$4,'2026-12-02T01:00:00Z')",[randomUUID(),payment,user('admin'),randomUUID()]);
});
after(async()=>{await db?.close();});
test('report sums stored snapshots and effective payments without duplicating corrections',async()=>{
  const response=await admin.get('/api/reports/analytics').query({period:'daily',date:'2026-12-01',search:id});
  assert.equal(response.status,200); // Search is limited to authorized display fields.
  const report=await admin.get('/api/reports/analytics').query({period:'daily',date:'2026-12-01',species:'Sardine'});
  assert.equal(report.status,200);const row=report.body.rows.find(r=>r.id===id);assert.ok(row);assert.equal(Number(row.final_price),100.05);assert.equal(Number(row.commission),5);assert.equal(Number(row.seller_net),95.05);assert.equal(Number(row.paid_amount),45);assert.equal(Number(row.outstanding_balance),55.05);
});
test('report API rejects invalid periods and retains admin-only authorization',async()=>{
  assert.equal((await admin.get('/api/reports/analytics').query({period:'daily',date:'2026-02-30'})).status,400);
  assert.equal((await seller.get('/api/reports/analytics').query({period:'daily',date:'2026-12-01'})).status,403);
  assert.equal((await buyer.get('/api/reports/analytics').query({period:'daily',date:'2026-12-01',role:'admin'})).status,403);
  assert.equal((await buyer.get('/api/reports/analytics/export').query({period:'daily',date:'2026-12-01',role:'admin'})).status,403);
  assert.equal((await request(app).get('/api/reports/analytics').query({period:'daily',date:'2026-12-01'})).status,401);
});
test('correction movements use recording dates and retain their negative sign',async()=>{
  const report=await admin.get('/api/reports/analytics').query({period:'daily',date:'2026-12-02'});assert.equal(report.status,200);assert.equal(Number(report.body.activity.adjustments),-15);
});
test('report CSV enforces authorization, filters and neutralizes spreadsheet formulas',async()=>{
  const code=' =1+1';await db.query('UPDATE lots SET code=$1 WHERE id=$2',[code,id]);
  try {
    const response=await admin.get('/api/reports/analytics/export').query({period:'daily',date:'2026-12-01',search:code.trim(),type:'auctions'});
    assert.equal(response.status,200);assert.match(response.headers['content-type'],/text\/csv/);assert.ok(response.text.includes("' =1+1"));
    assert.equal((await seller.get('/api/reports/analytics/export').query({period:'daily',date:'2026-12-01'})).status,403);
    assert.equal((await admin.get('/api/reports/analytics/export').query({period:'daily',date:'2026-12-01',type:'invalid'})).status,400);
  } finally { await db.query('UPDATE lots SET code=$1 WHERE id=$2',[`REPORT-${id}`,id]); }
});
test('collection filters use recording dates independently of auction closure dates',async()=>{
  const response=await admin.get('/api/reports/analytics').query({period:'daily',date:'2026-12-02',search:id,method:'cash',event_type:'correction'});
  assert.equal(response.status,200);assert.equal(response.body.rows.length,0);assert.equal(response.body.activity_rows.length,1);assert.equal(response.body.activity_rows[0].event_type,'correction');assert.equal(Number(response.body.activity_rows[0].amount),-15);assert.equal(Number(response.body.activity.net),-15);
  const csv=await admin.get('/api/reports/analytics/export').query({period:'daily',date:'2026-12-02',search:id,method:'cash',event_type:'correction',type:'collections'});assert.equal(csv.status,200);assert.match(csv.text,/-15/);assert.match(csv.text,/correction/);
});
test('collection event filters reject unknown methods and event types',async()=>{
  for (const filter of [{method:'online'},{event_type:'unknown'},{sort:'toString'},{outstanding_only:'yes'}]) assert.equal((await admin.get('/api/reports/analytics').query({period:'daily',date:'2026-12-02',...filter})).status,400);
});
test('outstanding report filters paid invoices before applying pagination',async()=>{
  const response=await admin.get('/api/reports/analytics').query({period:'daily',date:'2026-12-01',search:id,outstanding_only:'1',limit:1});assert.equal(response.status,200);assert.equal(response.body.pagination.total,1);assert.equal(response.body.rows[0].id,id);assert.equal(Number(response.body.rows[0].outstanding_balance),55.05);
});
test('reports flag inconsistent correction chains and block misleading CSV',async()=>{
  const payment=(await db.query('SELECT id FROM payments WHERE lot_id=$1',[id])).rows[0].id;
  const badId=randomUUID();const actor=(await db.query("SELECT id FROM users WHERE email='admin@harborx.demo'")).rows[0].id;
  await db.query("INSERT INTO payment_corrections(id,payment_id,previous_amount,corrected_amount,reason,actor_id,request_key,created_at) VALUES($1,$2,99,40,'Invalid history fixture',$3,$4,'2026-12-02T02:00:00Z')",[badId,payment,actor,randomUUID()]);
  try {const report=await admin.get('/api/reports/analytics').query({period:'daily',date:'2026-12-02',search:id});assert.equal(report.status,200);assert.ok(report.body.activity.inconsistent>0);const csv=await admin.get('/api/reports/analytics/export').query({period:'daily',date:'2026-12-02',search:id,type:'collections'});assert.equal(csv.status,409);}finally{await db.query('DELETE FROM payment_corrections WHERE id=$1',[badId]);}
});
test('collection period includes the start and excludes the end instant',async()=>{
  const actor=(await db.query("SELECT id FROM users WHERE email='admin@harborx.demo'")).rows[0].id;
  const entries=[['BEFORE','2026-12-02T18:29:59.999Z'],['START','2026-12-02T18:30:00.000Z'],['LAST','2026-12-03T18:29:59.999Z'],['END','2026-12-03T18:30:00.000Z']];const ids=[];
  try{for(const [ref,time] of entries){const pid=randomUUID();ids.push(pid);await db.query("INSERT INTO payments(id,lot_id,amount,reference,recorded_by,method,created_at) VALUES($1,$2,1,$3,$4,'cash',$5)",[pid,id,ref,actor,time]);}
    const response=await admin.get('/api/reports/analytics').query({period:'daily',date:'2026-12-03',search:id,event_type:'payment'});assert.equal(response.status,200);assert.deepEqual(response.body.activity_rows.map(r=>r.reference).sort(),['LAST','START']);
  }finally{for(const pid of ids)await db.query('DELETE FROM payments WHERE id=$1',[pid]);}
});
test('every report export returns the requested format with private no-store headers',async()=>{
  const expected={summary:['auction_count,gross,commission','100.05'],auctions:['code,species,closed_at','Sardine'],commission:['code,species,closed_at,final_price,commission_rate,commission','5.00'],sellers:['seller_name,auction_count,quantity,gross','95.05'],collections:['id,reference,code,buyer_name,seller_name,method,original_amount,amount,recorded_at,event_type,species','REPORT'],outstanding:['code,species,buyer_name,final_price,paid_amount,outstanding_balance','55.05'],species:['species,catch_count,recorded_quantity,auction_count,quantity,gross,average_price','Sardine']};
  for(const [type,[header,value]] of Object.entries(expected)){const result=await admin.get('/api/reports/analytics/export').query({period:'daily',date:'2026-12-01',search:id,type});assert.equal(result.status,200, type);assert.match(result.headers['content-type'],/text\/csv/);assert.match(result.headers['cache-control'],/no-store/);assert.match(result.headers['content-disposition'],new RegExp(`harborx-${type}\\.csv`));assert.ok(result.text.includes(header),type);assert.ok(result.text.includes(value),type);}
});
test('both CSV endpoints escape untrusted Unicode, whitespace and spreadsheet formula prefixes',async()=>{
  const values=['=SUM(1,2)','+1','-1','@cmd','\t=1','\r=1','\n=1','  =1','தமிழ், "සිංහල"\nline'];
  try {for(const value of values){await db.query('UPDATE lots SET code=$1,species=$2 WHERE id=$3',[value,value,id]);
    const modern=await admin.get('/api/reports/analytics/export').query({period:'daily',date:'2026-12-01',species:value,type:'auctions'});assert.equal(modern.status,200);const legacy=await admin.get('/api/reports/export');assert.equal(legacy.status,200);
    const unsafe=/^[\s\x00-\x1f]*[=+@\-\t\r\n]/.test(value),encoded='"'+(unsafe?"'":'')+value.replaceAll('"','""')+'"';assert.ok(modern.text.includes(encoded),JSON.stringify(value));assert.ok(legacy.text.includes(encoded),JSON.stringify(value));
  }}finally{await db.query("UPDATE lots SET code=$1,species='Sardine' WHERE id=$2",[`REPORT-${id}`,id]);}
});
test('collection export preserves negative corrections as numeric CSV amounts',async()=>{
  const response=await admin.get('/api/reports/analytics/export').query({period:'daily',date:'2026-12-02',search:id,type:'collections'});assert.equal(response.status,200);assert.match(response.text,/"-15(?:\.00)?"/);assert.doesNotMatch(response.text,/"'-15/);
});
test('collection pagination leaves totals and bounded CSV export complete',async()=>{
  const actor=(await db.query("SELECT id FROM users WHERE email='admin@harborx.demo'")).rows[0].id;
  await db.query("INSERT INTO payments(id,lot_id,amount,reference,recorded_by,method,created_at) SELECT gen_random_uuid(),$1,1,'PAGE-'||n,$2,'cash','2026-12-03T01:00:00Z' FROM generate_series(1,30) n",[id,actor]);
  try {const query={period:'daily',date:'2026-12-03',search:id,event_type:'payment',limit:5,page:2};const report=await admin.get('/api/reports/analytics').query(query);assert.equal(report.status,200);assert.equal(report.body.activity_pagination.total,30);assert.equal(report.body.activity_rows.length,5);assert.equal(Number(report.body.activity.receipts),30);const csv=await admin.get('/api/reports/analytics/export').query({...query,type:'collections'});assert.equal(csv.status,200);assert.equal(csv.text.split('\r\n').length,31);assert.ok(csv.text.includes('PAGE-30'));}finally{await db.query("DELETE FROM payments WHERE lot_id=$1 AND reference LIKE 'PAGE-%'",[id]);}
});
test('analytics responses are private and omit authentication and contact fields',async()=>{
  const response=await admin.get('/api/reports/analytics').query({period:'daily',date:'2026-12-01',search:id});assert.equal(response.status,200);assert.match(response.headers['cache-control'],/private/);assert.match(response.headers['cache-control'],/no-store/);const data=JSON.stringify(response.body);for(const key of ['password_hash','session_id','jwt_secret','email','phone','correction_reason'])assert.equal(data.includes(`"${key}"`),false,key);
});
test('oversized CSV exports fail instead of silently truncating',async()=>{
  const users=(await db.query("SELECT id,role FROM users WHERE email IN ('seller@harborx.demo','buyer@harborx.demo')")).rows;const sellerId=users.find(u=>u.role==='seller').id,buyerId=users.find(u=>u.role==='buyer').id;
  await db.query("INSERT INTO lots(id,code,seller_id,species,grade,weight,actual_weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,closed_at) SELECT gen_random_uuid(),'REPORT-LIMIT-'||n,$1,'Sardine','A',1,1,1,'Galle','2026-12-01T00:00:00Z','closed',$2,1,0,'2026-12-01T00:00:00Z' FROM generate_series(1,10001) n",[sellerId,buyerId]);
  try {const result=await admin.get('/api/reports/analytics/export').query({period:'daily',date:'2026-12-01',search:'REPORT-LIMIT-',type:'auctions'});assert.equal(result.status,400);assert.match(result.body.error,/limit/i);}finally{await db.query("DELETE FROM lots WHERE code LIKE 'REPORT-LIMIT-%'");}
});
