import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  mkdtempSync,
  copyFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { migrate } from "../../src/migrations.js";
const schema = readFileSync(
  new URL("../../src/schema.sql", import.meta.url),
  "utf8",
);

export function migrationChecks(makeRaw, kind) {
  test(`${kind}: fresh schema, repeat execution and persistence`, async () => {
    const db = await makeRaw();
    try {
      assert.deepEqual((await Promise.all([migrate(db), migrate(db)])).flat(), [
        "001_initial_schema.sql",
        "002_add_rejected_status.sql",
        "003_buyer_verification.sql",
        "004_auction_operator_permissions.sql",
        "005_auth_sessions.sql",
        "006_commission_settings.sql",
        "007_payment_methods_idempotency.sql",
        "008_payment_corrections.sql",
        "009_payment_deadlines.sql",
        "010_payment_deadline_extensions.sql",
        "011_add_lot_photos.sql",
      ]);
      await db.query(
        "INSERT INTO users(id,name,email,password_hash,role) VALUES ('00000000-0000-0000-0000-000000000001','Test','test@example.invalid','test','buyer')",
      );
      await Promise.all([migrate(db), migrate(db)]);
      assert.equal(
        (await db.query("SELECT * FROM schema_migrations")).rows.length,
        11,
      );
      assert.equal((await db.query("SELECT * FROM users")).rows.length, 1);
    } finally {
      await db.close();
    }
  });
  test(`${kind}: upgrades the earlier photo migration without losing photos`, async () => {
    const db = await makeRaw();
    const dir = mkdtempSync(join(tmpdir(), "harborx-photo-migration-"));
    try {
      const migrations = new URL("../../src/migrations/", import.meta.url);
      for (const name of [
        "001_initial_schema.sql",
        "002_add_rejected_status.sql",
        "003_buyer_verification.sql",
        "004_auction_operator_permissions.sql",
        "005_auth_sessions.sql",
      ]) {
        copyFileSync(new URL(name, migrations), join(dir, name));
      }
      copyFileSync(
        new URL("011_add_lot_photos.sql", migrations),
        join(dir, "006_add_lot_photos.sql"),
      );
      await migrate(db, { migrationsDirectory: pathToFileURL(`${dir}/`) });
      const seller = "00000000-0000-0000-0000-000000000003";
      const lot = "00000000-0000-0000-0000-000000000004";
      await db.query(
        "INSERT INTO users(id,name,email,password_hash,role) VALUES ($1,'Seller','seller@example.invalid','test','seller')",
        [seller],
      );
      await db.query(
        "INSERT INTO lots(id,code,seller_id,species,grade,weight,base_price,harbor,arrival_at) VALUES ($1,'PHOTO-1',$2,'Tuna','A',1,100,'Galle',NOW())",
        [lot, seller],
      );
      await db.query(
        "INSERT INTO lot_photos(lot_id,version,mime_type,content) VALUES ($1,$1,'image/png',decode('010203','hex'))",
        [lot],
      );
      await migrate(db);
      assert.deepEqual(await migrate(db), []);
      const { rows } = await db.query(
        "SELECT name FROM schema_migrations WHERE name LIKE '%lot_photos.sql'",
      );
      assert.deepEqual(rows, [{ name: "011_add_lot_photos.sql" }]);
      const photo = await db.query(
        "SELECT encode(content,'hex') AS content FROM lot_photos WHERE lot_id=$1",
        [lot],
      );
      assert.equal(photo.rows[0].content, "010203");
    } finally {
      await db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test(`${kind}: existing schema baselines without changing records`, async () => {
    const db = await makeRaw();
    try {
      await db.transaction((c) => (c.exec ? c.exec(schema) : c.query(schema)));
      await db.query(
        "INSERT INTO users(id,name,email,password_hash,role) VALUES ('00000000-0000-0000-0000-000000000002','Keep','keep@example.invalid','test','seller')",
      );
      assert.deepEqual(await migrate(db), [
        "001_initial_schema.sql",
        "002_add_rejected_status.sql",
        "003_buyer_verification.sql",
        "004_auction_operator_permissions.sql",
        "005_auth_sessions.sql",
        "006_commission_settings.sql",
        "007_payment_methods_idempotency.sql",
        "008_payment_corrections.sql",
        "009_payment_deadlines.sql",
        "010_payment_deadline_extensions.sql",
        "011_add_lot_photos.sql",
      ]);
      assert.equal(
        (await db.query("SELECT name FROM users")).rows[0].name,
        "Keep",
      );
      assert.equal(
        (await db.query("SELECT verification_status FROM users")).rows[0].verification_status,
        "pending",
      );
    } finally {
      await db.close();
    }
  });
  for (const change of [
    "ALTER TABLE users DROP CONSTRAINT users_role_check",
    "DROP INDEX bids_lot_idx",
    "ALTER TABLE lots ALTER COLUMN weight TYPE NUMERIC(14,2)",
    "DROP TABLE audit_events",
  ])
    test(`${kind}: rejects drift: ${change}`, async () => {
      const db = await makeRaw();
      try {
        await db.transaction((c) =>
          c.exec ? c.exec(schema) : c.query(schema),
        );
        await db.query(change);
        await assert.rejects(migrate(db), /Baseline rejected/);
        assert.equal(
          (
            await db.query(
              "SELECT to_regclass('public.schema_migrations') AS history",
            )
          ).rows[0].history,
          null,
        );
      } finally {
        await db.close();
      }
    });
  test(`${kind}: transactional rollback and checksum enforcement`, async () => {
    const db = await makeRaw();
    const dir = mkdtempSync(join(tmpdir(), "harborx-migrations-"));
    const options = { migrationsDirectory: pathToFileURL(`${dir}/`) };
    try {
      copyFileSync(
        new URL("../../src/migrations/001_initial_schema.sql", import.meta.url),
        join(dir, "001_initial_schema.sql"),
      );
      writeFileSync(
        join(dir, "002_test.sql"),
        "CREATE TABLE migration_probe(id INTEGER); SELECT * FROM missing_migration_table;",
      );
      await assert.rejects(migrate(db, options));
      assert.equal(
        (
          await db.query(
            "SELECT to_regclass('public.migration_probe') AS probe",
          )
        ).rows[0].probe,
        null,
      );
      assert.equal(
        (await db.query("SELECT to_regclass('public.users') AS users")).rows[0]
          .users,
        null,
      );
      writeFileSync(
        join(dir, "002_test.sql"),
        "CREATE TABLE migration_probe(id INTEGER);",
      );
      assert.equal((await migrate(db, options)).length, 2);
      writeFileSync(
        join(dir, "002_test.sql"),
        "CREATE TABLE migration_probe(id TEXT);",
      );
      await assert.rejects(migrate(db, options), /history mismatch/);
    } finally {
      await db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
