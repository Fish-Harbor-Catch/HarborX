import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { WORKSPACE_ROUTES } from "../src/app/route-config.js";
import { pageSeo } from "../../backend/src/seo-policy.js";
test("server SEO route policy covers every actual protected React route", () => {
  for (const route of WORKSPACE_ROUTES) {
    const seo = pageSeo(route.path);
    assert.equal(seo.notFound, false, route.path);
    assert.equal(seo.index, false);
  }
  for (const path of [
    "/constructor/foo",
    "/__proto__/foo",
    "/buyer/users",
    "/admin/catches",
  ])
    assert.equal(pageSeo(path).notFound, true, path);
});
test("search/social PNG assets have correct dimensions and favicon uses existing brand artwork", async () => {
  const preview = await sharp(
    new URL("../public/social-preview.png", import.meta.url).pathname,
  ).metadata();
  assert.deepEqual([preview.width, preview.height], [1200, 630]);
  const original = await sharp(
    new URL("../src/harborx-icon.svg", import.meta.url).pathname,
  )
    .resize(96, 96)
    .raw()
    .toBuffer();
  const favicon = await sharp(
    new URL("../public/favicon-96.png", import.meta.url).pathname,
  )
    .raw()
    .toBuffer();
  assert.deepEqual(favicon, original);
});
