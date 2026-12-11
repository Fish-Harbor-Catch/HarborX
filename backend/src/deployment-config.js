import { isIP } from "node:net";
import { readFileSync } from "node:fs";

// Trust only the immediate ingress socket, and only from explicitly allowed
// addresses. Never traverse client-supplied entries to the left of Azure's IP.
export function configureProxyTrust(
  app,
  value = process.env.TRUST_PROXY_CIDRS || "",
) {
  if (!value.trim()) {
    app.set("trust proxy", false);
    return;
  }
  const addresses = value.split(",").map((entry) => entry.trim());
  for (const entry of addresses) {
    const [address, prefix, ...extra] = entry.split("/");
    const family = isIP(address);
    if (
      !family ||
      extra.length ||
      (prefix !== undefined &&
        (!/^\d+$/.test(prefix) ||
          Number(prefix) < 1 ||
          Number(prefix) > (family === 4 ? 32 : 128)))
    )
      throw new Error(
        "TRUST_PROXY_CIDRS must contain explicit IP addresses or CIDRs; unrestricted ranges are forbidden.",
      );
  }
  app.set("trust proxy", addresses);
  const trustAddress = app.get("trust proxy fn");
  app.set("trust proxy", (address, hop) => hop === 0 && trustAddress(address));
}

// Resolve TLS once, before pg parses the URL. SSL URL parameters otherwise
// replace pg's ssl object, potentially discarding verification or custom CAs.
export function postgresPoolConfig(connectionString, env = process.env) {
  let url;
  try {
    url = new URL(connectionString);
    if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error();
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL URL.");
  }
  for (const key of url.searchParams.keys()) {
    if (
      /^(ssl|uselibpqcompat)/i.test(key) &&
      !["sslmode", "sslrootcert"].includes(key)
    )
      throw new Error(
        "Unsupported PostgreSQL TLS URL option; use DATABASE_SSL_MODE and DATABASE_SSL_CA_FILE.",
      );
  }
  for (const key of ["sslmode", "sslrootcert"])
    if (url.searchParams.getAll(key).length > 1)
      throw new Error("Duplicate PostgreSQL TLS URL options are forbidden.");
  const urlMode = url.searchParams.get("sslmode");
  const mode = env.DATABASE_SSL_MODE || urlMode || env.PGSSLMODE || "disable";
  if (env.DATABASE_SSL_MODE && urlMode && env.DATABASE_SSL_MODE !== urlMode)
    throw new Error("Conflicting PostgreSQL TLS modes in environment and URL.");
  if (!["disable", "verify-full"].includes(mode))
    throw new Error(
      "PostgreSQL TLS mode must be disable (local only) or verify-full.",
    );
  const urlCA = url.searchParams.get("sslrootcert");
  if (env.DATABASE_SSL_CA_FILE && urlCA && env.DATABASE_SSL_CA_FILE !== urlCA)
    throw new Error("Conflicting PostgreSQL CA files in environment and URL.");
  const caFile = env.DATABASE_SSL_CA_FILE || urlCA;
  if (mode === "disable" && caFile)
    throw new Error("A PostgreSQL CA file requires verify-full TLS mode.");
  if (mode === "verify-full" && env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
    throw new Error(
      "PostgreSQL TLS requires certificate verification; remove NODE_TLS_REJECT_UNAUTHORIZED=0.",
    );
  url.searchParams.delete("sslmode");
  url.searchParams.delete("sslrootcert");
  const ssl =
    mode === "verify-full"
      ? {
          rejectUnauthorized: true,
          minVersion: "TLSv1.2",
          ...(caFile ? { ca: readFileSync(caFile, "utf8") } : {}),
        }
      : false;
  return {
    connectionString: url.href,
    max: 10,
    ssl,
    connectionTimeoutMillis: 5000,
  };
}
