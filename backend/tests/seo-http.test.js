import { test, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { existsSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { pageSeo, SITE_URL } from "../src/seo-policy.js";
// CI normally tests before its build step; exercise real production HTML here too.
if (!existsSync(new URL("../../frontend/dist/index.html", import.meta.url)))
  execFileSync("npm", ["run", "build"], {
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
    stdio: "pipe",
  });
const app = createApp(
  { kind: "postgresql", query: async () => ({ rows: [{ ok: 1 }] }) },
  { testing: true },
);
const dist = new URL("../../frontend/dist/", import.meta.url);
const fixture = new URL("googleseotestfixture.html", dist);
after(() => {
  try {
    unlinkSync(fixture);
  } catch {}
});
test("production homepage has meaningful HTML, one canonical, valid JSON-LD and branding without JS", async () => {
  const r = await request(app).get("/").expect(200);
  assert.match(r.text, /<h1[^>]*>Connecting Sri Lanka/);
  assert.match(r.text, /Catch\. Connect\. Trade\.|digital markets/);
  assert.equal((r.text.match(/rel="canonical"/g) || []).length, 1);
  assert.match(r.text, new RegExp(SITE_URL.replaceAll(".", "\\.") + "/"));
  const data = JSON.parse(
    r.text.match(
      /<script[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/s,
    )[1],
  );
  assert.equal(data["@type"], "WebSite");
  assert.equal(data.url, SITE_URL + "/");
  assert.match(r.text, /og:image/);
  assert.match(r.text, /twitter:card/);
  assert.match(r.text, /favicon-96\.png/);
  assert.equal(r.headers["x-robots-tag"], undefined);
  assert.ok(
    !r.headers["content-security-policy"].includes(
      "script-src 'self' 'unsafe-inline'",
    ),
  );
});
test("real robots and XML sitemap exclude private and hash routes", async () => {
  const r = await request(app)
    .get("/robots.txt")
    .expect(200)
    .expect("Content-Type", /text\/plain/);
  assert.match(r.text, /Sitemap: https:\/\/harborx.duckdns.org\/sitemap.xml/);
  const s = await request(app)
    .get("/sitemap.xml")
    .expect(200)
    .expect("Content-Type", /xml/);
  assert.equal((s.text.match(/<loc>/g) || []).length, 1);
  assert.ok(!s.text.includes("/login"));
});
test("direct links to public sections serve the correct app shell", async () => {
  for (const [path, title] of [
    ["/about", "About Us"],
    ["/services", "Services"],
    ["/gallery", "Gallery"],
    ["/contact", "Contact Us"],
    ["/how-it-works", "How It Works"],
  ]) {
    const response = await request(app).get(path).expect(200);
    assert.ok(response.text.includes(`>${title} | HarborX</title>`), path);
  }
});
test("all known private routes and auth shells are noindex and unknown routes are 404", async () => {
  const paths = [
    "/login",
    "/register",
    "/offline",
    "/admin/reports",
    "/seller/catches",
    "/buyer/dashboard",
    "/buyer/won",
    "/login/",
    "/buyer/dashboard/",
  ];
  for (const path of paths) {
    const r = await request(app).get(path).expect(200);
    assert.equal(r.headers["x-robots-tag"], "noindex");
    assert.match(r.text, /<meta[^>]*name="robots"[^>]*noindex/);
    assert.ok(!r.text.includes('rel="canonical"'));
    assert.ok(!r.text.includes("<h1"));
    assert.match(r.text, new RegExp(pageSeo(path).title.replace("|", "\\|")));
  }
  for (const p of [
    "/not-real",
    "/constructor/foo",
    "/__proto__/foo",
    "/buyer/not-real",
    "/missing.js",
    "/googlemissing.html",
    "/api/not-real",
  ])
    await request(app).get(p).expect(404);
  await request(app)
    .head("/buyer/dashboard")
    .expect("X-Robots-Tag", "noindex")
    .expect(200);
  await request(app)
    .get("/api/auth/me")
    .expect("X-Robots-Tag", "noindex")
    .expect(401);
  await request(app)
    .get("/api/health/ready")
    .expect("X-Robots-Tag", "noindex")
    .expect(200);
});
test("Google ownership files return exact content, not the SPA fallback", async () => {
  const value = "google-site-verification: googleseotestfixture.html";
  writeFileSync(fixture, value);
  const r = await request(app).get("/googleseotestfixture.html").expect(200);
  assert.equal(r.text, value);
});
test("both hosts use the fixed canonical rather than untrusted Host input", async () => {
  for (const host of [
    "harborx.duckdns.org",
    "ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io",
    "attacker.invalid",
  ]) {
    const r = await request(app).get("/").set("Host", host).expect(200);
    assert.match(r.text, /href="https:\/\/harborx.duckdns.org\/"/);
  }
});

test("PWA index URL retains the exact built guest shell while remaining noindex", async () => {
  const r = await request(app)
    .get("/index.html")
    .expect(200)
    .expect("X-Robots-Tag", "noindex");
  assert.equal(r.text, readFileSync(new URL("index.html", dist), "utf8"));
});

test("supplied Search Console file is copied byte-for-byte and publicly served on both hosts", async () => {
  const filename = "google133a224d692e99ce.html";
  const expected = Buffer.from(
    "google-site-verification: google133a224d692e99ce.html",
  );
  const source = readFileSync(
    new URL(`../../frontend/public/${filename}`, import.meta.url),
  );
  const built = readFileSync(new URL(filename, dist));
  assert.deepEqual(source, expected);
  assert.deepEqual(built, expected);
  for (const host of [
    "harborx.duckdns.org",
    "ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io",
  ]) {
    const response = await request(app)
      .get(`/${filename}`)
      .set("Host", host)
      .expect(200)
      .expect("Content-Type", /text\/html/);
    assert.equal(response.text, expected.toString());
    assert.equal(response.headers.location, undefined);
    assert.equal(response.headers["set-cookie"], undefined);
    await request(app).head(`/${filename}`).set("Host", host).expect(200);
  }
});
