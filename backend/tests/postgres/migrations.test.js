import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { migrationChecks } from "../helpers/migration-checks.js";
import { createDatabase } from "../../src/db.js";

// Never use DATABASE_URL, dotenv files or application database credentials.
const raw = process.env.TEST_DATABASE_URL;
if (!raw)
  throw new Error(
    "TEST_DATABASE_URL is required; PostgreSQL tests do not fall back or skip.",
  );
const url = new URL(raw);
if (
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  decodeURIComponent(url.pathname) !== "/harborx_test" ||
  url.search
)
  throw new Error(
    "TEST_DATABASE_URL must target harborx_test without query options.",
  );

async function isolated() {
  const admin = new pg.Client({ connectionString: raw });
  await admin.connect();
  const name = `harborx_test_${randomUUID().replaceAll("-", "")}`;
  try {
    const {
      rows: [identity],
    } = await admin.query("SELECT current_database() AS name");
    assert.equal(identity.name, "harborx_test");
    await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
  } catch (error) {
    await admin.end();
    throw error;
  }
  const target = new URL(url);
  target.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: target.href });
  return {
    url: target.href,
    kind: "postgresql",
    query: (sql, params) => pool.query(sql, params),
    transaction: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    close: async () => {
      await pool.end();
      try {
        await admin.query(`DROP DATABASE "${name}"`);
      } finally {
        await admin.end();
      }
    },
  };
}
migrationChecks(isolated, "PostgreSQL");

test("PostgreSQL: startup and records persist across pool reconnects", async () => {
  const fixture = await isolated();
  let db;
  try {
    db = await createDatabase({ url: fixture.url });
    await db.query(
      "INSERT INTO users(id,name,email,password_hash,role) VALUES ($1,'Persistent','persist@example.invalid','test','buyer')",
      [randomUUID()],
    );
    await db.close();
    db = undefined;
    db = await createDatabase({ url: fixture.url });
    assert.equal((await db.query("SELECT * FROM users")).rows.length, 1);
    assert.equal(
      (await db.query("SELECT * FROM schema_migrations")).rows.length,
      10,
    );
  } finally {
    await db?.close();
    await fixture.close();
  }
});
