# Sprint 2 Azure deployment and rollback evidence

Live application: <https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io>

Recorded verification: **2026-12-11 23:36:58 UTC / 12 December 05:06:58 Asia/Colombo**. This documentation handoff does not deploy another release.

| Release record | Verified value |
| --- | --- |
| Source SHA | `d2d73b3ef1e3ba33c5ebd9311027a27e08f61dc6` |
| Image digest | `sha256:46f9acbf44b173d29e82a24a76d0dd8d6b95fd7aa4aa7aab441b2778227d3d93` |
| Serving revision | `ca-harborx-staging--sd2d73b3ef1e3-r48896586981-1`, Healthy, named 100% traffic |
| Push CI | [48896363918 — success](https://github.com/Fish-Harbor-Catch/HarborX/actions/runs/48896363918) |
| Automatic CD | [48896586981 — success, attempt 1](https://github.com/Fish-Harbor-Catch/HarborX/actions/runs/48896586981) |
| Initial bootstrap publication | [48875839733, attempt 2](https://github.com/Fish-Harbor-Catch/HarborX/actions/runs/48875839733/attempts/2); initial baseline/migration execution `job-harborx-migrate-lcnxs6r` |

[Architecture, approvals, security, costs and maintenance](AZURE-STAGING-OPERATIONS.md) · [Four-person demo/viva](SPRINT2-DEMO-VIVA.md) · [Detailed runbook](AZURE-STAGING.md)

## Observed live rollback

Evidence run: [Azure staging 48873195478, attempt 2](https://github.com/Fish-Harbor-Catch/HarborX/actions/runs/48873195478/attempts/2).

| Check | Observed result |
| --- | --- |
| Release | `e178f7b47e7d37d82eb69eea674b2601e9531bae` |
| OIDC | `azure/login@v2` succeeded; the resource-scoped federated identity authenticated without a client secret. |
| TLS probe | `job-harborx-migrate-31d4bwp` succeeded, 2026-12-11 23:03:16–23:03:44 UTC. The probe requires PostgreSQL 17, encrypted and certificate-authorized TLS, and the configured database. |
| Migrations | `job-harborx-migrate-dlg5v3k` succeeded, 2026-12-11 23:03:54–23:04:25 UTC. |
| Candidate update | At 23:04:30 UTC, API `2024-03-01` rejected `cooldownPeriod` and `pollingInterval` copied from the newer CLI response, with HTTP 400. |
| Traffic rollback | The failure handler restored `ca-harborx-staging--0000001`; subsequent Azure reads confirmed this healthy revision had 100% traffic. The failed job finished at 23:04:50 UTC. |
| Database rollback | No schema reversal was attempted. A later read-only execution, `job-harborx-migrate-q561ayc`, verified every migration checksum and authentication schema against the actual serving image. |

Serving baseline image:

```text
ghcr.io/fish-harbor-catch/harborx@sha256:6e27d864f30f332be92997e7847f4200b4462d8f858ca3fadbf23474f9e3d12f
```

The failed CD attempt's migration image was:

```text
ghcr.io/fish-harbor-catch/harborx@sha256:8fba8ebc7ff58fd2fc28815403ce5d96d29851d856e179db01f3055fbc3394f6
```

Both images were built from the same reviewed release SHA. The restored serving revision remained compatible with the committed migrations.

This demonstrates a real failure-path traffic restoration and healthy service recovery. The candidate PATCH was rejected before a new candidate could serve traffic; it does not demonstrate recovery from every possible failure or a database schema rollback. Separate focused tests cover candidate-health failure and post-promotion failure.

## Corrected automatic CD verification

[PR #30](https://github.com/Fish-Harbor-Catch/HarborX/pull/30) projects the outgoing scale object to the pinned API's supported `minReplicas`, `maxReplicas`, and `rules` fields. Other template settings, secret references, probes, HTTPS ingress, named traffic rules, freshness checks, and rollback handling remain intact. Scale remains 0–1 replicas at 0.25 vCPU / 0.5 GiB per replica.

The new regression failed against the original script. All 10 focused deployment tests passed with the correction, including migration failure, candidate failure, stale-release rejection, and post-promotion rollback cases. Required PR CI passed.

Corrected merge SHA: `d2d73b3ef1e3ba33c5ebd9311027a27e08f61dc6`.

Push CI: [48896363918](https://github.com/Fish-Harbor-Catch/HarborX/actions/runs/48896363918) passed, including frontend/backend tests, PostgreSQL integration tests, production build, and Docker builds.

Corrected CD run: [48896586981](https://github.com/Fish-Harbor-Catch/HarborX/actions/runs/48896586981), automatically triggered by successful push CI, **succeeded** on its first attempt. The deployment job ran from 2026-12-11 23:31:03 to 23:34:41 UTC. No duplicate workflow or manual traffic promotion was used.

The corrected run's actor is `kpavith-dev`. Self-review prevention remains enabled. `Sanjith-ux`, an eligible configured reviewer, approved the staging deployment. Administrator bypass remained disabled. Publication approval and the protected deployment approval were enforced as separate gates.

The corrected SHA's [publication approval by kpavith-dev](https://github.com/Fish-Harbor-Catch/HarborX/pull/30#issuecomment-7638621569) was verified against release `d2d73b3ef1e3ba33c5ebd9311027a27e08f61dc6` and review SHA-256 `0f2ae3598329466be0b151d980fa30f239e20fe5c402eede4dce3b67035d4e72`, then recorded in the staging publication variables before deployment approval. The refreshed review found no actual credentials and zero production dependency advisories.

| Final check | Result |
| --- | --- |
| OIDC | `azure/login@v2` succeeded at 23:31:13 UTC. |
| Image publication | GITHUB_TOKEN publication and anonymous-pull gate succeeded; the immutable digest below is deployed. An independent anonymous registry request retrieved the manifest and verified its content hash. |
| Verified-TLS probe | `job-harborx-migrate-ug2f8lv` succeeded, 23:32:27–23:32:52 UTC. |
| Migrations | `job-harborx-migrate-uel77sq` succeeded, 23:33:04–23:33:32 UTC, using `node backend/scripts/migrate.js` and the deployed digest. |
| Corrected update | Azure accepted the template PATCH with only supported scale properties. No unsupported-scale HTTP 400 occurred. |
| Candidate | `ca-harborx-staging--sd2d73b3ef1e3-r48896586981-1` is active and Healthy. |
| Promotion | Azure shows exactly 100% traffic on that named revision; provisioning state is Succeeded. |
| Limits | Minimum 0, maximum 1 replica; 0.25 vCPU / 0.5 GiB. HTTPS-only ingress (`allowInsecure=false`). |
| Rollback target | `ca-harborx-staging--0000001` remains active and Healthy. No additional rollback drill or manual traffic change was performed. |
| Post-promotion functionality | HTTPS/security headers, database-backed probes, registration, login, logout, secure cookies, session revocation, authenticated reads, administrator-only authorization, cross-origin rejection and frontend entry JavaScript/CSS loading passed. |

Deployed immutable image:

```text
ghcr.io/fish-harbor-catch/harborx@sha256:46f9acbf44b173d29e82a24a76d0dd8d6b95fd7aa4aa7aab441b2778227d3d93
```

## Live verification endpoints

- [Health and PostgreSQL backend](https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io/api/health)
- [Database-backed readiness](https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io/api/health/ready)
- [Liveness](https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io/api/health/live)

Post-promotion live checks used synthetic staging data and did not perform real payment operations. Synthetic sessions were revoked, and their temporary local password file was removed. The same checks had previously passed on the restored baseline. This evidence demonstrates the current CI-triggered automated CD path and the previous observed rollback; it does not establish every future release's compatibility or reverse database migrations.


## Financial evidence and retention

The read-only HarborX RG Cost Management query at 2026-12-11 23:43 UTC returned USD 0.00 month-to-date (PostgreSQL row); the existing USD 10/month RG budget also reported USD 0.00, with enabled 50/80/100% alerts. Billing can lag and other service rows were absent. The linked subscription billing profile returned USD 92.44 estimated credit after USD 7.56 pending eligible charges (USD 100.00 current balance). This is shared credit, not a HarborX allocation or a free-entitlement meter. Neither result establishes a future zero bill or a spending cap. See the [cost checkpoint and limitations](AZURE-STAGING-OPERATIONS.md#cost-and-remaining-credit-checkpoint). Raw billing responses and personal account identifiers remain outside Git.

Actions links and sanitized execution identifiers are the shared evidence. Local temporary receipts and sensitive-content review files are not committed. Preserve the approved review checksum and sanitized run summaries in team-approved durable storage before local/Actions retention expires; do not rewrite the approved review artifact or archive secrets. These documentation changes are not part of the deployed release SHA and need no new deployment to demonstrate that release.
