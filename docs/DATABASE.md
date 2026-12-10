# Database setup, migrations and CI

## Local PostgreSQL

Use Node.js 22 LTS and `npm ci` from the repository root. Docker currently uses
`postgres:17-alpine`; local PostgreSQL 18.6 is also supported. Do not change an
existing Docker database's major version without a separate upgrade plan.

For a **new installation only**, an administrator can create the application
role and database interactively (skip these commands if they already exist):

```sql
CREATE ROLE harborx_app LOGIN;
\password harborx_app
CREATE DATABASE harborx_dev OWNER harborx_app;
```

Keep the connection URL in ignored `backend/.env` with `DATABASE_URL` pointing to
`harborx_dev`, `DEMO_SEED=false`, and your own JWT secret. See
`backend/.env.example` for placeholders. Never commit actual credentials.
The role needs ownership/DDL rights on application tables, CREATE on `public`,
and TEMP on its database for baseline validation. It does not need CREATEDB.

```bash
npm run db:migrate
npm run dev
```

The command loads `backend/.env`. Startup, create-admin and seed commands also
run migrations before accessing data. Startup fails if a migration fails.
With no DATABASE_URL, the command and local startup use the existing persistent
PGlite database in `backend/data/postgres`. No seed is performed by migrations.
For Docker: `docker compose exec app npm run db:migrate`. Both production
Dockerfiles already copy `backend/src`, including SQL migration files.

## Migration rules and baseline safety

`backend/src/migrations/001_initial_schema.sql` is the immutable initial schema.
`backend/src/schema.sql` remains its legacy reference snapshot; runtime now uses
the migration files. Add future SQL as `002_description.sql`, `003_description.sql`,
etc. With migrations 001 through 005 present, use `006_description.sql` for the
next migration. Use unique three-digit versions in increasing order. Never edit applied
files, insert migrations before applied versions, or delete history rows.
The runner rejects missing, reordered or checksum-altered applied files.

`public.schema_migrations` stores the filename, SHA-256 checksum and applied time.
An empty database gets the initial schema. A pre-existing installation is
baselined only if all five tables exist as ordinary tables and their columns,
types, nullability, defaults, checks, keys, foreign keys and indexes match the
initial schema. Comparisons use catalog descriptions from temporary reference
tables on the same database engine. Constraint and index names may differ;
structure must match. Partial schemas and extra/different columns, constraints
or indexes are rejected for manual review, without repairing or deleting data.

All pending migrations, validation and history writes share one transaction.
PostgreSQL runners serialize with a transaction advisory lock, including first
initialization; PGlite uses the existing single-connection transaction queue.
Repeated startup is a no-op. A failure rolls back the whole pending batch and
closes the connection. Existing records are preserved when adopting the baseline.
Do not put transaction control (`BEGIN`, `COMMIT`, `ROLLBACK`) or statements that
cannot run inside a transaction (for example `CREATE INDEX CONCURRENTLY`) in
migration files. Use complete SQL files; the runner does not split SQL at semicolons.

If baseline validation fails, inspect the named table and compare its catalog
with migration 001. Review the difference with the team before making a separate,
explicit schema repair. Do not reset, reseed or blindly mark a baseline applied.
After history exists, migrations check history integrity; this is not a continuous
schema drift monitor.

## Isolated PostgreSQL tests

`npm test` keeps frontend tests and the existing embedded PGlite backend tests,
plus migration safety tests. Test commands disable dotenv loading and clear
DATABASE_URL, so application credentials are never used by the test suites.

`npm run test:postgres` requires an explicit **shell** TEST_DATABASE_URL targeting
exactly `harborx_test`, without URL query options. It fails if missing or unsafe;
it never falls back to the application database. On a dedicated test PostgreSQL
instance, provision a test-only role and control database:

```sql
CREATE ROLE harborx_test_runner LOGIN CREATEDB;
\password harborx_test_runner
CREATE DATABASE harborx_test OWNER harborx_test_runner;
```

```bash
# Substitute a test-only password; do not use application credentials.
export TEST_DATABASE_URL='postgresql://harborx_test_runner:TEST_ONLY_PASSWORD@127.0.0.1:5432/harborx_test'
npm run test:postgres
```

Each check creates its own `harborx_test_<random UUID>` database with template0,
then drops only that generated database after closing its pool. The control
database is never reset or dropped. A forcibly interrupted test may leave a
randomly named test database; inspect ownership before manual cleanup. Never
point these tests at harborx_dev or another application's database.

Coverage includes fresh initialization, baseline adoption with records retained,
concurrent initialization, repeat execution, history tracking, drift rejection,
transaction rollback, changed-checksum rejection and persistence across reconnects.

## GitHub Actions

`.github/workflows/ci.yml` runs on pull requests targeting `sprint-1-dev` or `main`
and pushes to those branches. It uses Node 22 LTS, `npm ci`, `npm test`, isolated
PostgreSQL integration tests, the frontend production build, and both production
Docker builds. Its PostgreSQL 17 service matches the Compose database image.
Credentials are disposable CI-only values; no application secrets are needed.
Permissions are read-only for repository contents and checkout credentials are
not persisted. Every required step fails the job on error. No deployment occurs.

The workflow becomes active after the branch is pushed and a PR targets one of
the configured branches. A repository administrator should make `CI / checks`
required in branch protection. Browser/PWA end-to-end tests remain a separate
optional existing command (`npm run test:pwa`); CI runs the existing unit suites.
