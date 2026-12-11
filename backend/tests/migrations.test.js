import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { createDatabase } from "../src/db.js";
import { migrationChecks } from "./helpers/migration-checks.js";

migrationChecks(async () => {
  const p = new PGlite();
  await p.waitReady;
  return {
    query: (s, a) => p.query(s, a),
    transaction: (fn) => p.transaction(fn),
    close: () => p.close(),
  };
}, "PGlite");
test("createDatabase initializes embedded migration history", async () => {
  const db = await createDatabase({ url: null, memory: true });
  try {
    assert.equal(
      (await db.query("SELECT * FROM schema_migrations")).rows.length,
      10,
    );
  } finally {
    await db.close();
  }
});

test("migration 009 backfills only reliable sold deadlines and preserves financial history", async () => {
  const { readFile } = await import("node:fs/promises");
  const { randomUUID } = await import("node:crypto");
  const p = new PGlite(); await p.waitReady;
  try {
    const names = ["001_initial_schema.sql", "002_add_rejected_status.sql", "003_buyer_verification.sql", "004_auction_operator_permissions.sql", "005_auth_sessions.sql", "006_commission_settings.sql", "007_payment_methods_idempotency.sql", "008_payment_corrections.sql"];
    for (const name of names) await p.exec(await readFile(new URL(`../src/migrations/${name}`, import.meta.url), "utf8"));
    const seller = randomUUID(), buyer = randomUUID(), admin = randomUUID();
    for (const [id, role] of [[seller,"seller"],[buyer,"buyer"],[admin,"admin"]]) await p.query("INSERT INTO users(id,name,email,password_hash,role) VALUES($1,$2,$3,'test',$4)", [id, role, `${id}@example.invalid`, role]);
    const ids = {};
    for (const [name, status, winner, closed, due] of [
      ["existing", "closed", buyer, "2026-01-01T09:00:00Z", "2026-01-01T13:00:00Z"],
      ["backfill", "closed", buyer, "2026-01-01T09:00:00Z", null],
      ["unknown", "closed", buyer, null, null],
      ["open", "live", null, null, null], ["unsold", "unsold", null, null, null],
      ["cancelled", "cancelled", null, null, null], ["rejected", "rejected", null, null, null],
    ]) {
      const id = randomUUID(); ids[name] = id;
      await p.query("INSERT INTO lots(id,code,seller_id,species,grade,weight,base_price,harbor,arrival_at,status,winner_id,closed_at,payment_due_at,final_price,commission,commission_rate) VALUES($1,$2,$3,'Tuna','A',1,100,'Galle',NOW(),$4,$5,$6,$7,100.05,5.00,5.00)", [id,name,seller,status,winner,closed,due]);
    }
    const pay = randomUUID(), correction = randomUUID();
    await p.query("INSERT INTO payments(id,lot_id,amount,reference,recorded_by) VALUES($1,$2,40,'RECEIPT',$3)", [pay,ids.existing,admin]);
    await p.query("INSERT INTO payment_corrections(id,payment_id,previous_amount,corrected_amount,reason,actor_id,request_key) VALUES($1,$2,40,30,'Test correction',$3,$4)", [correction,pay,admin,randomUUID()]);
    const before = (await p.query("SELECT final_price,commission,commission_rate FROM lots WHERE id=$1", [ids.existing])).rows[0];
    const outstandingBefore = (await p.query("SELECT l.final_price - (SELECT corrected_amount FROM payment_corrections WHERE payment_id=$2) AS outstanding FROM lots l WHERE l.id=$1", [ids.existing, pay])).rows[0].outstanding;
    await p.exec(await readFile(new URL("../src/migrations/009_payment_deadlines.sql", import.meta.url), "utf8"));
    const rows = (await p.query("SELECT code,payment_due_at,original_payment_due_at FROM lots")).rows;
    const get = (name) => rows.find((row) => row.code === name);
    assert.equal(new Date(get("existing").payment_due_at).toISOString(), "2026-01-01T13:00:00.000Z");
    assert.equal(new Date(get("existing").original_payment_due_at).toISOString(), "2026-01-01T13:00:00.000Z");
    for (const field of ["payment_due_at", "original_payment_due_at"]) assert.equal(new Date(get("backfill")[field]).toISOString(), "2026-01-01T11:00:00.000Z");
    for (const name of ["unknown", "open", "unsold", "cancelled", "rejected"]) { assert.equal(get(name).payment_due_at, null); assert.equal(get(name).original_payment_due_at, null); }
    assert.deepEqual((await p.query("SELECT final_price,commission,commission_rate FROM lots WHERE id=$1", [ids.existing])).rows[0], before);
    assert.equal(Number((await p.query("SELECT amount FROM payments WHERE id=$1", [pay])).rows[0].amount), 40);
    assert.equal(Number((await p.query("SELECT corrected_amount FROM payment_corrections WHERE id=$1", [correction])).rows[0].corrected_amount), 30);
    assert.equal((await p.query("SELECT l.final_price - (SELECT corrected_amount FROM payment_corrections WHERE payment_id=$2) AS outstanding FROM lots l WHERE l.id=$1", [ids.existing, pay])).rows[0].outstanding, outstandingBefore);
  } finally { await p.close(); }
});
