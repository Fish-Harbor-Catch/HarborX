import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import jwt from "jsonwebtoken";
import { createDatabase } from "../src/db.js";
import { createApp } from "../src/app.js";
import { seedDemo, DEMO_PASSWORD } from "../src/seed.js";
let db, app, admin, seller, buyer, buyer2;
const login = async (email) => {
  const a = request.agent(app);
  const r = await a
    .post("/api/auth/login")
    .send({ email, password: DEMO_PASSWORD });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return a;
};
const catchData = () => ({
  species: "Yellowfin Tuna",
  grade: "A",
  weight: 100,
  base_price: 1000,
  min_increment: 50,
  harbor: "Dikkowita",
  boat_name: "Test Boat 001",
  arrival_at: new Date(Date.now() + 3600000).toISOString(),
  notes: "Automated workflow test",
  image_key: "tuna",
});
async function freshLot() {
  const r = await seller.post("/api/lots").send(catchData());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.lot;
}
async function liveLot() {
  const l = await freshLot();
  assert.equal(
    (await admin.post(`/api/lots/${l.id}/publish`).send({})).status,
    200,
  );
  assert.equal(
    (await admin.post(`/api/lots/${l.id}/start-round`).send({ minutes: 10 }))
      .status,
    200,
  );
  return l;
}
before(async () => {
  db = await createDatabase({ url: null, memory: true });
  await seedDemo(db);
  app = createApp(db, {
    testing: true,
    monitoringPreview: "true",
    secret: "test-secret-only-not-used-by-server",
  });
  admin = await login("admin@harborx.demo");
  seller = await login("seller@harborx.demo");
  buyer = await login("buyer@harborx.demo");
  buyer2 = await login("buyer2@harborx.demo");
});
after(async () => {
  await db?.close();
});
test("monitoring preview is disabled by default without breaking payment history", async () => {
  const guarded = createApp(db, { testing: true, monitoringPreview: undefined, secret: "isolated-test-secret" });
  const agent = request.agent(guarded);
  assert.equal((await agent.post("/api/auth/login").send({ email: "admin@harborx.demo", password: DEMO_PASSWORD })).status, 200);
  assert.equal((await agent.get("/api/admin/payment-monitoring")).status, 404);
  assert.equal((await agent.get("/api/payments")).status, 200);
  const lot = await freshLot();
  const history = await agent.get(`/api/lots/${lot.id}/payments`);
  assert.equal(history.status, 200);
  assert.equal(Object.hasOwn(history.body, "historical"), false);
});
test("invalid monitoring configuration fails closed and roles remain enforced", async () => {
  const guarded = createApp(db, { testing: true, monitoringPreview: "invalid", secret: "isolated-test-secret" });
  const agent = request.agent(guarded);
  await agent.post("/api/auth/login").send({ email: "admin@harborx.demo", password: DEMO_PASSWORD });
  assert.equal((await agent.get("/api/admin/payment-monitoring")).status, 404);
  assert.equal((await buyer.get("/api/admin/payment-monitoring")).status, 403);
  assert.equal((await seller.get("/api/admin/payment-monitoring")).status, 403);
  assert.equal((await admin.get("/api/admin/payment-monitoring")).status, 200);
});
test("monitoring preview requires explicit non-production configuration", async () => {
  const previous = process.env.NODE_ENV;
  try {
    for (const [environment, value, enabled] of [["development", "false", false], ["development", "invalid", false], ["development", "true", true], ["test", "true", true], ["production", "true", false]]) {
      process.env.NODE_ENV = environment;
      const instance = createApp(db, { monitoringPreview: value, secret: "test-only-preview-key" });
      assert.equal((await request(instance).get("/api/health")).body.payment_monitoring_preview, enabled, `${environment}: ${value}`);
      if (environment === "production") {
        const login = await request(instance).post("/api/auth/login").send({ email: "admin@harborx.demo", password: DEMO_PASSWORD });
        assert.equal(login.status, 200);
        const cookie = login.headers["set-cookie"][0].split(";")[0];
        assert.equal((await request(instance).get("/api/admin/payment-monitoring").set("Cookie", cookie)).status, 404);
      }
    }
  } finally { if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous; }
});
async function correctionFixture(amounts) {
  const l = await liveLot();
  for (const [agent, path, body] of [[buyer, "bids", { amount: 1000, request_key: randomUUID() }], [admin, "arrival", { actual_weight: 100 }], [admin, "end-round", {}], [admin, "close", {}]]) {
    const r = await agent.post(`/api/lots/${l.id}/${path}`).send(body);
    assert.ok([200, 201].includes(r.status), `${path}: ${r.status}`);
  }
  const payments = [];
  for (const amount of amounts) {
    const r = await admin.post(`/api/lots/${l.id}/payments`).send({ amount, reference: randomUUID(), method: "cash", request_key: randomUUID() });
    assert.equal(r.status, 201); payments.push(r.body.payment);
  }
  return { id: l.id, payments, path: `/api/lots/${l.id}/payments` };
}
const correctionBody = (corrected_amount) => ({ corrected_amount, reason: "Correct receipt", request_key: randomUUID() });
test("concurrent payment and correction cannot overpay invoice", async () => {
  const f = await correctionFixture([60000]);
  const responses = await Promise.all([admin.post(f.path).send({ amount: 40000, reference: "PAYMENT", request_key: randomUUID() }), admin.post(`${f.path}/${f.payments[0].id}/corrections`).send(correctionBody(80000))]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409]);
  const h = (await admin.get(f.path)).body;
  assert.ok(Number(h.paid_amount) <= 100000); assert.ok(h.balance >= 0);
  assert.equal(h.payments.length + h.corrections.length, 2);
  const lot = (await admin.get(`/api/lots/${f.id}`)).body.lot;
  assert.equal(lot.payment_status, Number(h.paid_amount) === 100000 ? "Paid" : "Partially Paid");
});
test("concurrent corrections preserve original payments and prevent overpayment", async () => {
  const f = await correctionFixture([30000, 30000]);
  const results = await Promise.all(f.payments.map((p) => admin.post(`${f.path}/${p.id}/corrections`).send(correctionBody(60000))));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const history = (await admin.get(f.path)).body;
  assert.equal(Number(history.paid_amount), 90000); assert.equal(history.corrections.length, 1);
  assert.deepEqual(history.payments.map((p) => Number(p.amount)).sort(), [30000, 30000]);
  assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment corrected'", [f.id])).rows[0].n), 1);
});
test("concurrent identical correction retries are idempotent", async () => {
  const f = await correctionFixture([60000]), path = `${f.path}/${f.payments[0].id}/corrections`, body = correctionBody(45000);
  const responses = await Promise.all([admin.post(path).send(body), admin.post(path).send(body)]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 201]);
  assert.equal(responses[0].body.correction.id, responses[1].body.correction.id);
  assert.equal((await admin.post(path).send({ ...body, reason: "Different reason" })).status, 409);
  const h = (await admin.get(f.path)).body;
  assert.equal(h.corrections.length, 1); assert.equal(Number(h.paid_amount), 45000);
  assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment corrected'", [f.id])).rows[0].n), 1);
});
test("correction audit failure rolls back financial mutation", async () => {
  const f = await correctionFixture([60000]);
  await db.query(`ALTER TABLE audit_events ADD CONSTRAINT test_reject_correction CHECK (action <> 'Payment corrected' OR lot_id <> '${f.id}'::uuid)`);
  try {
    assert.equal((await admin.post(`${f.path}/${f.payments[0].id}/corrections`).send(correctionBody(45000))).status, 500);
    const h = (await admin.get(f.path)).body;
    assert.equal(h.corrections.length, 0); assert.equal(Number(h.paid_amount), 60000); assert.equal(h.balance, 40000);
    assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment corrected'", [f.id])).rows[0].n), 0);
  } finally { await db.query("ALTER TABLE audit_events DROP CONSTRAINT test_reject_correction"); }
});
test("correction and reversal preserve audit actor amounts and chronological history", async () => {
  const f = await correctionFixture([60000]), path = `${f.path}/${f.payments[0].id}/corrections`;
  assert.equal((await admin.post(path).send(correctionBody(45000))).status, 201);
  assert.equal((await admin.post(path).send({ ...correctionBody(0), reason: "Reverse receipt" })).status, 201);
  const h = (await admin.get(f.path)).body;
  assert.deepEqual(h.corrections.map((c) => [Number(c.previous_amount), Number(c.corrected_amount)]), [[60000, 45000], [45000, 0]]);
  assert.equal(Number(h.payments[0].amount), 60000);
  const actor = (await admin.get("/api/auth/me")).body.user.id;
  const events = (await db.query("SELECT * FROM audit_events WHERE lot_id=$1 AND action='Payment corrected' ORDER BY created_at,id", [f.id])).rows;
  assert.equal(events.length, 2);
  for (const event of events) { assert.equal(event.actor_id, actor); assert.equal(event.lot_id, f.id); assert.ok(event.created_at); assert.ok(event.detail.includes(f.payments[0].id)); }
  assert.ok(events.some((e) => /60000.*45000/.test(e.detail) && e.detail.includes("Correct receipt")));
  assert.ok(events.some((e) => /45000.*0\.00/.test(e.detail) && e.detail.includes("Reverse receipt")));
});
test("correction authorization and lot ownership prevent mutations", async () => {
  const f = await correctionFixture([60000]), other = await correctionFixture([]), body = correctionBody(45000), path = `${f.path}/${f.payments[0].id}/corrections`;
  assert.equal((await buyer.post(path).send(body)).status, 403);
  assert.equal((await seller.post(path).send(body)).status, 403);
  assert.equal((await request(app).post(path).send(body)).status, 401);
  assert.equal((await admin.post(`${other.path}/${f.payments[0].id}/corrections`).send(body)).status, 404);
  assert.equal((await admin.get(f.path)).body.corrections.length, 0);
  assert.equal((await admin.post(path).send(body)).status, 201);
});
async function closeFractionalSale(rate) {
  assert.equal((await admin.patch("/api/settings/commission").send({ rate })).status, 200);
  const created = await seller.post("/api/lots").send({ ...catchData(), weight: 3.33, base_price: 1234.56 });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.lot.id;
  for (const [agent, path, body] of [
    [admin, "publish", {}], [admin, "start-round", { minutes: 10 }],
    [buyer, "bids", { amount: 1234.56, request_key: randomUUID() }],
    [admin, "arrival", { actual_weight: 3.33 }], [admin, "end-round", {}], [admin, "close", {}],
  ]) {
    const response = await agent.post(`/api/lots/${id}/${path}`).send(body);
    assert.ok([200, 201].includes(response.status), `${path}: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return id;
}
test("admin deadline extensions are authorized audited idempotent and preserve original", async () => {
  const id = await closeFractionalSale(5), path = `/api/lots/${id}/payment-deadline`;
  const before = (await admin.get(`/api/lots/${id}`)).body.lot;
  const body = { payment_deadline: new Date(Date.now() + 4 * 3600000).toISOString(), reason: "Approved extension", request_key: randomUUID() };
  assert.equal((await buyer.patch(path).send(body)).status, 403);
  assert.equal((await seller.patch(path).send(body)).status, 403);
  assert.equal((await request(app).patch(path).send(body)).status, 401);
  assert.equal((await admin.patch(path).send({ ...body, reason: "" })).status, 400);
  assert.equal((await admin.patch(path).send({ ...body, payment_deadline: "invalid" })).status, 400);
  assert.equal((await admin.patch(path).send({ ...body, payment_deadline: before.payment_due_at })).status, 409);
  const first = await admin.patch(path).send(body);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const retry = await admin.patch(path).send(body);
  assert.equal(retry.status, 200); assert.equal(retry.body.extension.id, first.body.extension.id);
  assert.equal((await admin.patch(path).send({ ...body, reason: "Different reason" })).status, 409);
  const after = (await admin.get(`/api/lots/${id}`)).body.lot;
  assert.equal(new Date(after.original_payment_due_at).getTime(), new Date(before.original_payment_due_at).getTime());
  assert.equal(new Date(after.payment_due_at).getTime(), new Date(body.payment_deadline).getTime());
  const history = (await admin.get(`/api/lots/${id}/payments`)).body.extensions;
  assert.equal(history.length, 1); assert.equal(new Date(history[0].previous_deadline).getTime(), new Date(before.payment_due_at).getTime());
  const events = (await db.query("SELECT actor_id FROM audit_events WHERE lot_id=$1 AND action='Payment deadline extended'", [id])).rows;
  assert.equal(events.length, 1); assert.equal(events[0].actor_id, (await admin.get("/api/auth/me")).body.user.id);
});
test("payment history reconstructs valid correction and extension fields", async () => {
  const f = await correctionFixture([60000]);
  const correction = await admin.post(`${f.path}/${f.payments[0].id}/corrections`).send(correctionBody(45000));
  assert.equal(correction.status, 201);
  const extension = await admin.patch(`/api/lots/${f.id}/payment-deadline`).send({ payment_deadline: new Date(Date.now() + 4 * 3600000).toISOString(), reason: "Approved extension", request_key: randomUUID() });
  assert.equal(extension.status, 201);
  const first = (await admin.get(f.path)).body, second = (await admin.get(f.path)).body;
  assert.equal(first.historical.historical_evidence, "buyer_attribution_unknown");
  assert.deepEqual(first.historical, second.historical);
  assert.equal(first.corrections.length, 1); assert.equal(first.extensions.length, 1);
});
test("repeated payment history and monitoring reads preserve financial and account records", async () => {
  const f = await correctionFixture([60000]);
  assert.equal((await admin.post(`${f.path}/${f.payments[0].id}/corrections`).send(correctionBody(45000))).status, 201);
  const snapshot = async () => {
    const result = {};
    for (const table of ["payments", "payment_corrections", "payment_deadline_extensions", "audit_events", "lots", "users", "auth_sessions"]) result[table] = (await db.query(`SELECT * FROM ${table} ORDER BY 1`)).rows;
    return result;
  };
  const before = await snapshot();
  for (let i = 0; i < 2; i++) { assert.equal((await admin.get(f.path)).status, 200); assert.equal((await admin.get("/api/admin/payment-monitoring")).status, 200); }
  assert.deepEqual(await snapshot(), before);
});
test("late deadline extension restores current pending status while preserving deadline evidence", async () => {
  const id = await closeFractionalSale(5);
  await db.query("UPDATE lots SET payment_due_at=NOW() - INTERVAL '1 hour' WHERE id=$1", [id]);
  const before = (await admin.get(`/api/lots/${id}`)).body.lot;
  assert.equal(before.payment_status, "Overdue");
  const result = await admin.patch(`/api/lots/${id}/payment-deadline`).send({
    payment_deadline: new Date(Date.now() + 4 * 3600000).toISOString(),
    reason: "Approved extension", request_key: randomUUID(),
  });
  assert.equal(result.status, 201);
  const after = (await admin.get(`/api/lots/${id}`)).body.lot;
  assert.equal(after.payment_status, "Pending");
  assert.equal(new Date(after.original_payment_due_at).getTime(), new Date(before.original_payment_due_at).getTime());
  assert.equal(new Date(result.body.extension.previous_deadline).getTime(), new Date(before.payment_due_at).getTime());
});
test("financial rounding persists fractional sale and commission", async () => {
  const id = await closeFractionalSale(5);
  const lot = (await admin.get(`/api/lots/${id}`)).body.lot;
  const stored = (await db.query("SELECT final_price,commission,commission_rate FROM lots WHERE id=$1", [id])).rows[0];
  assert.equal(Number(stored.final_price), 4111.08);
  assert.equal(Number(stored.commission), 205.55);
  assert.equal(Number(stored.commission_rate), 5);
  assert.equal(Number(lot.seller_net), 3905.53);
  const history = (await admin.get(`/api/lots/${id}/payments`)).body;
  assert.equal(Number(history.gross_sale), 4111.08);
  assert.equal(Number(history.commission), 205.55);
  assert.equal(Number(history.seller_net), 3905.53);
});
test("sold auction deadline is two hours after actual closure and remains stable", async () => {
  const id = await closeFractionalSale(5);
  const initial = (await db.query("SELECT closed_at,payment_due_at,original_payment_due_at FROM lots WHERE id=$1", [id])).rows[0];
  assert.equal(new Date(initial.payment_due_at) - new Date(initial.closed_at), 7200000);
  assert.equal(new Date(initial.original_payment_due_at).getTime(), new Date(initial.payment_due_at).getTime());
  assert.equal((await admin.post(`/api/lots/${id}/close`).send({})).status, 409);
  assert.equal((await admin.post(`/api/lots/${id}/payments`).send({ amount: 1, reference: "TEST" })).status, 201);
  const later = (await db.query("SELECT payment_due_at FROM lots WHERE id=$1", [id])).rows[0];
  assert.equal(new Date(later.payment_due_at).getTime(), new Date(initial.payment_due_at).getTime());
});
test("zero percent commission preserves gross buyer obligation", async () => {
  const id = await closeFractionalSale(0);
  const lot = (await admin.get(`/api/lots/${id}`)).body.lot;
  assert.equal(Number(lot.commission), 0);
  assert.equal(Number(lot.seller_net), 4111.08);
  assert.equal(Number(lot.balance), 4111.08);
});
test("unknown payment deadline does not classify an unpaid invoice as overdue", async () => {
  const id = await closeFractionalSale(5);
  await db.query("UPDATE lots SET payment_due_at=NULL WHERE id=$1", [id]);
  const lot = (await admin.get(`/api/lots/${id}`)).body.lot;
  assert.equal(lot.payment_status, "Pending");
  assert.equal(Number(lot.balance), 4111.08);
});
test("payment monitoring is admin-only and reports recorded overdue without asserting buyer fault", async () => {
  const id = await closeFractionalSale(5);
  await db.query("UPDATE lots SET closed_at=NOW() - INTERVAL '3 hours', original_payment_due_at=NOW() - INTERVAL '1 hour', payment_due_at=NOW() - INTERVAL '1 hour' WHERE id=$1", [id]);
  assert.equal((await buyer.get("/api/admin/payment-monitoring")).status, 403);
  assert.equal((await seller.get("/api/admin/payment-monitoring")).status, 403);
  assert.equal((await request(app).get("/api/admin/payment-monitoring")).status, 401);
  const response = await admin.get("/api/admin/payment-monitoring");
  assert.equal(response.status, 200);
  const buyerId = (await buyer.get("/api/auth/me")).body.user.id;
  const entry = response.body.buyers.find((b) => b.buyer_id === buyerId);
  assert.ok(entry); assert.ok(entry.recorded_overdue_invoice_count >= 1); assert.equal(entry.confirmed_repeat_late_payer, null);
});
test("monitoring counts distinct overdue invoices separately by buyer with exact balances", async () => {
  const sellerId = (await seller.get("/api/auth/me")).body.user.id;
  const ids = [randomUUID(), randomUUID()];
  for (const [index, id] of ids.entries()) await db.query("INSERT INTO users(id,name,email,password_hash,role,verified,verification_status) VALUES($1,$2,$3,'test','buyer',TRUE,'verified')", [id, `Monitor ${index}`, `${id}@example.invalid`]);
  const addLot = async (winner, code) => {
    const id = randomUUID();
    await db.query(`INSERT INTO lots(id,code,seller_id,species,grade,weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,closed_at,original_payment_due_at,payment_due_at) VALUES($1,$2,$3,'Tuna','A',1,100,'Galle',NOW(),'closed',$4,100.05,5,NOW()-INTERVAL '3 hours',NOW()-INTERVAL '1 hour',NOW()-INTERVAL '1 hour')`, [id, code, sellerId, winner]);
    return id;
  };
  await addLot(ids[0], `M-${randomUUID()}`);
  let response = (await admin.get("/api/admin/payment-monitoring")).body;
  let one = response.buyers.find((b) => b.buyer_id === ids[0]);
  assert.equal(one.recorded_overdue_invoice_count, 1); assert.equal(one.repeated_recorded_overdue, false); assert.equal(one.current_overdue_outstanding, "100.05");
  await addLot(ids[0], `M-${randomUUID()}`); await addLot(ids[1], `M-${randomUUID()}`);
  response = (await admin.get("/api/admin/payment-monitoring")).body;
  one = response.buyers.find((b) => b.buyer_id === ids[0]);
  const two = response.buyers.find((b) => b.buyer_id === ids[1]);
  assert.equal(one.recorded_overdue_invoice_count, 2); assert.equal(one.repeated_recorded_overdue, true); assert.equal(one.current_overdue_outstanding, "200.10");
  assert.equal(two.recorded_overdue_invoice_count, 1); assert.equal(two.repeated_recorded_overdue, false); assert.equal(two.confirmed_repeat_late_payer, null);
});
test("payment status follows database deadline and effective payments", async () => {
  const id = await closeFractionalSale(5), path = `/api/lots/${id}/payments`;
  assert.equal((await admin.get(`/api/lots/${id}`)).body.lot.payment_status, "Pending");
  assert.equal((await admin.post(path).send({ amount: 1, reference: "PARTIAL" })).status, 201);
  assert.equal((await admin.get(`/api/lots/${id}`)).body.lot.payment_status, "Partially Paid");
  await db.query("UPDATE lots SET payment_due_at=NOW() - INTERVAL '1 second' WHERE id=$1", [id]);
  assert.equal((await admin.get(`/api/lots/${id}`)).body.lot.payment_status, "Overdue");
  assert.equal((await admin.post(path).send({ amount: 4110.08, reference: "FINAL" })).status, 201);
  assert.equal((await admin.get(`/api/lots/${id}`)).body.lot.payment_status, "Paid");
});
test("one hundred percent commission preserves gross buyer obligation", async () => {
  const id = await closeFractionalSale(100);
  const lot = (await admin.get(`/api/lots/${id}`)).body.lot;
  assert.equal(Number(lot.commission), 4111.08);
  assert.equal(Number(lot.seller_net), 0);
  assert.equal(Number(lot.balance), 4111.08);
});
test("commission changes apply to new closures without rewriting previous sales", async () => {
  const first = await closeFractionalSale(5);
  const second = await closeFractionalSale(8);
  const a = (await admin.get(`/api/lots/${first}`)).body.lot;
  const b = (await admin.get(`/api/lots/${second}`)).body.lot;
  assert.equal(Number(a.commission_rate), 5); assert.equal(Number(a.commission), 205.55); assert.equal(Number(a.seller_net), 3905.53);
  assert.equal(Number(b.commission_rate), 8); assert.equal(Number(b.commission), 328.89); assert.equal(Number(b.seller_net), 3782.19);
});
test("fractional invoice settles exactly without residual or overpayment", async () => {
  const id = await closeFractionalSale(5), path = `/api/lots/${id}/payments`;
  assert.equal((await admin.post(path).send({ amount: 1000.01, reference: "PARTIAL" })).status, 201);
  assert.equal((await admin.get(`/api/lots/${id}`)).body.lot.balance, 3111.07);
  assert.equal((await admin.post(path).send({ amount: 3111.08, reference: "EXCESS" })).status, 409);
  assert.equal((await admin.post(path).send({ amount: 3111.07, reference: "FINAL" })).status, 201);
  const lot = (await admin.get(`/api/lots/${id}`)).body.lot;
  assert.equal(lot.balance, 0); assert.equal(lot.payment_status, "Paid");
});
test("invalid and unauthorized commission updates preserve the configured rate", async () => {
  assert.equal((await admin.patch("/api/settings/commission").send({ rate: 5 })).status, 200);
  for (const rate of [-1, 100.01, 1.234, "invalid", null]) assert.equal((await admin.patch("/api/settings/commission").send({ rate })).status, 400);
  assert.equal((await buyer.patch("/api/settings/commission").send({ rate: 9 })).status, 403);
  assert.equal((await admin.get("/api/health")).body.commission_rate, 5);
});
test("commission settings are validated, authorized, audited and persisted", async () => {
  const original = await admin.get("/api/health");
  const historical = await db.query("SELECT id, commission_rate, commission FROM lots WHERE status='closed' ORDER BY id");
  assert.equal((await buyer.patch("/api/settings/commission").send({ rate: 7 })).status, 403);
  for (const rate of [-1, 100.01, 1.234, "5", null]) {
    assert.equal((await admin.patch("/api/settings/commission").send({ rate })).status, 400);
  }
  assert.equal((await admin.patch("/api/settings/commission").send({ rate: 7.25 })).status, 200);
  assert.equal((await admin.get("/api/health")).body.commission_rate, 7.25);
  assert.equal(Number((await db.query("SELECT commission_rate FROM harbor_settings WHERE id=1")).rows[0].commission_rate), 7.25);
  assert.deepEqual((await db.query("SELECT id, commission_rate, commission FROM lots WHERE status='closed' ORDER BY id")).rows, historical.rows);
  const events = await db.query("SELECT actor_id, detail, created_at FROM audit_events WHERE action='Commission rate changed'");
  assert.ok(events.rows.some((event) => event.actor_id && event.created_at && event.detail.includes("7.25")));
  assert.equal((await admin.patch("/api/settings/commission").send({ rate: original.body.commission_rate })).status, 200);
});
test("admin login rejects wrong passwords and retains a protected cookie session", async () => {
  const agent = request.agent(app);
  const rejected = await agent.post("/api/auth/login").send({
    email: "admin@harborx.demo",
    password: "incorrect-test-password",
  });
  assert.equal(rejected.status, 401);
  assert.equal(rejected.headers["set-cookie"], undefined);
  assert.equal((await agent.get("/api/auth/me")).status, 401);
  const accepted = await agent.post("/api/auth/login").send({
    email: "admin@harborx.demo",
    password: DEMO_PASSWORD,
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.user.role, "admin");
  assert.equal(accepted.body.user.password_hash, undefined);
  const cookie = accepted.headers["set-cookie"][0];
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  assert.match(cookie, /Max-Age=43200/i);
  assert.equal(
    (await agent.get("/api/auth/me")).body.user.id,
    accepted.body.user.id,
  );
  assert.equal((await agent.get("/api/users")).status, 200);
});
test("password changes and logout revoke sessions server-side", async () => {
  const credentials = { name: "Session Buyer", email: "sessions@example.com", password: "OriginalPassword123!", role: "buyer" };
  const first = await request(app).post("/api/auth/register").send(credentials);
  assert.equal(first.status, 201);
  const cookie1 = first.headers["set-cookie"][0].split(";")[0];
  const login2 = await request(app).post("/api/auth/login").send(credentials);
  const cookie2 = login2.headers["set-cookie"][0].split(";")[0];
  const patch = (cookie, body) => request(app).patch("/api/auth/password").set("Cookie", cookie).send(body);
  assert.equal((await request(app).patch("/api/auth/password").send({})).status, 401);
  assert.equal((await patch(cookie1, { current_password: "wrong", new_password: "ReplacementPassword123!" })).status, 403);
  assert.equal((await patch(cookie1, { current_password: credentials.password, new_password: "short" })).status, 400);
  assert.equal((await patch(cookie1, { current_password: credentials.password, new_password: credentials.password })).status, 400);
  const changed = await patch(cookie1, { current_password: credentials.password, new_password: "ReplacementPassword123!" });
  assert.equal(changed.status, 200);
  const replacement = changed.headers["set-cookie"][0].split(";")[0];
  for (const cookie of [cookie1, cookie2]) assert.equal((await request(app).get("/api/auth/me").set("Cookie", cookie)).status, 401);
  assert.equal((await request(app).post("/api/auth/login").send(credentials)).status, 401);
  const fresh = await request(app).post("/api/auth/login").send({ ...credentials, password: "ReplacementPassword123!" });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.user.password_hash, undefined);
  assert.equal((await request(app).post("/api/auth/logout").set("Cookie", replacement).send({})).status, 200);
  assert.equal((await request(app).get("/api/auth/me").set("Cookie", replacement)).status, 401);
  const expired = jwt.sign({ sub: first.body.user.id, sid: randomUUID() }, "test-secret-only-not-used-by-server", { expiresIn: -1 });
  const legacy = jwt.sign({ sub: first.body.user.id }, "test-secret-only-not-used-by-server", { expiresIn: "1h" });
  for (const token of [expired, legacy, "invalid"]) assert.equal((await request(app).get("/api/auth/me").set("Cookie", `harborx_session=${token}`)).status, 401);
  const freshCookie = fresh.headers["set-cookie"][0].split(";")[0];
  await db.query("UPDATE users SET active=FALSE WHERE id=$1", [first.body.user.id]);
  assert.equal((await request(app).get("/api/auth/me").set("Cookie", freshCookie)).status, 401);
});
test("development supports local HTTP while production retains HTTPS upgrade policy", async () => {
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "development";
    const development = createApp(db, { testing: true });
    const local = await request(development).get("/api/health");
    assert.equal(local.status, 200);
    assert.ok(
      !local.headers["content-security-policy"].includes(
        "upgrade-insecure-requests",
      ),
    );
    process.env.NODE_ENV = "production";
    const production = createApp(db, { testing: true });
    const deployed = await request(production).get("/api/health");
    assert.ok(
      deployed.headers["content-security-policy"].includes(
        "upgrade-insecure-requests",
      ),
    );
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});
test("private routes require login and registration cannot create administrators", async () => {
  assert.equal((await request(app).get("/api/lots")).status, 401);
  assert.equal(
    (
      await request(app).post("/api/auth/register").send({
        name: "Fake Admin",
        email: "fake@example.com",
        password: "VeryLongPassword123!",
        role: "admin",
      })
    ).status,
    400,
  );
  assert.equal((await buyer.get("/api/users")).status, 403);
  assert.equal((await buyer.get("/api/reports/export")).status, 403);
});
test("registration validates email uniqueness, passwords and buyer verification", async () => {
  const a = request.agent(app);
  const payload = {
    name: "New Buyer",
    email: "new@example.com",
    password: "LongPassword123!",
    role: "buyer",
  };
  const r = await a.post("/api/auth/register").send(payload);
  assert.equal(r.status, 201);
  assert.equal(r.body.user.verified, false);
  assert.equal(r.body.user.verification_status, "pending");
  assert.equal(r.body.user.password_hash, undefined);
  const l = await liveLot();
  assert.equal(
    (
      await a
        .post(`/api/lots/${l.id}/bids`)
        .send({ amount: 1000, request_key: randomUUID() })
    ).status,
    403,
  );
  assert.equal(
    (await request(app).post("/api/auth/register").send(payload)).status,
    409,
  );
  assert.equal(
    (await admin.patch(`/api/users/${r.body.user.id}`).send({ verified: true }))
      .status,
    200,
  );
  assert.equal(
    (
      await a
        .post(`/api/lots/${l.id}/bids`)
        .send({ amount: 1000, request_key: randomUUID() })
    ).status,
    201,
  );
});
test("buyer verification transitions preserve the legacy verified API and restrict bidding", async () => {
  const agent = request.agent(app);
  const registration = await agent.post("/api/auth/register").send({
    name: "Transition Buyer",
    email: "transition@example.com",
    password: "LongPassword123!",
    role: "buyer",
  });
  assert.equal(registration.status, 201);
  const id = registration.body.user.id;
  const lot = await liveLot();
  const bid = () => agent.post(`/api/lots/${lot.id}/bids`).send({
    amount: 1000,
    request_key: randomUUID(),
  });
  assert.equal((await bid()).status, 403);
  assert.equal(
    (await admin.patch(`/api/users/${id}`).send({ verification_status: "rejected" })).status,
    200,
  );
  assert.equal((await bid()).status, 403);
  assert.equal(
    (await admin.patch(`/api/users/${id}`).send({ verified: true })).status,
    200,
  );
  assert.equal((await bid()).status, 201);
  assert.equal(
    (await admin.patch(`/api/users/${id}`).send({ verified: false })).status,
    200,
  );
  const stored = await db.query(
    "SELECT verified,verification_status FROM users WHERE id=$1", [id],
  );
  assert.deepEqual(stored.rows[0], { verified: false, verification_status: "pending" });
  assert.equal((await bid()).status, 403);
});
test("only admins can change valid buyer verification statuses", async () => {
  const users = await admin.get("/api/users");
  const target = users.body.users.find((u) => u.email === "buyer@harborx.demo");
  assert.equal(
    (await buyer.patch(`/api/users/${target.id}`).send({ verification_status: "rejected" })).status,
    403,
  );
  assert.equal(
    (await admin.patch(`/api/users/${target.id}`).send({ verification_status: "invalid" })).status,
    400,
  );
  assert.equal(
    (await admin.patch(`/api/users/${target.id}`).send({ verified: true, verification_status: "verified" })).status,
    400,
  );
});
test("new sellers need admin approval to submit or edit catches", async () => {
  const applicant = request.agent(app);
  const registration = await applicant.post("/api/auth/register").send({
    name: "Seller Applicant",
    email: "seller-applicant@example.test",
    password: "test-only-password-123",
    role: "seller",
  }).expect(201);
  assert.equal(registration.body.user.verification_status, "pending");
  const userPath = `/api/users/${registration.body.user.id}`;
  await applicant.patch(userPath).send({ verification_status: "verified" }).expect(403);
  await applicant.post("/api/lots").send(catchData()).expect(403);
  await admin.patch(userPath).send({ verification_status: "verified" }).expect(200);
  const created = await applicant.post("/api/lots").send(catchData()).expect(201);
  await admin.patch(userPath).send({ verification_status: "rejected" }).expect(200);
  await applicant.patch(`/api/lots/${created.body.lot.id}`).send(catchData()).expect(403);
  await applicant.post("/api/lots").send(catchData()).expect(403);
});
test("auction operations require the active designated officer", async () => {
  const officer = (await admin.get("/api/auth/me")).body.user;
  assert.equal(officer.auction_operator, true);
  const id = randomUUID();
  await db.query("INSERT INTO users(id,name,email,password_hash,role,verified,verification_status) SELECT $1,'Other Admin','other-admin@example.com',password_hash,'admin',TRUE,'verified' FROM users WHERE id=$2", [id, officer.id]);
  const ordinary = await login("other-admin@example.com");
  const lot = await freshLot();
  for (const action of ["publish", "start-round", "end-round", "arrival", "close", "cancel"]) {
    for (const agent of [ordinary, buyer, seller]) {
      if (action === "cancel" && agent === seller) continue;
      const result = await agent.post(`/api/lots/${lot.id}/${action}`).send({ reason: "Testing restriction", actual_weight: 100 });
      assert.equal(result.status, 403, `${action}: ${result.status}`);
    }
  }
  assert.equal((await ordinary.get("/api/users")).status, 200);
  assert.equal((await ordinary.get("/api/reports")).status, 200);
  assert.equal((await ordinary.patch(`/api/users/${id}`).send({ auction_operator: true })).status, 400);
  await assert.rejects(db.query("UPDATE users SET auction_operator=TRUE WHERE id=$1", [id]));
  await db.query("UPDATE users SET active=FALSE WHERE id=$1", [officer.id]);
  assert.equal((await admin.post(`/api/lots/${lot.id}/publish`).send({})).status, 401);
  await db.query("UPDATE users SET active=TRUE WHERE id=$1", [officer.id]);
  assert.equal((await admin.post(`/api/lots/${lot.id}/publish`).send({})).status, 200);
});
test("offline catch retry is idempotent and pending catches remain private", async () => {
  const data = { ...catchData(), client_id: randomUUID() };
  const a = await seller.post("/api/lots").send(data),
    b = await seller.post("/api/lots").send(data);
  assert.equal(a.status, 201);
  assert.equal(b.status, 200);
  assert.equal(a.body.lot.id, b.body.lot.id);
  assert.equal(b.body.duplicate, true);
  assert.equal((await buyer.get(`/api/lots/${a.body.lot.id}`)).status, 403);
  assert.equal(
    (await seller.post(`/api/lots/${a.body.lot.id}/publish`).send({})).status,
    403,
  );
});
test("only uploaded catch photos are served, with their lot's visibility", async () => {
  const lot = await freshLot();
  const path = `/api/lots/${lot.id}`;
  const photo = {
    mime_type: "image/png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=",
  };
  await seller.get(`${path}/photo`).expect(404);
  await seller
    .patch(path)
    .send({ ...catchData(), photo })
    .expect(200);
  const initial = await seller.get(path).expect(200);
  assert.ok(initial.body.lot.photo_version);
  assert.equal(initial.body.lot.photo, undefined);
  await buyer.get(`${path}/photo`).expect(403);
  await request(app).get(`${path}/photo`).expect(401);
  const uploaded = await seller.get(`${path}/photo`).expect(200);
  assert.equal(uploaded.headers["content-type"], "image/png");
  assert.deepEqual(uploaded.body, Buffer.from(photo.data, "base64"));
  await seller
    .patch(path)
    .send({ ...catchData(), photo: { ...photo, mime_type: "image/jpeg" } })
    .expect(400);
  await seller.patch(path).send(catchData()).expect(200);
  const preserved = await seller.get(path).expect(200);
  assert.equal(
    preserved.body.lot.photo_version,
    initial.body.lot.photo_version,
  );
  await seller
    .patch(path)
    .send({ ...catchData(), photo: null })
    .expect(200);
  await seller.get(`${path}/photo`).expect(404);
  await seller
    .patch(path)
    .send({ ...catchData(), photo })
    .expect(200);
  await admin.post(`${path}/publish`).send({}).expect(200);
  const published = await buyer.get("/api/lots").expect(200);
  assert.ok(
    published.body.lots.find((item) => item.id === lot.id).photo_version,
  );
  await buyer.get(`${path}/photo`).expect(200);
});

test("concurrent equal bids accept exactly one and retrying that bid creates no duplicate", async () => {
  const l = await liveLot();
  const k1 = randomUUID(),
    k2 = randomUUID();
  const results = await Promise.all([
    buyer
      .post(`/api/lots/${l.id}/bids`)
      .send({ amount: 1000, request_key: k1 }),
    buyer2
      .post(`/api/lots/${l.id}/bids`)
      .send({ amount: 1000, request_key: k2 }),
  ]);
  assert.deepEqual(results.map((x) => x.status).sort(), [201, 409]);
  const index = results.findIndex((x) => x.status === 201),
    agent = index === 0 ? buyer : buyer2,
    key = index === 0 ? k1 : k2;
  const repeat = await agent
    .post(`/api/lots/${l.id}/bids`)
    .send({ amount: 1000, request_key: key });
  assert.equal(repeat.status, 200);
  assert.equal(repeat.body.duplicate, true);
  const {
    rows: [n],
  } = await db.query("SELECT COUNT(*)::int AS n FROM bids WHERE lot_id=$1", [
    l.id,
  ]);
  assert.equal(n.n, 1);
  const other = await liveLot();
  assert.equal(
    (
      await agent
        .post(`/api/lots/${other.id}/bids`)
        .send({ amount: 1000, request_key: key })
    ).status,
    409,
  );
});
test("decimal bid increments use exact integer cents", async () => {
  const result = await seller
    .post("/api/lots")
    .send({ ...catchData(), base_price: 0.1, min_increment: 0.2 });
  assert.equal(result.status, 201);
  const id = result.body.lot.id;
  await admin.post(`/api/lots/${id}/publish`).send({});
  await admin.post(`/api/lots/${id}/start-round`).send({ minutes: 10 });
  assert.equal(
    (
      await buyer
        .post(`/api/lots/${id}/bids`)
        .send({ amount: 0.1, request_key: randomUUID() })
    ).status,
    201,
  );
  assert.equal(
    (
      await buyer2
        .post(`/api/lots/${id}/bids`)
        .send({ amount: 0.3, request_key: randomUUID() })
    ).status,
    201,
  );
});

test("minimum increment and round deadline are enforced by server", async () => {
  const l = await liveLot();
  assert.equal(
    (
      await buyer
        .post(`/api/lots/${l.id}/bids`)
        .send({ amount: 999, request_key: randomUUID() })
    ).status,
    409,
  );
  assert.equal(
    (
      await buyer
        .post(`/api/lots/${l.id}/bids`)
        .send({ amount: 1000, request_key: randomUUID() })
    ).status,
    201,
  );
  assert.equal(
    (
      await buyer2
        .post(`/api/lots/${l.id}/bids`)
        .send({ amount: 1049, request_key: randomUUID() })
    ).status,
    409,
  );
  assert.equal(
    (
      await buyer2
        .post(`/api/lots/${l.id}/bids`)
        .send({ amount: 1050, request_key: randomUUID() })
    ).status,
    201,
  );
  await db.query("UPDATE lots SET round_ends_at=$1 WHERE id=$2", [
    new Date(Date.now() - 1000).toISOString(),
    l.id,
  ]);
  assert.equal(
    (
      await buyer
        .post(`/api/lots/${l.id}/bids`)
        .send({ amount: 1100, request_key: randomUUID() })
    ).status,
    409,
  );
});
test("manager alone closes after arrival; weight changes after bids require relisting", async () => {
  const l = await liveLot();
  await buyer
    .post(`/api/lots/${l.id}/bids`)
    .send({ amount: 1000, request_key: randomUUID() });
  assert.equal(
    (await seller.post(`/api/lots/${l.id}/close`).send({})).status,
    403,
  );
  assert.equal(
    (await admin.post(`/api/lots/${l.id}/close`).send({})).status,
    409,
  );
  assert.equal(
    (await admin.post(`/api/lots/${l.id}/arrival`).send({ actual_weight: 90 }))
      .status,
    409,
  );
  assert.equal(
    (await admin.post(`/api/lots/${l.id}/arrival`).send({ actual_weight: 100 }))
      .status,
    200,
  );
  assert.equal(
    (await admin.post(`/api/lots/${l.id}/close`).send({})).status,
    409,
  );
  await admin.post(`/api/lots/${l.id}/end-round`).send({});
  assert.equal(
    (await admin.post(`/api/lots/${l.id}/close`).send({})).status,
    200,
  );
  const result = (await admin.get(`/api/lots/${l.id}`)).body.lot;
  assert.equal(result.status, "closed");
  assert.equal(Number(result.final_price), 100000);
  assert.equal(Number(result.commission), 5000);
  assert.ok(result.winner_id);
  assert.equal(
    (
      await buyer
        .post(`/api/lots/${l.id}/bids`)
        .send({ amount: 2000, request_key: randomUUID() })
    ).status,
    409,
  );
});
test("partial payments, overpayment protection and paid invoices", async () => {
  const l = await liveLot();
  await buyer
    .post(`/api/lots/${l.id}/bids`)
    .send({ amount: 1000, request_key: randomUUID() });
  await admin.post(`/api/lots/${l.id}/arrival`).send({ actual_weight: 100 });
  await admin.post(`/api/lots/${l.id}/end-round`).send({});
  await admin.post(`/api/lots/${l.id}/close`).send({});
  assert.equal(
    (
      await buyer
        .post(`/api/lots/${l.id}/payments`)
        .send({ amount: 10, reference: "test" })
    ).status,
    403,
  );
  assert.equal(
    (
      await admin
        .post(`/api/lots/${l.id}/payments`)
        .send({ amount: 40000, reference: "BANK-001" })
    ).status,
    201,
  );
  let r = (await admin.get(`/api/lots/${l.id}`)).body.lot;
  assert.equal(r.payment_status, "Partially Paid");
  assert.equal(r.balance, 60000);
  assert.equal(
    (
      await admin
        .post(`/api/lots/${l.id}/payments`)
        .send({ amount: 60001, reference: "BANK-002" })
    ).status,
    409,
  );
  assert.equal(
    (
      await admin
        .post(`/api/lots/${l.id}/payments`)
        .send({ amount: 60000, reference: "BANK-002" })
    ).status,
    201,
  );
  r = (await admin.get(`/api/lots/${l.id}`)).body.lot;
  assert.equal(r.payment_status, "Paid");
  assert.equal(r.balance, 0);
});
test("payment methods, idempotency and concurrent settlement", async () => {
  const l = await liveLot();
  await buyer.post(`/api/lots/${l.id}/bids`).send({ amount: 1000, request_key: randomUUID() });
  await admin.post(`/api/lots/${l.id}/arrival`).send({ actual_weight: 100 });
  await admin.post(`/api/lots/${l.id}/end-round`).send({});
  await admin.post(`/api/lots/${l.id}/close`).send({});
  const path = `/api/lots/${l.id}/payments`;
  for (const body of [{ amount: 0, reference: "test" }, { amount: -1, reference: "test" }, { amount: 1, reference: "test", method: "card" }])
    assert.equal((await admin.post(path).send(body)).status, 400);
  assert.equal((await buyer.post(path).send({ amount: 1, reference: "test", method: "cash" })).status, 403);
  const body = { amount: 40000, reference: "CASH-001", method: "cash", request_key: randomUUID() };
  const first = await admin.post(path).send(body);
  assert.equal(first.status, 201);
  const retry = await admin.post(path).send(body);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.payment.id, first.body.payment.id);
  for (const change of [{ amount: 1 }, { reference: "other" }, { method: "bank_transfer" }])
    assert.equal((await admin.post(path).send({ ...body, ...change })).status, 409);
  const responses = await Promise.all([1, 2].map((i) => admin.post(path).send({ amount: 60000, reference: `BANK-${i}`, method: "bank_transfer", request_key: randomUUID() })));
  assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409]);
  const history = (await admin.get(path)).body;
  assert.equal(history.payments.length, 2);
  assert.equal(Number(history.paid_amount), 100000);
  assert.equal(history.balance, 0);
  assert.deepEqual(history.payments.map((p) => p.method).sort(), ["bank_transfer", "cash"]);
  const correctionPath = `${path}/${first.body.payment.id}/corrections`;
  const correction = { corrected_amount: 30000, reason: "Correct receipt amount", request_key: randomUUID() };
  assert.equal((await buyer.post(correctionPath).send(correction)).status, 403);
  assert.equal((await admin.post(correctionPath).send({ ...correction, reason: "" })).status, 400);
  assert.equal((await admin.post(correctionPath).send({ ...correction, corrected_amount: -1 })).status, 400);
  assert.equal((await admin.post(correctionPath).send(correction)).status, 201);
  assert.equal((await admin.post(correctionPath).send(correction)).status, 200);
  assert.equal((await admin.post(correctionPath).send({ ...correction, corrected_amount: 1 })).status, 409);
  assert.equal((await admin.post(correctionPath).send({ ...correction, request_key: randomUUID(), corrected_amount: 50000 })).status, 409);
  assert.equal((await admin.post(correctionPath).send({ ...correction, request_key: randomUUID(), corrected_amount: 0 })).status, 201);
  const corrected = (await admin.get(path)).body;
  assert.equal(Number(corrected.paid_amount), 60000);
  assert.equal(corrected.balance, 40000);
  assert.equal(corrected.corrections.length, 2);
  assert.equal(Number(corrected.payments.find((p) => p.id === first.body.payment.id).amount), 40000);
});
test("at most three bidding rounds, then unsold when no valid bids", async () => {
  const l = await liveLot();
  for (let n = 2; n <= 3; n++) {
    assert.equal(
      (await admin.post(`/api/lots/${l.id}/end-round`).send({})).status,
      200,
    );
    assert.equal(
      (await admin.post(`/api/lots/${l.id}/start-round`).send({ minutes: 5 }))
        .status,
      200,
    );
  }
  await admin.post(`/api/lots/${l.id}/end-round`).send({});
  assert.equal(
    (await admin.post(`/api/lots/${l.id}/start-round`).send({ minutes: 5 }))
      .status,
    409,
  );
  await admin.post(`/api/lots/${l.id}/arrival`).send({ actual_weight: 100 });
  assert.equal(
    (await admin.post(`/api/lots/${l.id}/close`).send({})).status,
    200,
  );
  assert.equal(
    (await admin.get(`/api/lots/${l.id}`)).body.lot.status,
    "unsold",
  );
});
test("cancelled lots preserve bids and audit history, but cannot accept further bids", async () => {
  const l = await liveLot();
  await buyer
    .post(`/api/lots/${l.id}/bids`)
    .send({ amount: 1000, request_key: randomUUID() });
  assert.equal(
    (
      await seller
        .post(`/api/lots/${l.id}/cancel`)
        .send({ reason: "Please withdraw" })
    ).status,
    403,
  );
  assert.equal(
    (
      await admin
        .post(`/api/lots/${l.id}/cancel`)
        .send({ reason: "Inspected catch weight mismatch" })
    ).status,
    200,
  );
  assert.equal(
    (
      await buyer
        .post(`/api/lots/${l.id}/bids`)
        .send({ amount: 1050, request_key: randomUUID() })
    ).status,
    409,
  );
  const r = (await admin.get(`/api/lots/${l.id}`)).body;
  assert.equal(r.bids.length, 1);
  assert.ok(r.events.some((e) => e.action === "Lot cancelled"));
});
test("malformed input, forbidden origins, logout and report access", async () => {
  assert.equal(
    (await seller.post("/api/lots").send({ ...catchData(), weight: -1 }))
      .status,
    400,
  );
  assert.equal((await admin.get("/api/lots/not-a-uuid")).status, 400);
  assert.equal(
    (
      await buyer
        .post("/api/auth/logout")
        .set("Origin", "https://untrusted.example")
        .send({})
    ).status,
    403,
  );
  const exportResult = await admin.get("/api/reports/export");
  assert.equal(exportResult.status, 200);
  assert.ok(exportResult.text.includes("payment_status"));
  const a = await login("buyer@harborx.demo");
  await a.post("/api/auth/logout").send({});
  assert.equal((await a.get("/api/auth/me")).status, 401);
});

test("only the owning seller can edit a catch, and only while it is pending", async () => {
  const l = await freshLot();
  const url = `/api/lots/${l.id}`;

  const edited = await seller.patch(url).send({ ...catchData(), weight: 120 });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(Number(edited.body.lot.weight), 120);

  const otherSeller = request.agent(app);
  const registered = await otherSeller.post("/api/auth/register").send({
    name: "Other Seller",
    email: "other-seller@example.test",
    password: "test-only-password-123",
    role: "seller",
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  await admin.patch(`/api/users/${registered.body.user.id}`).send({ verification_status: "verified" }).expect(200);
  assert.equal((await otherSeller.patch(url).send(catchData())).status, 403);
  assert.equal((await buyer.patch(url).send(catchData())).status, 403);

  assert.equal((await admin.post(`${url}/publish`).send({})).status, 200);
  assert.equal((await seller.patch(url).send(catchData())).status, 409);
});
test("only the manager can reject a pending catch, which stays hidden from buyers", async () => {
  const l = await freshLot();
  const url = `/api/lots/${l.id}`;
  const body = { reason: "Fish quality failed inspection" };

  assert.equal((await seller.post(`${url}/reject`).send(body)).status, 403);
  assert.equal((await admin.post(`${url}/reject`).send({})).status, 400);
  assert.equal((await admin.post(`${url}/reject`).send(body)).status, 200);

  const { lot } = (await seller.get(url)).body;
  assert.equal(lot.status, "rejected");
  assert.equal(lot.cancel_reason, body.reason);
  assert.equal((await buyer.get(url)).status, 403);
  await buyer.get(`${url}/photo`).expect(403);
  const visible = (await buyer.get("/api/lots")).body.lots;
  assert.ok(!visible.some((x) => x.id === l.id));
  assert.equal((await admin.post(`${url}/publish`).send({})).status, 409);
  assert.equal((await admin.post(`${url}/cancel`).send(body)).status, 409);
});
test("invalid catch details are rejected", async () => {
  for (const invalid of [
    { species: "Shark" },
    { harbor: "Other" },
    { weight: 0 },
    { weight: -5 },
    { weight: 50001 },
    { base_price: 0 },
  ]) {
    const r = await seller
      .post("/api/lots")
      .send({ ...catchData(), ...invalid });
    assert.equal(r.status, 400, JSON.stringify(invalid));
  }
});
test("only verified buyers can bid", async () => {
  const l = await liveLot();
  const url = `/api/lots/${l.id}/bids`;
  const bid = () => ({ amount: 1000, request_key: randomUUID() });
  assert.equal((await seller.post(url).send(bid())).status, 403);
  assert.equal((await admin.post(url).send(bid())).status, 403);

  const newBuyer = request.agent(app);
  const registered = await newBuyer.post("/api/auth/register").send({
    name: "New Buyer",
    email: "new-buyer@example.test",
    password: "test-only-password-123",
    role: "buyer",
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  assert.equal((await newBuyer.post(url).send(bid())).status, 403);
});
test("highest bidder across three rounds wins and the result is stored", async () => {
  const l = await liveLot();
  const url = `/api/lots/${l.id}`;
  const place = async (agent, amount) =>
    (
      await agent
        .post(`${url}/bids`)
        .send({ amount, request_key: randomUUID() })
    ).status;
  const endRound = async () =>
    assert.equal((await admin.post(`${url}/end-round`).send({})).status, 200);
  const startRound = async () =>
    assert.equal(
      (await admin.post(`${url}/start-round`).send({ minutes: 5 })).status,
      200,
    );

  assert.equal(await place(buyer, 1000), 201);
  await endRound();
  assert.equal(await place(buyer2, 1050), 409);
  await startRound();
  assert.equal(await place(buyer2, 1050), 201);
  await endRound();
  await startRound();
  assert.equal(await place(buyer, 1100), 201);
  await endRound();

  await admin.post(`${url}/arrival`).send({ actual_weight: 100 });
  assert.equal((await admin.post(`${url}/close`).send({})).status, 200);

  const { lot, bids } = (await admin.get(url)).body;
  const me = (await buyer.get("/api/auth/me")).body.user;
  assert.equal(lot.status, "closed");
  assert.equal(lot.winner_id, me.id);
  assert.equal(Number(lot.highest_bid), 1100);
  assert.equal(Number(lot.final_price), 110000);
  assert.deepEqual(bids.map((b) => b.round).sort(), [1, 2, 3]);
  assert.equal(await place(buyer2, 2000), 409);
});

test("deadline extension audit failure rolls back deadline history and financial state", async () => {
  const f = await correctionFixture([60000]);
  const before = (await admin.get(f.path)).body;
  const body = { payment_deadline: new Date(Date.now() + 4 * 3600000).toISOString(), reason: "Audit rollback check", request_key: randomUUID() };
  await db.query(`ALTER TABLE audit_events ADD CONSTRAINT test_reject_extension CHECK (action <> 'Payment deadline extended' OR lot_id <> '${f.id}'::uuid)`);
  try {
    assert.equal((await admin.patch(`/api/lots/${f.id}/payment-deadline`).send(body)).status, 500);
    const after = (await admin.get(f.path)).body;
    assert.equal(new Date(after.payment_due_at).getTime(), new Date(before.payment_due_at).getTime());
    assert.equal(new Date(after.original_payment_due_at).getTime(), new Date(before.original_payment_due_at).getTime());
    assert.deepEqual(after.extensions, before.extensions); assert.equal(after.paid_amount, before.paid_amount); assert.equal(after.balance, before.balance);
    assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment deadline extended'", [f.id])).rows[0].n), 0);
  } finally { await db.query("ALTER TABLE audit_events DROP CONSTRAINT test_reject_extension"); }
});
test("concurrent identical deadline extensions produce one history and audit record", async () => {
  const f = await correctionFixture([]), path = `/api/lots/${f.id}/payment-deadline`;
  const body = { payment_deadline: new Date(Date.now() + 4 * 3600000).toISOString(), reason: "Concurrent extension", request_key: randomUUID() };
  const responses = await Promise.all([admin.patch(path).send(body), admin.patch(path).send(body)]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 201]);
  assert.equal(responses[0].body.extension.id, responses[1].body.extension.id);
  assert.equal((await admin.get(f.path)).body.extensions.length, 1);
  assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment deadline extended'", [f.id])).rows[0].n), 1);
});
test("concurrent conflicting deadline request keys cannot create duplicate history", async () => {
  const f = await correctionFixture([]), path = `/api/lots/${f.id}/payment-deadline`, key = randomUUID();
  const body = { payment_deadline: new Date(Date.now() + 4 * 3600000).toISOString(), reason: "Concurrent extension", request_key: key };
  const responses = await Promise.all([admin.patch(path).send(body), admin.patch(path).send({ ...body, reason: "Different request" })]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409]);
  assert.equal((await admin.get(f.path)).body.extensions.length, 1);
  assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment deadline extended'", [f.id])).rows[0].n), 1);
});
test("fully paid invoices reject deadline extension without changing financial history", async () => {
  const f = await correctionFixture([100000]); const before = (await admin.get(f.path)).body;
  const result = await admin.patch(`/api/lots/${f.id}/payment-deadline`).send({ payment_deadline: new Date(Date.now() + 4 * 3600000).toISOString(), reason: "Fully paid invoice", request_key: randomUUID() });
  assert.equal(result.status, 409); const after = (await admin.get(f.path)).body;
  assert.equal(after.balance, 0); assert.equal(after.paid_amount, before.paid_amount); assert.deepEqual(after.extensions, before.extensions);
  assert.equal(new Date(after.payment_due_at).getTime(), new Date(before.payment_due_at).getTime());
  assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment deadline extended'", [f.id])).rows[0].n), 0);
});

test("monitoring endpoint benchmark preserves exact totals across one thousand invoices", async () => {
  const sellerId = (await seller.get('/api/auth/me')).body.user.id;
  const actorId = (await admin.get('/api/auth/me')).body.user.id;
  const buyers = Array.from({ length: 10 }, () => randomUUID());
  for (const id of buyers) await db.query("INSERT INTO users(id,name,email,password_hash,role,verified,verification_status) VALUES($1,'Benchmark buyer',$2,'test','buyer',TRUE,'verified')", [id, `${id}@example.invalid`]);
  await db.query(`INSERT INTO lots(id,code,seller_id,species,grade,weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,closed_at,original_payment_due_at,payment_due_at)
    SELECT gen_random_uuid(),'BENCH-'||n,$1,'Tuna','A',1,100,'Galle',NOW(),'closed',($2::uuid[])[1+((n-1)%10)],100,5,NOW()-INTERVAL '5 hours',CASE WHEN n % 5 = 0 THEN NOW()-INTERVAL '2 hours' ELSE NOW()-INTERVAL '1 hour' END,NOW()-INTERVAL '1 hour' FROM generate_series(1,1000) n`, [sellerId,buyers]);
  await db.query(`INSERT INTO payments(id,lot_id,amount,reference,recorded_by,created_at) SELECT gen_random_uuid(),id,CASE WHEN (substring(code from 7)::int % 4)=2 THEN 100 ELSE 50 END,'BENCH', $1,NOW()-INTERVAL '30 minutes' FROM lots WHERE code LIKE 'BENCH-%' AND (substring(code from 7)::int % 4)<>0`, [actorId]);
  await db.query(`INSERT INTO payment_corrections(id,payment_id,previous_amount,corrected_amount,reason,actor_id,request_key,created_at) SELECT gen_random_uuid(),p.id,50,40,'Benchmark correction',$1,gen_random_uuid(),NOW()-INTERVAL '20 minutes' FROM payments p JOIN lots l ON l.id=p.lot_id WHERE l.code LIKE 'BENCH-%' AND (substring(l.code from 7)::int % 4)=3`, [actorId]);
  await db.query(`INSERT INTO payment_deadline_extensions(id,lot_id,previous_deadline,new_deadline,reason,actor_id,request_key,created_at) SELECT gen_random_uuid(),id,original_payment_due_at,payment_due_at,'Benchmark extension',$1,gen_random_uuid(),NOW()-INTERVAL '3 hours' FROM lots WHERE code LIKE 'BENCH-%' AND (substring(code from 7)::int % 5)=0`, [actorId]);
  const durations = []; let result;
  for (let i=0; i<3; i++) { const start = performance.now(); result = await admin.get('/api/admin/payment-monitoring'); durations.push(Math.round((performance.now()-start)*10)/10); assert.equal(result.status,200); }
  const rows = result.body.buyers.filter((row) => buyers.includes(row.buyer_id));
  assert.equal(rows.length,10); assert.equal(rows.reduce((sum,row) => sum + row.recorded_overdue_invoice_count,0),1000);
  assert.equal(rows.reduce((sum,row) => sum + Math.round(Number(row.current_overdue_outstanding)*100),0),5250000);
  const size = Buffer.byteLength(JSON.stringify(result.body));
  console.log(`Monitoring benchmark: PGlite buyers=10 invoices=1000 payments=750 corrections=250 extensions=200 requests=3 elapsed_ms=${durations.join(',')} response_bytes=${size} rss_bytes=${process.memoryUsage().rss}`);
});

test("concurrent different extensions serialize into a consistent deadline chain", async () => {
  const f = await correctionFixture([]), path = `/api/lots/${f.id}/payment-deadline`;
  const before = (await admin.get(f.path)).body;
  const values = [4, 6].map((hours) => ({ payment_deadline: new Date(Date.now() + hours * 3600000).toISOString(), reason: "Concurrent distinct extension", request_key: randomUUID() }));
  const responses = await Promise.all(values.map((body) => admin.patch(path).send(body)));
  assert.ok(responses.every((r) => [201, 409].includes(r.status))); assert.ok(responses.some((r) => r.status === 201));
  const after = (await admin.get(f.path)).body; let previous = new Date(before.payment_due_at).getTime();
  for (const entry of after.extensions) { assert.equal(new Date(entry.previous_deadline).getTime(), previous); previous = new Date(entry.new_deadline).getTime(); }
  assert.equal(new Date(after.payment_due_at).getTime(), previous);
  assert.equal(Number((await db.query("SELECT count(*) AS n FROM audit_events WHERE lot_id=$1 AND action='Payment deadline extended'", [f.id])).rows[0].n), after.extensions.length);
});
test("final payment concurrent with deadline extension preserves a consistent invoice", async () => {
  const f = await correctionFixture([]), before = (await admin.get(f.path)).body;
  const extension = { payment_deadline: new Date(Date.now() + 4 * 3600000).toISOString(), reason: "Concurrent settlement", request_key: randomUUID() };
  const [paid, extended] = await Promise.all([admin.post(f.path).send({ amount: 100000, reference: "FINAL", request_key: randomUUID() }), admin.patch(`/api/lots/${f.id}/payment-deadline`).send(extension)]);
  assert.equal(paid.status, 201); assert.ok([201,409].includes(extended.status));
  const after = (await admin.get(f.path)).body; assert.equal(after.balance, 0); assert.equal(Number(after.paid_amount), 100000);
  assert.equal(after.extensions.length, extended.status === 201 ? 1 : 0);
  assert.equal(new Date(after.original_payment_due_at).getTime(), new Date(before.original_payment_due_at).getTime());
});
test("payment correction concurrent with extension preserves authoritative financial state", async () => {
  const f = await correctionFixture([60000]);
  const extension = { payment_deadline: new Date(Date.now() + 4 * 3600000).toISOString(), reason: "Concurrent correction", request_key: randomUUID() };
  const [corrected, extended] = await Promise.all([admin.post(`${f.path}/${f.payments[0].id}/corrections`).send(correctionBody(100000)), admin.patch(`/api/lots/${f.id}/payment-deadline`).send(extension)]);
  assert.equal(corrected.status, 201); assert.ok([201,409].includes(extended.status));
  const after = (await admin.get(f.path)).body; assert.equal(after.balance, 0); assert.equal(Number(after.paid_amount), 100000);
  assert.equal(after.corrections.length, 1); assert.equal(after.extensions.length, extended.status === 201 ? 1 : 0);
});

test("monitoring exposes insufficient evidence for inconsistent invoice history", async () => {
  const sellerId = (await seller.get('/api/auth/me')).body.user.id, buyerId = randomUUID(), lotId = randomUUID();
  await db.query("INSERT INTO users(id,name,email,password_hash,role,verified,verification_status) VALUES($1,'Uncertain history',$2,'test','buyer',TRUE,'verified')", [buyerId,`${buyerId}@example.invalid`]);
  await db.query("INSERT INTO lots(id,code,seller_id,species,grade,weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,closed_at,original_payment_due_at,payment_due_at) VALUES($1,$2,$3,'Tuna','A',1,100,'Galle',NOW(),'closed',$4,100,5,NOW()-INTERVAL '4 hours',NOW()-INTERVAL '2 hours',NOW()-INTERVAL '1 hour')", [lotId,`UNCERTAIN-${lotId}`,sellerId,buyerId]);
  const response = await admin.get('/api/admin/payment-monitoring');
  assert.equal(response.status,200); const row = response.body.buyers.find((entry) => entry.buyer_id === buyerId);
  assert.equal(row.historical_evidence,'insufficient'); assert.equal(row.recorded_overdue_invoice_count,0); assert.equal(row.confirmed_repeat_late_payer,null);
});

test('monitoring retains reliable earlier overdue evidence while excluding uncertain earlier history', async () => {
  const sellerId=(await seller.get('/api/auth/me')).body.user.id, actor=(await admin.get('/api/auth/me')).body.user.id;
  for (const [paymentAge,expected] of [['2 hours',1],['4 hours',0]]) {
    const buyerId=randomUUID(), id=randomUUID(), paymentId=randomUUID();
    await db.query("INSERT INTO users(id,name,email,password_hash,role,verified,verification_status) VALUES($1,'History test',$2,'test','buyer',TRUE,'verified')",[buyerId,`${buyerId}@example.invalid`]);
    await db.query("INSERT INTO lots(id,code,seller_id,species,grade,weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,closed_at,original_payment_due_at,payment_due_at) VALUES($1,$2,$3,'Tuna','A',1,100,'Galle',NOW(),'closed',$4,100,5,NOW()-INTERVAL '5 hours',NOW()-INTERVAL '3 hours',NOW()-INTERVAL '3 hours')",[id,`HIST-${id}`,sellerId,buyerId]);
    await db.query(`INSERT INTO payments(id,lot_id,amount,reference,recorded_by,created_at) VALUES($1,$2,60,'TEST',$3,NOW()-INTERVAL '${paymentAge}')`,[paymentId,id,actor]);
    await db.query("INSERT INTO payment_corrections(id,payment_id,previous_amount,corrected_amount,reason,actor_id,request_key,created_at) VALUES($1,$2,100,40,'Inconsistent history',$3,$4,NOW()-INTERVAL '1 hour')",[randomUUID(),paymentId,actor,randomUUID()]);
    const h=(await admin.get(`/api/lots/${id}/payments`)).body.historical;assert.equal(h.historical_evidence,'insufficient');assert.equal(h.recorded_overdue_occurrences.length,expected);
    const result=await admin.get('/api/admin/payment-monitoring');const row=result.body.buyers.find(x=>x.buyer_id===buyerId);
    assert.equal(row.historical_evidence,'insufficient');assert.equal(row.recorded_overdue_invoice_count,expected);assert.equal(row.confirmed_repeat_late_payer,null);assert.equal(row.repeated_recorded_overdue,false);
  }
});

test('monitoring counts multiple reliable deadlines once despite a later invalid extension', async () => {
  const sellerId=(await seller.get('/api/auth/me')).body.user.id,actor=(await admin.get('/api/auth/me')).body.user.id,buyerId=randomUUID(),id=randomUUID();
  await db.query("INSERT INTO users(id,name,email,password_hash,role,verified,verification_status) VALUES($1,'Extension history',$2,'test','buyer',TRUE,'verified')",[buyerId,`${buyerId}@example.invalid`]);
  await db.query("INSERT INTO lots(id,code,seller_id,species,grade,weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,closed_at,original_payment_due_at,payment_due_at) VALUES($1,$2,$3,'Tuna','A',1,100,'Galle',NOW(),'closed',$4,100,5,NOW()-INTERVAL '6 hours',NOW()-INTERVAL '4 hours',NOW()-INTERVAL '2 hours')",[id,`EXT-HIST-${id}`,sellerId,buyerId]);
  const lot=(await db.query('SELECT original_payment_due_at,payment_due_at FROM lots WHERE id=$1',[id])).rows[0], first=new Date(new Date(lot.original_payment_due_at).getTime()+3600000);
  for(const [previous,next,offset] of [[lot.original_payment_due_at,first,3.5],[first,lot.payment_due_at,2.5],[first,new Date(new Date(lot.payment_due_at).getTime()+3600000),1.5]]) {
    await db.query("INSERT INTO payment_deadline_extensions(id,lot_id,previous_deadline,new_deadline,reason,actor_id,request_key,created_at) VALUES($1,$2,$3,$4,'History fixture',$5,$6,NOW()-$7::interval)",[randomUUID(),id,previous,next,actor,randomUUID(),`${offset} hours`]);
  }
  const history=(await admin.get(`/api/lots/${id}/payments`)).body.historical;assert.equal(history.historical_evidence,'insufficient');assert.equal(history.recorded_overdue_occurrences.length,3);
  const row=(await admin.get('/api/admin/payment-monitoring')).body.buyers.find(x=>x.buyer_id===buyerId);assert.equal(row.historical_evidence,'insufficient');assert.equal(row.recorded_overdue_invoice_count,1);assert.equal(row.repeated_recorded_overdue,false);assert.equal(row.confirmed_repeat_late_payer,null);
});

test('payment history API distinguishes late on-time and deadline settlement', async () => {
  const sellerId=(await seller.get('/api/auth/me')).body.user.id,actor=(await admin.get('/api/auth/me')).body.user.id;
  for(const [label,expected] of [['late',1],['early',0],['boundary',0]]) {
    const buyerId=randomUUID(),id=randomUUID();
    await db.query("INSERT INTO users(id,name,email,password_hash,role,verified,verification_status) VALUES($1,'Settlement history',$2,'test','buyer',TRUE,'verified')",[buyerId,`${buyerId}@example.invalid`]);
    await db.query("INSERT INTO lots(id,code,seller_id,species,grade,weight,base_price,harbor,arrival_at,status,winner_id,final_price,commission,closed_at,original_payment_due_at,payment_due_at) VALUES($1,$2,$3,'Tuna','A',1,100,'Galle',NOW(),'closed',$4,100,5,NOW()-INTERVAL '5 hours',NOW()-INTERVAL '2 hours',NOW()-INTERVAL '2 hours')",[id,`SETTLE-${id}`,sellerId,buyerId]);
    await db.query("INSERT INTO payments(id,lot_id,amount,reference,recorded_by,created_at) SELECT $1,id,100,'HIST',$2,original_payment_due_at+($3::interval) FROM lots WHERE id=$4",[randomUUID(),actor,label==='boundary'?'0 hours':label==='late'?'1 hour':'-1 hour',id]);
    const history=(await admin.get(`/api/lots/${id}/payments`)).body;assert.equal(Number(history.balance),0);assert.equal(history.historical.recorded_overdue_occurrences.length,expected);assert.equal(history.historical.recorded_late_settlement,label==='late');assert.equal(history.historical.historical_evidence,'buyer_attribution_unknown');
    assert.equal((await admin.get(`/api/lots/${id}`)).body.lot.payment_status,'Paid');
    const row=(await admin.get('/api/admin/payment-monitoring')).body.buyers.find(x=>x.buyer_id===buyerId);assert.equal(row.recorded_overdue_invoice_count,expected);assert.equal(row.recorded_late_settled_invoice_count,expected);assert.equal(row.confirmed_repeat_late_payer,null);
  }
});
