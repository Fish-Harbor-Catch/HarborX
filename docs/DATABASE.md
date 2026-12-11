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
etc. With migrations 001 through 010 present, use `011_description.sql` for the
next migration. Use unique three-digit versions in increasing order. Never edit applied
files, insert migrations before applied versions, or delete history rows.
The runner rejects missing, reordered or checksum-altered applied files.

Migration 006 creates singleton `harbor_settings` with a NUMERIC(5,2) commission
rate constrained to 0–100. Migration 007 adds `payments.method` (cash,
bank_transfer or legacy; default legacy) and a nullable unique UUID `request_key`.
Migration 008 adds `payment_corrections`: UUID primary key and unique request key,
payment and actor foreign keys, nonnegative NUMERIC(14,2) previous/corrected amounts,
reason, timestamp, ordered identity and an index on payment and sequence. Corrections
are appended by the application; the database does not enforce append-only access
against direct privileged SQL. Existing payment rows and closed-lot snapshots remain.

Migration 009 adds an original deadline and backfills missing effective deadlines only for sold lots with a known closure time. Migration 010 adds `payment_deadline_extensions`, recording the lot, previous and new TIMESTAMPTZ deadlines, reason, Admin, timestamp and unique request key. It indexes lot history. Recorded overdue reconstruction is preliminary and cannot establish confirmed buyer lateness.

Recorded overdue reconstruction reads existing timestamped payments, corrections and
extensions without writing history on GET. Recorded administrative timestamps do not
establish buyer receipt time; buyer attribution is unknown and no qualifying buyer-late
events are inferred. Equal-time event ordering is flagged uncertain. Additional validation
is required before relying on this reconstruction for monitoring.

Historical reconstruction is exposed only when `PAYMENT_MONITORING_PREVIEW=true`
in development or test. It remains disabled in production; ordinary payment and
deadline history is unaffected. Recorded administrative timestamps are not evidence
of buyer receipt time, and buyer attribution remains unknown.

The enabled-preview browser suite uses a separate in-memory test database; its data
does not establish historical reconstruction accuracy or PostgreSQL concurrency.

An isolated pre-009 migration test verifies preservation of existing deadlines and
financial records, backfill from known closure times, and unknown deadlines for records
without reliable closure times. It does not modify the migration.
Reconstruction treats a recorded running total above the invoice gross as insufficient
evidence. An Admin-recorded timestamp is not proof of buyer receipt or lateness, and
matching current totals alone cannot prove that older history is complete.
Payment and correction retry intents are stored in the browser, not the database;
server request-key constraints and transactional lot locking remain necessary when
browser storage fails or multiple tabs submit concurrently.
When a later inconsistent event does not undermine earlier evidence, independently
supported overdue occurrences remain available even though overall evidence is
insufficient. Unknown timing of missing events or unmatched snapshots can undermine
earlier conclusions. Equal-time deadline extensions without reliable ordering remain
uncertain; UUID order is not a chronology.

Payment history and Admin monitoring read their data in one transaction. PostgreSQL uses
a read-only repeatable-read transaction; PGlite serializes the transaction on its single
connection. PostgreSQL 16.16 integration tests now verify both API snapshots during a
concurrent payment, and verify that concurrent transactions use distinct backend PIDs.
They also cover payment, correction and extension replay, selected financial races,
payment, correction and extension audit rollback and deadline rejection. One conflicting
payment race uses a barrier at the lot lock and checks distinct PostgreSQL backend PIDs.
Additional instrumented tests force both lock orders for extension versus final payment
and extension versus correction. Other API races are concurrent submissions without PID
verification per request. Further race schedules and historical cases remain unverified.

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

The financial integration suite accepts PostgreSQL 16.x and 17.x; the most recent
recorded local run used 16.16, while CI uses the PostgreSQL 17 service. It requires a
real PostgreSQL connection and does not fall back to PGlite.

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

The latest regular `npm test` baseline was 76 frontend and 96 backend tests (172 total).
Frontend tests include rendering, translation parity and commission/retry helper tests.
Backend API tests use
isolated in-memory PGlite for rounding, commission boundaries and snapshots, settlement,
idempotency, correction, authorization, rollback and audit checks. Its single connection
serializes transactions; this is not a real PostgreSQL multi-connection concurrency test.

Browser-to-backend lost-response retries, selected storage and account-isolation cases,
duplicate-submit and offline behavior, and commission feedback have been exercised;
these checks are not exhaustive. Outstanding verification includes broader PostgreSQL
multi-connection race schedules, dependency vulnerability review and final application
security review. These gaps preclude a production-readiness claim.

Financial retries depend on database transactions, request-key uniqueness and invoice
row locks; browser local storage does not serialize independent tabs. Two independent
valid operations are not retries and must be assessed separately. Historical monitoring
is a disabled-by-default preview: missing or inconsistent records can make reconstruction
uncertain, and administrative recording times do not prove when a buyer paid.
The PostgreSQL 16.16 integration suite was rerun against the isolated test container:
21 tests passed, including separate-connection locking, request replay and audit rollback.
These tests do not establish that every possible concurrent schedule has been covered.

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
