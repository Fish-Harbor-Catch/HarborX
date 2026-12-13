import "dotenv/config";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrate } from "./migrations.js";
import { postgresPoolConfig } from "./deployment-config.js";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as postgresOrm } from "drizzle-orm/node-postgres";
import { drizzle as embeddedOrm } from "drizzle-orm/pglite";

function databaseClient(client, createOrm) {
  const orm = createOrm(client);
  return {
    query: (sql, params) => client.query(sql, params),
    withOrm: (fn) => fn(orm),
    // PGlite uses exec for migration files containing multiple statements.
    ...(client.exec && { exec: (sql) => client.exec(sql) }),
  };
}

export async function createDatabase({
  url = process.env.DATABASE_URL,
  memory = false,
} = {}) {
  let db;
  if (url) {
    const pool = new pg.Pool(postgresPoolConfig(url));
    // Without this listener, a dropped idle connection (e.g. a database restart)
    // is an unhandled "error" event and stops the API process.
    pool.on("error", (error) =>
      console.error("Idle PostgreSQL connection lost:", error.message),
    );
    db = {
      ...databaseClient(pool, postgresOrm),
      kind: "postgresql",
      transaction: async (fn) => {
        const c = await pool.connect();
        try {
          await c.query("BEGIN");
          const result = await fn(databaseClient(c, postgresOrm));
          await c.query("COMMIT");
          return result;
        } catch (e) {
          await c.query("ROLLBACK");
          throw e;
        } finally {
          c.release();
        }
      },
      close: () => pool.end(),
    };
  } else {
    const path = fileURLToPath(new URL("../data/postgres", import.meta.url));
    if (!memory) mkdirSync(path, { recursive: true });
    const pglite = new PGlite(memory ? undefined : path);
    await pglite.waitReady;
    const client = databaseClient(pglite, embeddedOrm);
    // A single embedded connection requires a queue around all queries and transactions.
    let tail = Promise.resolve();
    const serial = (fn) => {
      const next = tail.then(fn);
      tail = next.catch(() => {});
      return next;
    };
    db = {
      kind: "embedded-postgresql",
      query: (sql, params) => serial(() => client.query(sql, params)),
      withOrm: (fn) => serial(() => client.withOrm(fn)),
      transaction: (fn) =>
        serial(() => pglite.transaction((c) => fn(databaseClient(c, embeddedOrm)))),
      close: () => pglite.close(),
    };
  }
  try {
    await migrate(db);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
