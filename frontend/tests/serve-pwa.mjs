// Browser tests use the real API and built shell with disposable PostgreSQL data.
import { createDatabase } from "../../backend/src/db.js";
import { createApp } from "../../backend/src/app.js";
import { seedDemo } from "../../backend/src/seed.js";
import express from "express";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
process.env.NODE_ENV = "development";
process.env.DEMO_SEED = "true";
const port = Number(process.env.HARBORX_BROWSER_TEST_PORT || 4173);
process.env.CLIENT_ORIGIN = `http://127.0.0.1:${port}`;
const db = await createDatabase({ url: null, memory: true });
await seedDemo(db);
await db.query("INSERT INTO users(id,name,email,password_hash,role,boat_name,phone,verified,verification_status) SELECT $1,'Browser Test Admin','browser-admin@harborx.demo',password_hash,'admin','','',TRUE,'verified' FROM users WHERE email='admin@harborx.demo'", [randomUUID()]);
const app = express();
let workerVersion = 0;
let loseCatchConfirmation = false;
app.post("/__test/update-worker", (req, res) => res.json({ version: ++workerVersion }));
app.post("/__test/lose-catch-confirmation", (req, res) => {
  loseCatchConfirmation = true;
  res.json({ ready: true });
});
app.get("/__test/extension-audit/:lot", async (req, res) => {
  const { rows } = await db.query("SELECT count(*)::int AS count FROM audit_events WHERE lot_id=$1 AND action='Payment deadline extended'", [req.params.lot]);
  res.json(rows[0]);
});
app.post("/__test/payment-fixture", async (req, res) => {
  const { rows: users } = await db.query("SELECT id,role FROM users WHERE email IN ('seller@harborx.demo','buyer@harborx.demo')");
  const id = randomUUID(), code = `TEST-${id.slice(0,8)}`;
  await db.query("INSERT INTO lots(id,code,seller_id,species,grade,weight,actual_weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,commission_rate,closed_at,original_payment_due_at,payment_due_at) VALUES($1,$2,$3,'Yellowfin Tuna','A',100,100,1000,'Galle',NOW(),'closed',$4,100000,5000,5,NOW(),NOW()+INTERVAL '2 hours',NOW()+INTERVAL '2 hours')", [id,code,users.find(u=>u.role==='seller').id,users.find(u=>u.role==='buyer').id]);
  res.json({ id, code });
});
app.get("/__test/financial-audit/:lot", async (req, res) => {
  const { rows } = await db.query("SELECT action,count(*)::int AS count FROM audit_events WHERE lot_id=$1 AND action IN ('Payment recorded','Payment corrected') GROUP BY action", [req.params.lot]);
  res.json(Object.fromEntries(rows.map(row=>[row.action,row.count])));
});
app.post("/__test/monitor-fixture", async (req, res) => {
  if (process.env.PAYMENT_MONITORING_PREVIEW !== "true") return res.sendStatus(404);
  const seller = (await db.query("SELECT id FROM users WHERE email='seller@harborx.demo'")).rows[0].id;
  const suffix = randomUUID().slice(0,8), buyers = [randomUUID(), randomUUID()];
  const names = [`Count ${suffix}`, `Balance ${suffix}`];
  for (const [index,id] of buyers.entries()) await db.query("INSERT INTO users(id,name,email,password_hash,role,verified,verification_status) VALUES($1,$2,$3,'fixture','buyer',TRUE,'verified')",[id,names[index],`${id}@example.invalid`]);
  for (const [index,amount] of [[0,20],[0,20],[1,100]]) await db.query("INSERT INTO lots(id,code,seller_id,species,grade,weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,closed_at,original_payment_due_at,payment_due_at) VALUES($1,$2,$3,'Tuna','A',1,100,'Galle',NOW(),'closed',$4,$5,0,NOW()-INTERVAL '3 hours',NOW()-INTERVAL '1 hour',NOW()-INTERVAL '1 hour')",[randomUUID(),`MON-${randomUUID()}`,seller,buyers[index],amount]);
  res.json({ names });
});
app.post("/__test/historical-fixture", async (req, res) => {
  if (process.env.PAYMENT_MONITORING_PREVIEW !== "true") return res.sendStatus(404);
  const { rows } = await db.query("SELECT id,role FROM users WHERE email IN ('seller@harborx.demo','buyer@harborx.demo','admin@harborx.demo')");
  const id = role => rows.find(user => user.role === role).id;
  const lots = [];
  for (const kind of ['late', 'insufficient']) {
    const lot = randomUUID(), code = `HIST-${lot.slice(0,8)}`;
    await db.query("INSERT INTO lots(id,code,seller_id,species,grade,weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,closed_at,original_payment_due_at,payment_due_at) VALUES($1,$2,$3,'Tuna','A',1,100,'Galle',NOW(),'closed',$4,100,5,NOW()-INTERVAL '5 hours',NOW()-INTERVAL '2 hours',NOW()-($5::interval))", [lot,code,id('seller'),id('buyer'),kind === 'late' ? '2 hours' : '1 hour']);
    if (kind === 'late') await db.query("INSERT INTO payments(id,lot_id,amount,reference,recorded_by,created_at) VALUES($1,$2,100,'LATE-TEST',$3,NOW()-INTERVAL '1 hour')",[randomUUID(),lot,id('admin')]);
    lots.push({id:lot,code,kind});
  }
  res.json({lots});
});
app.use((req, res, next) => {
  if (loseCatchConfirmation && req.method === "POST" && req.path === "/api/lots") {
    loseCatchConfirmation = false;
    const send = res.json;
    res.json = function (body) {
      // Fail only after the real handler has committed and confirmed the lot.
      // A server-side fixture also works with WebKit service-worker requests,
      // which browser page.route() cannot consistently intercept.
      if (res.statusCode < 400 && body.lot) {
        res.status(503);
        return send.call(this, { error: "Test-only lost confirmation after commit. Retry manually." });
      }
      return send.call(this, body);
    };
  }
  next();
});
app.get("/sw.js", async (req, res) => {
  const worker = await readFile(new URL("../dist/sw.js", import.meta.url), "utf8");
  res.set("Cache-Control", "no-cache").type("application/javascript")
    .send(`${worker}\n// Test deployment revision: ${workerVersion}\n`);
});
app.use(createApp(db, { testing: true }));
const server = app.listen(port, "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
  server.close(async () => { await db.close(); process.exit(0); });
});
