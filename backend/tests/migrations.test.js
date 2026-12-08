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
      5,
    );
  } finally {
    await db.close();
  }
});
