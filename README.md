# HarborX

HarborX is a modern platform for fish harbor catch and auction management, connecting fishermen, auctioneers, buyers, and harbor authorities to streamline maritime market operations.

---

## Quick Start with Docker

The fastest way to get HarborX running locally:

```bash
# 1. Copy environment variables
cp .env.example .env

# 2. Start PostgreSQL and HarborX in containers
docker compose up -d

# 3. Create the initial administrator account
docker compose exec app npm run create-admin
```

Open [http://localhost:5000](http://localhost:5000) in your browser.

For development with hot reload:
```bash
docker compose -f compose.dev.yaml up
```

For full containerization and deployment details, see the [Containerization Guide](docs/DOCKER.md).

---

## Local Development (Without Docker)

Requirements: Node.js >= 22

```bash
# Install dependencies
npm ci

# Start both backend and frontend concurrently
npm run dev
```

- **Frontend:** [http://localhost:5173](http://localhost:5173)
- **Backend API:** [http://localhost:5050](http://localhost:5050)

The frontend is React/Vite; the Node.js/Express backend supports PostgreSQL and a local embedded PGlite development database. Copy `backend/.env.example` to `backend/.env` when configuring a local backend. Set `DATABASE_URL` for PostgreSQL and use a strong `JWT_SECRET`; do not commit real credentials. Versioned migrations run at backend startup and can also be applied with `npm run db:migrate`. See the database guide before connecting an existing database.

HarborX supports buyer verification, designated auction operations, payments and corrections, configurable commission, deadline extensions, and Admin financial reports and CSV exports. Offline catch drafts are available in the PWA; financial actions require the server.

```bash
npm test                 # regular frontend and backend tests
npm run build            # production frontend and PWA build
npm run test:postgres    # requires an isolated TEST_DATABASE_URL
npm run test:pwa         # browser tests; builds first
```

PostgreSQL integration tests create temporary databases and require a separate test-only role with `CREATEDB`; never point them at an application database. Browser tests use isolated test data. Operational historical buyer monitoring is disabled.

---

## Documentation


Live university staging: <https://harborx.duckdns.org/>.

Original Azure URL: <https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io>.

Cold starts are expected; local demo credentials are not staging accounts.

- [Azure Staging Runbook](docs/AZURE-STAGING.md)
- [Custom Domain and Certificate Renewal](docs/AZURE-CUSTOM-DOMAIN.md)
- [Phase 1 SEO and Google Indexing](docs/SEO-GOOGLE-INDEXING.md)
- [Live Release, CI/CD and Rollback Evidence](docs/AZURE-STAGING-EVALUATION.md)
- [Staging Architecture, Security, Costs and Maintenance](docs/AZURE-STAGING-OPERATIONS.md)
- [Sprint 2 Four-Person Demo and Viva](docs/SPRINT2-DEMO-VIVA.md)

- [Database Migrations, PostgreSQL Tests & CI](docs/DATABASE.md)
- [Docker & Containerization Guide](docs/DOCKER.md)
- [Backend API Specification](docs/API.md)
- [Demonstration & Account Guide](docs/DEMO-GUIDE.md)
- [Progressive Web App (PWA) Offline Guide](docs/PWA.md)
- [Login & Authentication Debugging](docs/LOGIN-DEBUGGING.md)
- [Security review and limitations](docs/SECURITY.md)
- [Sprint 2 Member 3 contribution and demonstration guide](docs/SPRINT2_MEMBER3.md)
