import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { createSecureContext, TLSSocket } from "node:tls";
import { once } from "node:events";
import pg from "pg";
import { postgresPoolConfig } from "../src/deployment-config.js";

test("PostgreSQL TLS handshake verifies the CA and hostname", async (t) => {
  // A disposable TLS fixture implements only PostgreSQL's SSL negotiation.
  // It never connects to PostgreSQL or executes any migrations.
  const directory = mkdtempSync(join(tmpdir(), "harborx-tls-"));
  const key = join(directory, "server.key");
  const cert = join(directory, "server.pem");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-keyout",
      key,
      "-out",
      cert,
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
    ],
    { stdio: "ignore" },
  );
  const context = createSecureContext({
    key: readFileSync(key),
    cert: readFileSync(cert),
  });
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    socket.once("data", () => {
      socket.write("S");
      const secure = new TLSSocket(socket, {
        isServer: true,
        secureContext: context,
      });
      sockets.add(secure);
      secure.on("close", () => sockets.delete(secure));
      secure.on("error", () => {});
      secure.once("secure", () => {
        const payload = Buffer.from(
          "SFATAL\0C28000\0Mfixture TLS accepted\0\0",
        );
        const header = Buffer.alloc(5);
        header.write("E");
        header.writeInt32BE(payload.length + 4, 1);
        secure.end(Buffer.concat([header, payload]));
      });
    });
  });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `postgresql://fixture@localhost:${server.address().port}/harborx_test`;
  async function connect(target, env) {
    const client = new pg.Client(
      postgresPoolConfig(target, { DATABASE_SSL_MODE: "verify-full", ...env }),
    );
    try {
      await client.connect();
    } finally {
      await client.end();
    }
  }
  await assert.rejects(
    connect(url, {}),
    (error) => error.code === "DEPTH_ZERO_SELF_SIGNED_CERT",
  );
  await assert.rejects(
    connect(url, { DATABASE_SSL_CA_FILE: cert }),
    /fixture TLS accepted/,
  );
  await assert.rejects(
    connect(url.replace("localhost", "127.0.0.1"), {
      DATABASE_SSL_CA_FILE: cert,
    }),
    (error) => error.code === "ERR_TLS_CERT_ALTNAME_INVALID",
  );
});
