import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { createDatabase } from "../src/db.js";
import { createApp } from "../src/app.js";
import { seedDemo, DEMO_PASSWORD } from "../src/seed.js";

let db, app, admin;
before(async () => {
  db = await createDatabase({ url: null, memory: true });
  await seedDemo(db);
  app = createApp(db, {
    testing: true,
    secret: "test-secret-only-not-used-by-server",
  });
  admin = request.agent(app);
  const r = await admin
    .post("/api/auth/login")
    .send({ email: "admin@harborx.demo", password: DEMO_PASSWORD });
  assert.equal(r.status, 200, JSON.stringify(r.body));
});
after(async () => {
  await db?.close();
});

test("health check reports a working database", async () => {
  const r = await request(app).get("/api/health");
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "ok");
});

test("malformed JSON and unknown endpoints return JSON errors", async () => {
  const bad = await request(app)
    .post("/api/auth/login")
    .set("Content-Type", "application/json")
    .send("{bad json");
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error);

  const missing = await request(app).get("/api/does-not-exist");
  assert.equal(missing.status, 404);
  assert.ok(missing.body.error);
});

test("invalid and unknown lot ids are handled", async () => {
  assert.equal((await admin.get("/api/lots/not-a-uuid")).status, 400);
  assert.equal((await admin.get(`/api/lots/${randomUUID()}`)).status, 404);
  assert.equal(
    (await admin.post(`/api/lots/${randomUUID()}/publish`).send({})).status,
    404,
  );
});
