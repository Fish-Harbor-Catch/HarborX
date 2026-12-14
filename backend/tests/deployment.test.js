import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import request from "supertest";
import pg from "pg";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";
import {
  configureProxyTrust,
  postgresPoolConfig,
} from "../src/deployment-config.js";

function withProxy(value, fn) {
  const previous = process.env.TRUST_PROXY_CIDRS;
  try {
    process.env.TRUST_PROXY_CIDRS = value;
    return fn();
  } finally {
    if (previous === undefined) delete process.env.TRUST_PROXY_CIDRS;
    else process.env.TRUST_PROXY_CIDRS = previous;
  }
}
const db = { kind: "postgresql", query: async () => ({ rows: [] }) };
const url = "postgresql://test:fixture@localhost/harborx_test";

test("proxy trust is off locally, rejects unsafe input and trusts only one allowlisted hop", async () => {
  for (const value of [
    "true",
    "1",
    "*",
    "0.0.0.0/0",
    "::/0",
    "loopback",
    "10.0.0.1/33",
    "10.0.0.1,",
    "not-an-ip",
  ])
    assert.throws(
      () => configureProxyTrust(express(), value),
      /TRUST_PROXY_CIDRS/,
    );
  for (const [value, expected] of [
    ["", "::ffff:127.0.0.1"],
    ["10.20.0.0/24", "::ffff:127.0.0.1"],
    ["127.0.0.1/32", "203.0.113.8"],
  ]) {
    const app = express();
    configureProxyTrust(app, value);
    app.get("/", (req, res) => res.json({ ip: req.ip }));
    const response = await request(app)
      .get("/")
      .set("X-Forwarded-For", "192.0.2.99, 203.0.113.8");
    assert.equal(
      response.body.ip.replace(/^::ffff:/, ""),
      expected.replace(/^::ffff:/, ""),
    );
  }
  const app = express();
  configureProxyTrust(app, "127.0.0.1/32,::1/128");
  const trust = app.get("trust proxy fn");
  assert.equal(trust("::ffff:127.0.0.1", 0), true);
  assert.equal(trust("127.0.0.1", 1), false);
  assert.equal(trust("203.0.113.9", 0), false);
});

test("real auth limiter separates clients and cannot be bypassed with spoofed leftmost IPs", async () => {
  const app = withProxy("127.0.0.1/32", () => createApp(db));
  for (let i = 0; i < 40; i++)
    assert.equal(
      (
        await request(app)
          .post("/api/auth/login")
          .set("X-Forwarded-For", `192.0.2.${i + 1}, 203.0.113.8`)
          .send({})
      ).status,
      400,
    );
  assert.equal(
    (
      await request(app)
        .post("/api/auth/login")
        .set("X-Forwarded-For", "192.0.2.200, 203.0.113.8")
        .send({})
    ).status,
    429,
  );
  assert.equal(
    (
      await request(app)
        .post("/api/auth/login")
        .set("X-Forwarded-For", "203.0.113.9")
        .send({})
    ).status,
    400,
  );
});

test("health probes bypass exhausted API limits; liveness is database-independent", async () => {
  let calls = 0;
  let failing = false;
  const app = withProxy("", () =>
    createApp({
      ...db,
      query: async (sql) => {
        calls++;
        if (failing) throw new Error("private connection details");
        // The legacy health response now reads the persisted commission setting.
        return {
          rows: sql.startsWith("SELECT commission_rate FROM harbor_settings")
            ? [{ commission_rate: 5 }]
            : [],
        };
      },
    }),
  );
  for (let i = 0; i < 300; i++)
    assert.equal((await request(app).get("/api/not-found")).status, 404);
  assert.equal((await request(app).get("/api/not-found")).status, 429);
  const before = calls;
  assert.equal((await request(app).get("/api/health/live")).status, 200);
  assert.equal(calls, before);
  for (const path of ["/api/health", "/api/health/ready", "/api/health/live"]) {
    const response = await request(app).get(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.headers["ratelimit"], undefined);
    assert.equal((await request(app).head(path)).status, 200);
  }
  failing = true;
  assert.deepEqual((await request(app).get("/api/health/ready")).body, {
    status: "unavailable",
  });
  assert.equal((await request(app).get("/api/health/ready")).status, 503);
  assert.equal((await request(app).get("/api/health/live")).status, 200);
  failing = false;
  assert.equal((await request(app).get("/api/health/ready")).status, 200);
});

