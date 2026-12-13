# Sprint 2 demonstration and viva: four-person guide

Live staging: <https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io>

[Release and rollback evidence](AZURE-STAGING-EVALUATION.md) · [Architecture, security, costs and maintenance](AZURE-STAGING-OPERATIONS.md) · [Local account/workflow guide](DEMO-GUIDE.md)

## Before the evaluation

- Open the live site, [successful push CI](https://github.com/Fish-Harbor-Catch/HarborX/actions/runs/48896363918), [successful automatic CD](https://github.com/Fish-Harbor-Catch/HarborX/actions/runs/48896586981), [observed rollback](https://github.com/Fish-Harbor-Catch/HarborX/actions/runs/48873195478/attempts/2) and [correction PR #30](https://github.com/Fish-Harbor-Catch/HarborX/pull/30) in separate tabs. Keep screenshots/sanitized excerpts for network or Actions-retention failures; label recorded evidence as recorded.
- Expect a scale-to-zero cold start. Open the site a few minutes before speaking and check `/api/health/ready`; do not change minimum replicas or restart it. On university Wi-Fi, use the authorized proxy if terminal connectivity needs it; do not disable certificate verification.
- Staging has `DEMO_SEED=false`. Accounts/passwords in the local demo guide are **local fixtures, not staging login credentials**. Prepare authorized staging accounts privately; never display passwords, cookies, tokens, Azure secrets or billing contact details on the projector. Do not bootstrap another administrator during the presentation.
- Agree which disposable fixture accounts/lots may be changed. Use an isolated local demo database for financial mutations, seeded overdue cases, password/session-revocation exercises and PWA network simulations. Mark the environment visibly. Do not make real payments, delete shared data or mutate another member's records.
- Do not push a demonstration commit, trigger workflows, run migrations, stop Azure, move traffic or perform a live failure injection. Existing successful/failed run evidence proves the release path without disrupting the site.

## Suggested 10-minute allocation

These are presentation slots, not new authorship claims. Keep the team's agreed contribution assignments; Member 3's documented scope is linked below. Each member should rehearse the shared questions as well as their own section.

| Speaker | Time | Show and explain |
| --- | --- | --- |
| Member 1: domain flow | 0:00–2:00 | Explain seller → catch/lot → authorized auction → verified buyer. Show safe browsing and the relevant screens. Explain that server-side role/status checks and transactions enforce rules; a hidden button alone is not security. Use agreed fixtures for any mutation. |
| Member 2: frontend and experience | 2:00–4:00 | Show the deployed React UI, navigation and responsive layout; explain one HTTPS origin for SPA/API. Describe the PWA's supported offline behavior using the [PWA guide](PWA.md), preferably a local demonstration. Do not claim offline financial transactions or that cached screens prove live DB availability. |
| Member 3: authentication, payments and reports | 4:00–6:30 | Use approved accounts to show role-specific access; explain verified buyers, secure sessions/logout and Admin-only reports. On an isolated fixture, show partial payment, correction history and report export. Distinguish commission/seller net from actual disbursement and recorded collection time from proof of payment time. [Contribution/details](SPRINT2_MEMBER3.md). |
| Member 4: deployment and evidence | 6:30–9:00 | Open the live readiness response, show the released SHA/digest/revision, then successful CI → protected CD → verified-TLS migration → candidate Healthy → 100% promotion. Show the prior HTTP 400 and confirmed restoration to `--0000001`, then PR #30's scale-field correction. Explain exact-SHA approval, OIDC and cost controls. |
| All four | 9:00–10:00 | State limitations honestly and answer questions. Finish with the live URL and the recorded successful CI/CD result; do not trigger another deployment. |

## Read-only technical evidence

These checks disclose no runtime secrets and make no infrastructure changes. They can wake an idle app:

```bash
curl --fail --silent --show-error \
  https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io/api/health/live
curl --fail --silent --show-error \
  https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io/api/health/ready
gh run view 48896586981 --repo Fish-Harbor-Catch/HarborX
az containerapp show --subscription a55037a6-8ec2-46d6-94a1-9424885e5e28 \
  -g rg-harborx-staging -n ca-harborx-staging \
  --query properties.configuration.ingress.traffic -o table
```

Do not expand the Azure query to secrets or project credentials. Use the evidence document for full immutable identifiers rather than reading long hashes aloud. The successful deployment completed at **23:34:41 UTC on 11 December / 05:04:41 Asia/Colombo on 12 December 2026**.

## Shared viva answers

| Likely question | Answer every member should understand |
| --- | --- |
| What does CI prove versus CD? | CI tests/builds an exact commit with an isolated PostgreSQL 17 service. CD consumes successful push CI, enforces approval/freshness gates, publishes and deploys that release, then verifies the running revision. A green build alone does not prove deployment. |
| Why this Azure architecture? | Consumption accepts cold starts and idle scale-to-zero for a small six-month university project. One container serves UI/API; persistent PostgreSQL is separate. No dedicated networking/compute or paid logging workspace was added. The cost target is conditional on grants/allowances, not a guarantee. |
| Why a digest as well as a Git SHA? | SHA identifies reviewed source; the registry digest identifies exact built image bytes. Tags can move. Both job and application consume the same immutable image digest. |
| How are publication and deployment approved? | The team approves the exact SHA and sensitive-content review before public GHCR publication. A separate eligible staging reviewer approves the protected job, with self-review blocked and admin bypass disabled. New SHA means a new review/approval. |
| Where are credentials? | Temporary GITHUB_TOKEN publishes packages. Short-lived GitHub OIDC authenticates to Azure using resource-scoped roles without a service-principal password. Runtime DB/JWT secrets stay in Azure secret references; none belongs in Git/frontend/image. |
| Is the database private? | It has a public endpoint restricted to 161 individually approved platform outbound addresses. Some addresses are shared, so authentication and verified TLS remain essential. No unrestricted firewall rule is permitted. |
| Does HTTPS prove database TLS? | No. Browser-to-ingress HTTPS and application-to-PostgreSQL verified TLS are separate connections. The job independently checks PostgreSQL 17, encryption and certificate authorization before migrations. |
| What if a migration fails? | CD stops before candidate promotion. Application traffic remains/restores to the healthy baseline. Schema is not blindly reversed; migrations must be backward compatible and recorded by checksum. |
| What rollback was actually demonstrated? | Attempt 2 of run 48873195478 succeeded in migrations, then Azure rejected unsupported scale fields before a candidate served. The handler restored/confirmed the old revision at 100%; compatibility was independently checked. This was not a destructive DB rollback or every possible outage scenario. |
| What fixed CD? | The deployment request now projects scale to the pinned API's supported min/max/rules fields, excluding cooldownPeriod/pollingInterval. A regression reproduced the old failure; focused tests and corrected real CD passed. |
| Does minimum zero stop spending? | It allows idle app scaling, not an unconditional stop or spending cap. DB/storage, active revisions, requests and jobs can use allowances/credits. The $10 RG budget sends alerts; the target remains $0–5/month. |
| What remains for Sprint 3? | Terraform import/protected state, restore drill, verified proxy/rate-limit behavior, dependency/action upgrades, durable evidence/monitoring and role separation after startup migration refactoring. Changes need review and cost approval where applicable. |

## Be precise about validation

The deployed release passed HTTPS/database health, frontend asset loading, registration/login/logout, secure cookies, session revocation, authenticated reads, Admin-only authorization and cross-origin rejection. Live verification did not perform real payment operations or a backup restore. Four moderate development/build dependency entries and broader independent security/accessibility/load assessments remain; the exact-release review reported zero production dependency advisories. Do not present a cold start, local fixture or historical screenshot as current live business-flow proof.
