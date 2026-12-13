import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const directory = new URL("./migrations/", import.meta.url);
const legacyPhotoMigration = "006_add_lot_photos.sql";
const photoMigration = "011_add_lot_photos.sql";
const tables = ["users", "lots", "bids", "payments", "audit_events"];
const execute = (client, sql) =>
  typeof client.exec === "function" ? client.exec(sql) : client.query(sql);

async function describe(client, schema, table) {
  const { rows: columns } = await client.query(
    `SELECT a.attname AS name, format_type(a.atttypid,a.atttypmod) AS type,
       a.attnotnull AS required, pg_get_expr(d.adbin,d.adrelid) AS default_value,
       a.attidentity AS identity, a.attgenerated AS generated
     FROM pg_attribute a JOIN pg_class t ON t.oid=a.attrelid
     JOIN pg_namespace n ON n.oid=t.relnamespace
     LEFT JOIN pg_attrdef d ON d.adrelid=t.oid AND d.adnum=a.attnum
     WHERE n.nspname=$1 AND t.relname=$2 AND a.attnum>0 AND NOT a.attisdropped
     ORDER BY a.attnum`,
    [schema, table],
  );
  const { rows: constraints } = await client.query(
    `SELECT pg_get_constraintdef(c.oid) AS definition, c.convalidated AS validated
     FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
     JOIN pg_namespace n ON n.oid=t.relnamespace
     WHERE n.nspname=$1 AND t.relname=$2 AND c.contype <> 'n'`,
    [schema, table],
  );
  const { rows: indexes } = await client.query(
    `SELECT pg_get_indexdef(i.indexrelid) AS definition, i.indisvalid AS valid,
       i.indisready AS ready FROM pg_index i
     JOIN pg_class t ON t.oid=i.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace
     WHERE n.nspname=$1 AND t.relname=$2`,
    [schema, table],
  );
  return {
    columns,
    constraints: constraints.map((c) => JSON.stringify(c)).sort(),
    indexes: indexes
      .map((i) =>
        JSON.stringify({
          ...i,
          definition: i.definition.replace(
            /^CREATE (UNIQUE )?INDEX .*? ON .*? USING /,
            (_, unique) => `${unique || ""}USING `,
          ),
        }),
      )
      .sort(),
  };
}

// Compare against temporary copies on the same engine, so catalog formatting is
// consistent on PostgreSQL 17/18 and PGlite. No application records are changed.
async function baseline(client, sql) {
  const { rows } = await client.query(
    `SELECT relname, relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND relname = ANY($1::text[])`,
    [tables],
  );
  if (!rows.length) {
    await execute(client, sql);
  } else if (
    rows.length !== tables.length ||
    rows.some((r) => r.relkind !== "r")
  )
    throw new Error(
      "Baseline rejected: incomplete or incompatible public schema; no changes committed.",
    );
  await client.query(
    `LOCK TABLE ${tables.map((t) => `public.${t}`).join(",")} IN ACCESS SHARE MODE`,
  );
  const actual = new Map();
  for (const table of tables)
    actual.set(table, await describe(client, "public", table));
  await client.query("SET LOCAL search_path TO pg_temp, public");
  await execute(
    client,
    sql.replaceAll("CREATE TABLE IF NOT EXISTS", "CREATE TEMP TABLE"),
  );
  const {
    rows: [temp],
  } = await client.query(
    "SELECT nspname FROM pg_namespace WHERE oid=pg_my_temp_schema()",
  );
  for (const table of tables) {
    const expected = await describe(client, temp.nspname, table);
    if (JSON.stringify(actual.get(table)) !== JSON.stringify(expected))
      throw new Error(
        `Baseline rejected: ${table} columns, constraints or indexes differ from 001_initial_schema.sql; no changes committed.`,
      );
  }
  await client.query(
    `DROP TABLE ${tables.map((t) => `pg_temp.${t}`).join(",")} CASCADE`,
  );
  await client.query("SET LOCAL search_path TO public");
}

export async function migrate(db, { migrationsDirectory = directory } = {}) {
  const names = readdirSync(migrationsDirectory)
    .filter((n) => n.endsWith(".sql"))
    .sort();
  if (
    names[0] !== "001_initial_schema.sql" ||
    names.some((n) => !/^\d{3}_[a-z0-9_]+\.sql$/.test(n)) ||
    new Set(names.map((n) => n.slice(0, 3))).size !== names.length
  )
    throw new Error(
      "Migration filenames must have unique three-digit versions and start with 001_initial_schema.sql.",
    );
  const migrations = names.map((name) => {
    const sql = readFileSync(new URL(name, migrationsDirectory), "utf8");
    return {
      name,
      sql,
      checksum: createHash("sha256").update(sql).digest("hex"),
    };
  });
  return db.transaction(async (client) => {
    // All runners acquire the same transaction lock before history table creation.
    if (db.kind === "postgresql")
      await client.query("SELECT pg_advisory_xact_lock(724183, 1)");
    await client.query("SET LOCAL search_path TO public");
    await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
      name TEXT PRIMARY KEY, checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    const { rows: history } = await client.query(
      "SELECT name, checksum FROM public.schema_migrations ORDER BY name",
    );
    // The responsive PWA branch briefly used version 006 for photos.
    // Validate that branch's history before adopting its photo migration.
    const lastApplied = history.at(-1);
    const legacyPhoto = lastApplied?.name === legacyPhotoMigration
      && history.length === 6
      && migrations.find(({ name }) => name === photoMigration)?.checksum === lastApplied.checksum
      ? history.pop()
      : null;
    for (let i = 0; i < history.length; i++) {
      if (
        history[i].name !== migrations[i]?.name ||
        history[i].checksum !== migrations[i]?.checksum
      )
        throw new Error(
          "Migration history mismatch: applied files must not be edited, removed or reordered.",
        );
    }
    const applied = [];
    for (const migration of migrations.slice(history.length)) {
      if (legacyPhoto && migration.name === photoMigration) {
        await client.query(
          "UPDATE public.schema_migrations SET name = $1 WHERE name = $2",
          [photoMigration, legacyPhotoMigration],
        );
        continue;
      }
      if (migration.name === "001_initial_schema.sql")
        await baseline(client, migration.sql);
      else await execute(client, migration.sql);
      await client.query(
        "INSERT INTO public.schema_migrations(name,checksum) VALUES ($1,$2)",
        [migration.name, migration.checksum],
      );
      applied.push(migration.name);
    }
    return applied;
  });
}