test("readiness times out and shares a stalled database check", async () => {
  let calls = 0;
  const app = withProxy("", () =>
    createApp({
      ...db,
      query: () => {
        calls++;
        return new Promise(() => {});
      },
    }),
  );
  const responses = await Promise.all([
    request(app).get("/api/health/ready"),
    request(app).get("/api/health/ready"),
  ]);
  assert.deepEqual(
    responses.map((r) => r.status),
    [503, 503],
  );
  assert.equal(calls, 1);
  assert.equal((await request(app).get("/api/health/live")).status, 200);
});

test("TLS preserves local defaults and pg receives verified TLS without URL overrides", () => {
  assert.equal(postgresPoolConfig(url, {}).ssl, false);
  for (const [target, env] of [
    [url, { DATABASE_SSL_MODE: "verify-full" }],
    [`${url}?sslmode=verify-full`, {}],
    [url, { PGSSLMODE: "verify-full" }],
  ]) {
    const config = postgresPoolConfig(target, env);
    const client = new pg.Client(config);
    assert.equal(client.connectionParameters.ssl.rejectUnauthorized, true);
    assert.equal(client.connectionParameters.ssl.minVersion, "TLSv1.2");
    assert.equal(
      new URL(config.connectionString).searchParams.has("sslmode"),
      false,
    );
  }
  assert.equal(postgresPoolConfig(`${url}?sslmode=disable`, {}).ssl, false);
  for (const query of [
    "sslmode=no-verify",
    "sslmode=prefer",
    "sslmode=verify-ca",
    "ssl=false",
    "uselibpqcompat=true",
    "sslmode=verify-full&sslmode=disable",
  ])
    assert.throws(() => postgresPoolConfig(`${url}?${query}`, {}), /TLS/);
  assert.throws(
    () =>
      postgresPoolConfig(`${url}?sslmode=disable`, {
        DATABASE_SSL_MODE: "verify-full",
      }),
    /Conflicting/,
  );
  assert.throws(
    () =>
      postgresPoolConfig(url, {
        DATABASE_SSL_MODE: "verify-full",
        NODE_TLS_REJECT_UNAUTHORIZED: "0",
      }),
    /verification/,
  );
  assert.throws(
    () => postgresPoolConfig("secret-invalid-url", {}),
    (error) => !error.message.includes("secret-invalid-url"),
  );
});

test("custom CA is passed through pg without allowing verification overrides", () => {
  const directory = mkdtempSync(join(tmpdir(), "harborx-ca-"));
  const caFile = join(directory, "ca.pem");
  try {
    writeFileSync(caFile, "test-ca-content");
    const config = postgresPoolConfig(url, {
      DATABASE_SSL_MODE: "verify-full",
      DATABASE_SSL_CA_FILE: caFile,
    });
    assert.equal(
      new pg.Client(config).connectionParameters.ssl.ca,
      "test-ca-content",
    );
    assert.equal(
      new pg.Client(config).connectionParameters.ssl.rejectUnauthorized,
      true,
    );
    assert.throws(
      () => postgresPoolConfig(url, { DATABASE_SSL_CA_FILE: caFile }),
      /requires/,
    );
    assert.throws(
      () =>
        postgresPoolConfig(url, {
          DATABASE_SSL_MODE: "verify-full",
          DATABASE_SSL_CA_FILE: join(directory, "missing"),
        }),
      /ENOENT/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
