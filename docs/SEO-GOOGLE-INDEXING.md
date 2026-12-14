# Phase 1 SEO and Google indexing

Canonical public origin: **https://harborx.duckdns.org/**. The original Azure hostname remains functional. Canonical metadata is a search preference, not a redirect or security boundary. These changes require reviewed deployment; indexing/ranking is not established or guaranteed.

## Implementation and validation

`backend/src/seo-policy.js` shares fixed public metadata with React; never derive canonical URLs from Host headers. Only `/` is included in the sitemap. Homepage anchors are sections, not separate pages. Known private/auth/offline shells and API responses receive server-side noindex; authentication and authorization continue to protect data. Unknown routes return 404, including missing Google verification files. Robots allows crawling the public shell/assets and observing noindex: robots is not access control.

The build renders the existing guest homepage components without database/session access. Vite resolves assets and generates the PWA cache against final homepage HTML. The regular React app mounts over this guest snapshot, intentionally avoiding hydration of browser-local session/language state. There is no crawler-specific alternate content or paid renderer. Initial HTML includes title/description, canonical, social cards and minimal WebSite JSON-LD; client navigation replaces only SEO-owned tags. Existing CSP is preserved without adding unsafe-inline script permission. PNG branding uses existing HarborX artwork. The frontend-only Nginx image also supplies private noindex shells/unknown-route 404s; Azure uses Express route-specific HTML.

Focused HTTP tests cover real built content, content types, private/API noindex, canonical Host stability, known deep links, genuine 404s and exact verification-file contents. They build when dist is absent because CI normally tests before building. Browser checks cover no-JavaScript content, SPA metadata and language selection; existing auth, homepage, branding and PWA tests remain applicable.

## Search Console owner actions

1. Add the **URL-prefix property** `https://harborx.duckdns.org/` at <https://search.google.com/search-console>.
2. Choose **HTML file upload**. The supplied public file `frontend/public/google133a224d692e99ce.html` is included unchanged, with exact content `google-site-verification: google133a224d692e99ce.html`. Confirm this is the file issued for your property; retain it in subsequent releases. Do not supply Google passwords, cookies or access tokens.
3. Release through normal CI, exact-SHA sensitive-content/publication approval and protected staging approval. Retain the file in future images; writing only to an ephemeral running container is insufficient. Confirm its URL returns the exact file with HTTP 200, then click Verify.
4. Submit `https://harborx.duckdns.org/sitemap.xml`. Use URL Inspection/Test live URL on `/`, inspect rendered content and canonical, then request indexing. No Analytics, Tag Manager or paid SEO service is required.
5. Do not overwrite DuckDNS TXT: it is shared across nested names and Azure uses `asuid.harborx.duckdns.org`. HTML verification avoids DNS changes.

Merging to sprint-2-dev runs CI and queues protected CD. This new SHA requires fresh review/publication approval plus an eligible staging reviewer; never bypass the gates. After authorized deployment, check both origins, health, authentication, cookies, canonical/noindex and HTTP status responses. Existing immutable-image, TLS, migration, freshness, promotion and rollback controls remain unchanged.

[Custom domain/renewal](AZURE-CUSTOM-DOMAIN.md) · [Azure runbook](AZURE-STAGING.md)

References: [JavaScript SEO](https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics), [noindex](https://developers.google.com/search/docs/crawling-indexing/block-indexing), [Google ownership](https://support.google.com/webmasters/answer/9008080?hl=en).
