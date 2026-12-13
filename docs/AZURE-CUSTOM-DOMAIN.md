# Custom domain and free managed HTTPS

Existing setup verified 12 December 2026; do not recreate infrastructure for SEO.

| Setting | Existing configuration |
| --- | --- |
| Public URL | https://harborx.duckdns.org |
| Original address retained | https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io |
| A record | `harborx.duckdns.org` → environment ingress IP `20.187.178.234`; not DB outbound IPs. No AAAA was present. |
| Ownership TXT | `asuid.harborx.duckdns.org` → `655EB1DEAA229BE80E8936E5D297B58687B3F333AFB6AF3D0B4DFFA825137204` (public identifier, not a password). |
| Managed certificate | `mc-cae-harborx-st-harborx-duckdns--2950`, Succeeded, HTTP validation, SNI binding on the existing app/environment. No private key in Git. |
| Last observed expiry | 12 June 2027, 23:59:59 UTC; verified TLS chain/hostname. A renewal has not yet been observed. |
| CLIENT_ORIGIN | `https://harborx.duckdns.org,https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io` |
| Domain-config revision at setup | `ca-harborx-staging--domain-20261212002435`, Healthy, 100% traffic; same immutable image as release `d2d73b3ef1e3ba33c5ebd9311027a27e08f61dc6`. Historical evidence, not a guarantee this revision remains current. |

HTTP certificate validation succeeded with DuckDNS A/TXT mapping; no CNAME was needed. DuckDNS shares TXT across nested names. Do not overwrite it for Google verification or use a home/router IP updater against Azure's static mapping. Keep DuckDNS tokens out of Git, logs and chat.

Azure manages renewal while requirements remain satisfied. Preserve DNS, ownership TXT, SNI binding and public certificate-validation reachability. Restrictive CAA records must permit DigiCert. Keep the app/revisions active during renewal: minimum-zero Consumption scaling remains allowed, but deactivating every revision is a maintenance stop that can prevent validation. Recheck expiry/provisioning errors before expiry. Do not disable TLS/HTTPS-only ingress or purchase fallback services to troubleshoot.

Cookies remain Secure, HttpOnly, SameSite=Lax and host-only; users sign in separately on the two hostnames. Preserve both exact origins and existing JWT/database secrets. No wildcard CORS, broad cookie Domain or proxy-trust expansion is required.

Normal CD copies the serving template/origins and patches template/image/suffix without replacing domain bindings. Scale remains 0–1, 0.25 vCPU/0.5 GiB, with existing health/rollback safeguards and OIDC scopes. The original Azure URL remains a recovery address. A pre-domain rollback revision may accept only the Azure origin; inspect its settings before promising DuckDNS login after rollback.

Do not rerun bootstrap `baseline` for routine SEO releases: it can reset CLIENT_ORIGIN to the generated Azure origin alone. No DNS or Azure settings are changed by the SEO build. At domain setup both URLs passed HTTPS/database health, registration/login/logout, cookie and origin checks. Synthetic pending buyers were used; sessions were revoked and passwords not persisted. No live financial settlement or renewal is claimed.

[Azure renewal requirements](https://learn.microsoft.com/en-us/azure/container-apps/custom-domains-managed-certificates) · [DuckDNS TXT](https://www.duckdns.org/spec.jsp) · [Google HTML verification](SEO-GOOGLE-INDEXING.md)
