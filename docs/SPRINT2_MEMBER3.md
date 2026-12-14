# HarborX — Sprint 2 Member 3 Contribution

The assigned responsibilities supplied for this review are task 7, Enhance Authentication and User Management (3 points); task 8, Complete Payment, Commission and Reports (3 points); and task 9, Security Testing and Bug Fixing (2 points): **8 story points**. No separate original assignment document was found in this checkout. The application also contains shared catch, auction, PWA and deployment work; this summary does not claim those teammates' contributions.

## Implemented work and relevant files

1. **Authentication and user management:** registration, login, account status and Admin controls use database-backed authorization in `backend/src/app.js` and the authentication screens under `frontend/src/features/auth/`.
2. **Buyer verification:** pending, verified and rejected statuses gate bidding; Admin verification is supported (`backend/src/app.js`, migration 003).
3. **Auction Officer:** designated officer permissions guard auction operations (migration 004 and `backend/src/app.js`).
4. **Passwords and sessions:** scrypt password hashing, password change, session expiration and revocation, and bounded expired-session cleanup (`backend/src/session-cleanup.js`, migration 005). Logout uses the guest-navigation fallback after an authenticated session (`frontend/src/components/transitions/PageTransition.jsx`).
5. **Commission:** Admin configuration is persisted; each closed auction retains its applied rate and amount (migration 006).
6. **Payments and history:** cash, bank-transfer and legacy records, partial and full settlements, authoritative balances and request-key idempotency (migration 007, `backend/src/app.js`).
7. **Corrections and reversals:** Admin corrections append history with a reason, preserve the original payment, and use transactional audit records (migration 008).
8. **Deadlines and overdue:** original and effective deadlines, Admin extensions and current overdue classification (migrations 009–010). Historical evidence can be incomplete; recording time does not prove buyer lateness. Operational buyer monitoring remains disabled.
9. **Reporting:** Admin-only financial overview, auctions, historical commission, seller earnings, recorded collections, current outstanding and overdue invoices, and species reports (`backend/src/reports.js`, `backend/src/report-period.js`, `frontend/src/screens/FinancialAnalytics.jsx`). Reporting dates use Asia/Colombo; current invoice balances are not historical period-end balances.
10. **CSV export:** seven report formats, with formula-prefix protection for textual cells. Collection corrections are signed adjustments, and recorded dates are not proof of buyer receipt dates (`backend/src/app.js`, `docs/API.md`).
11. **Security:** current-participant financial privacy, origin checks, bounded session cleanup, authentication timing mitigation and safe logging are described in `docs/SECURITY.md`. Server authorization remains authoritative.
12. **Databases:** PGlite supports isolated development and regular tests; real PostgreSQL suites exercise separate connections and repeatable-read snapshots. Migration and test setup is in `docs/DATABASE.md`.
13. **Automated testing:** regular component and backend tests, isolated PostgreSQL transaction tests, and Playwright browser coverage exercise the implemented workflows. Current results are recorded in `docs/SECURITY.md`; emulated browsers do not replace real devices.
14. **Migrations:** versioned migrations 001–010 are retained; no existing migration was changed for the current reporting and security work.
15. **Languages:** English, Tamil and Sinhala dictionaries have parity checks (`frontend/src/i18n.jsx`); translations have not received native-speaker certification.
16. **Technical limits:** browser storage cannot provide an atomic cross-tab financial lock; rate limiting is process-local; four moderate development dependency entries remain. Historical reconstruction depends on available evidence, and filtered report latency needs further profiling.
17. **Team decisions:** correction reasons are currently visible to authorized invoice participants; confirm whether they may contain confidential Admin information. Confirm production monitoring, retention, distributed rate limiting and deployment policy before enabling them. Independent security and assistive-technology reviews remain outstanding.

## Integration review

At the Phase 8 fetch, `origin/sprint-2-dev` was at `99effaa` and already contained this branch's committed history. Its later Azure deployment and CI work includes `890b503`, `03aa636` and subsequent merges; it overlaps the pending work in `backend/src/app.js`, `README.md`, `docs/API.md` and `package-lock.json`. In particular, integration must retain proxy trust and health probes alongside the financial and security changes. Migrations 001–010 matched the integration branch byte-for-byte. The tests reported here run on the current feature working tree, not the combined integration result; validate again after the team reconciles the branches.

## Demonstration guide

Use a disposable local demonstration database and isolated accounts; do not use production data or enable operational monitoring. Use the documented setup in `README.md` and `docs/DEMO-GUIDE.md`.

1. **Buyer verification:** register a Buyer, show pending status and the bidding restriction, then verify as Admin and show the approved bidding workflow.
2. **Auction Officer:** compare Admin and designated officer access, perform an authorized auction operation and show an unauthorized attempt rejected.
3. **Passwords and sessions:** change a demonstration password, verify prior-session revocation, then sign out and confirm protected access requires authentication.
4. **Commission and payment:** set a rate as Admin, close an eligible auction and show gross, retained rate, commission and seller net. Record a partial payment and then settle the remainder.
5. **Corrections and overdue:** correct an existing payment with a reason, show its original record and correction history, and inspect the changed balance. With a safe overdue fixture, show the status, extend an eligible deadline and compare original and effective deadlines.
6. **Reports:** as Admin choose a period, inspect financial summary, commission, seller earnings, collection adjustments and species, then export a CSV. Explain that net proceeds are not confirmed seller disbursements.
7. **Security:** show an unauthorized reporting request rejected, inspect participant versus nonparticipant financial visibility, switch accounts, and show the recorded validation results.
