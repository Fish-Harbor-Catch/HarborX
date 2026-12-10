import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createDatabase } from "../src/db.js";
import { assignAuctionOperator } from "../src/auction-operator.js";

test("operator provisioning assigns, transfers, audits and rolls back safely", async () => {
  const db = await createDatabase({ url: null, memory: true });
  try {
    for (const [email, role, active] of [["one@test.invalid", "admin", true], ["two@test.invalid", "admin", true], ["inactive@test.invalid", "admin", false], ["buyer@test.invalid", "buyer", true]]) {
      await db.query("INSERT INTO users(id,name,email,password_hash,role,active) VALUES($1,'Test',$2,'hash',$3,$4)", [randomUUID(), email, role, active]);
    }
    const officers = async () => (await db.query("SELECT email FROM users WHERE auction_operator ORDER BY email")).rows.map((row) => row.email);
    await assignAuctionOperator(db, "one@test.invalid");
    assert.deepEqual(await officers(), ["one@test.invalid"]);
    await assert.rejects(db.query("UPDATE users SET auction_operator=TRUE WHERE email='two@test.invalid'"));
    for (const email of ["inactive@test.invalid", "buyer@test.invalid", "missing@test.invalid"])
      await assert.rejects(assignAuctionOperator(db, email), /active admin/);
    assert.deepEqual(await officers(), ["one@test.invalid"]);
    await assignAuctionOperator(db, "two@test.invalid");
    assert.deepEqual(await officers(), ["two@test.invalid"]);
    const events = (await db.query("SELECT detail FROM audit_events WHERE action='Auction officer changed' ORDER BY created_at")).rows;
    assert.equal(events.length, 2);
    assert.match(events[1].detail, /one@test.invalid -> two@test.invalid/);
    const failingDb = { transaction: (fn) => db.transaction((c) => fn({ query: (sql, args) => {
      if (sql.startsWith("INSERT INTO audit_events")) throw new Error("audit unavailable");
      return c.query(sql, args);
    } })) };
    await assert.rejects(assignAuctionOperator(failingDb, "one@test.invalid"), /audit unavailable/);
    assert.deepEqual(await officers(), ["two@test.invalid"]);
    assert.equal((await db.query("SELECT * FROM audit_events")).rows.length, 2);
  } finally {
    await db.close();
  }
});
