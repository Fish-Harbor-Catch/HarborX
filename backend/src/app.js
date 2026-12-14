import express from "express";
import { configureProxyTrust } from "./deployment-config.js";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import jwt from "jsonwebtoken";
import { randomUUID, randomBytes } from "node:crypto";
import { pageSeo, routeHtml } from "./seo-policy.js";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z, ZodError } from "zod";
import {
  and, desc, DrizzleQueryError, eq, getTableColumns, gt, notInArray, or, sql,
} from "drizzle-orm";
import {
  auditEvents, authSessions, bids, harborSettings, lots, paymentCorrections,
  paymentDeadlineExtensions, payments, users,
} from "./schema.js";
import { hashPassword, checkPassword, publicUser } from "./security.js";
import { reconstructPaymentHistory } from "./payment-overdue-history.js";
import { financialReport } from "./reports.js";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (condition, status, message) => {
  if (condition) throw new HttpError(status, message);
};
const uuid = z.string().uuid();
const maxPhotoBytes = 5 * 1024 * 1024;
const catchPhoto = z.object({
  mime_type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: z
    .base64()
    .min(1)
    .max(Math.ceil(maxPhotoBytes / 3) * 4),
});
const catchJson = express.json({ limit: "7mb" });
const databaseNow = sql`now()`;
const { password_hash: _passwordHash, ...publicUserColumns } = getTableColumns(users);
const auditSummary = {
  action: auditEvents.action,
  detail: auditEvents.detail,
  created_at: auditEvents.created_at,
};
const financialAuditActions = ["Payment recorded", "Payment corrected", "Payment deadline extended"];
const paymentSummary = {
  id: payments.id,
  lot_id: payments.lot_id,
  amount: payments.amount,
  reference: payments.reference,
  method: payments.method,
};
const money = z.coerce
  .number()
  .positive()
  .max(10000000)
  .refine(
    (v) => Math.abs(v * 100 - Math.round(v * 100)) < 0.00001,
    "Use at most two decimal places.",
  );
const catchSchema = z.object({
  species: z.enum([
    "Yellowfin Tuna",
    "Skipjack Tuna",
    "Sardine",
    "Seer Fish",
    "Prawns",
    "Mackerel",
    "Other",
  ]),
  grade: z.enum(["A", "B", "C"]),
  weight: money.max(50000),
  base_price: money,
  min_increment: money.default(50),
  harbor: z.enum([
    "Dikkowita",
    "Negombo",
    "Galle",
    "Mirissa",
    "Trincomalee",
    "Beruwala",
  ]),
  boat_name: z.string().trim().min(2).max(100),
  arrival_at: z.iso.datetime(),
  notes: z.string().max(1000).default(""),
  photo: catchPhoto.nullish(),
  image_key: z
    .enum(["tuna", "sardine", "seer", "prawns", "mackerel"])
    .default("tuna"),
});
export function createApp(
  db,
  {
    secret = process.env.JWT_SECRET || randomBytes(48).toString("hex"),
    testing = false,
    monitoringPreview = process.env.PAYMENT_MONITORING_PREVIEW,
  } = {},
) {
  const app = express();
  const correctionColumns = {
    ...getTableColumns(paymentCorrections),
    // Match the JSON representation previously returned by each driver.
    sequence_no: sql`${paymentCorrections.sequence_no}::text`
      .mapWith(db.kind === "embedded-postgresql" ? Number : String),
  };
  configureProxyTrust(app);
  const production = process.env.NODE_ENV === "production";
  const previewEnabled = !production && (testing || ["development", "test"].includes(process.env.NODE_ENV)) && monitoringPreview === "true";
  const secureCookie = production && process.env.COOKIE_SECURE !== "false";
  // Use the same password verification work for missing and disabled accounts.
  const dummyPasswordHash = hashPassword(randomBytes(32).toString("hex"));
  const origins = (
    process.env.CLIENT_ORIGIN || "http://localhost:5173,http://127.0.0.1:5173"
  )
    .split(",")
    .map((x) => x.trim());
  const commissionRate = Number(process.env.COMMISSION_RATE || 5);
  if (
    !Number.isFinite(commissionRate) ||
    commissionRate < 0 ||
    commissionRate > 100
  )
    throw new Error("Invalid commission or payment due configuration.");
  // Indexing controls are independent of authentication/authorization.
  app.use((req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/') || /^\/(?:admin|seller|buyer)(?:\/|$)/.test(req.path) || ['/login','/register','/offline','/public-home/image-credits.html'].includes(req.path.replace(/\/$/, '')))
      res.set('X-Robots-Tag', 'noindex');
    next();
  });
  app.disable("x-powered-by");
  app.use(
    helmet({
      strictTransportSecurity: production && secureCookie ? { maxAge: 15552000 } : false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'self'"],
          // Safari upgrades even localhost assets to HTTPS with this directive.
          // Keep production enforcement; local HTTP development has no TLS server.
          upgradeInsecureRequests: production ? [] : null,
        },
      },
    }),
  );
  const trustedOrigin = (origin, req) => {
    if (origins.includes(origin)) return true;
    try {
      const u = new URL(origin);
      return (
        u.origin === origin && u.protocol === `${req.protocol}:` && u.host === req.get("host")
      );
    } catch {
      return false;
    }
  };
  const originAllowed = (req) => !req.headers.origin || trustedOrigin(req.headers.origin, req);
  app.use(
    cors((req, cb) =>
      cb(null, { origin: originAllowed(req), credentials: true }),
    ),
  );
  const json = express.json({ limit: "100kb" });
  app.use((req, res, next) => {
    const isCatchWrite =
      (req.method === "POST" && /^\/api\/lots\/?$/i.test(req.path)) ||
      (req.method === "PATCH" && /^\/api\/lots\/[^/]+\/?$/i.test(req.path));
    return isCatchWrite ? next() : json(req, res, next);
  });
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      if (!originAllowed(req) || (!req.headers.origin && req.get("sec-fetch-site") === "cross-site"))
        return next(new HttpError(403, "This browser origin is not allowed."));
      if (!req.headers.origin && req.get("referer")) {
        let origin;
        try { origin = new URL(req.get("referer")).origin; } catch { return next(new HttpError(403, "This browser origin is not allowed.")); }
        if (!trustedOrigin(origin, req)) return next(new HttpError(403, "This browser origin is not allowed."));
      }
    }
    next();
  });
  // Register probes before the API limiter; GET also supports HEAD in Express.
  app.get("/api/health/live", (req, res) => res.json({ status: "ok" }));
  let pendingReadiness;
  app.get("/api/health/ready", async (req, res) => {
    let timer;
    try {
      // Share a stalled check so repeated probes cannot exhaust the pool.
      pendingReadiness ??= Promise.resolve()
        .then(() => db.query("SELECT 1"))
        .finally(() => {
          pendingReadiness = undefined;
        });
      await Promise.race([
        pendingReadiness,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Readiness timeout")),
            2000,
          );
        }),
      ]);
      res.json({ status: "ok" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    } finally {
      clearTimeout(timer);
    }
  });
  if (!testing)
    app.use(
      "/api",
      rateLimit({
        // The legacy health response remains available and unthrottled.
        skip: (req) =>
          ["GET", "HEAD"].includes(req.method) &&
          /^\/health\/?$/i.test(req.path),
        windowMs: 60000,
        limit: 300,
        standardHeaders: "draft-8",
        legacyHeaders: false,
      }),
    );
  const authLimit = testing
    ? (req, res, next) => next()
    : rateLimit({
        windowMs: 15 * 60000,
        limit: 40,
        message: {
          error: "Too many attempts. Please try again in 15 minutes.",
        },
      });
  const route = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);
  const session = route(async (req, res, next) => {
    const cookies = Object.fromEntries(
      (req.headers.cookie || "").split(";").map((x) => x.trim().split("=")),
    );
    const token = cookies.harborx_session;
    fail(!token, 401, "Please log in to continue.");
    let payload;
    try {
      payload = jwt.verify(token, secret, { algorithms: ["HS256"] });
    } catch {
      throw new HttpError(401, "Your session expired. Please log in again.");
    }
    fail(typeof payload.sub !== "string" || !uuid.safeParse(payload.sub).success || typeof payload.sid !== "string" || !uuid.safeParse(payload.sid).success, 401, "Your session expired. Please log in again.");
    const [u] = await db.withOrm((orm) =>
      orm.select(publicUserColumns).from(users)
        .innerJoin(authSessions, eq(authSessions.user_id, users.id))
        .where(and(eq(users.id, payload.sub), eq(authSessions.id, payload.sid), gt(authSessions.expires_at, databaseNow))),
    );
    fail(!u || !u.active, 401, "This account is unavailable.");
    req.user = publicUser(u);
    req.sessionId = payload.sid;
    next();
  });
  const roles =
    (...allowed) =>
    (req, res, next) =>
      allowed.includes(req.user.role)
        ? next()
        : next(new HttpError(403, "Your role cannot perform this action."));
  const auctionOperator = (req, res, next) =>
    req.user.role === "admin" && req.user.auction_operator
      ? next()
      : next(new HttpError(403, "Auction officer permission required."));
  const approvedSeller = (req, res, next) =>
    req.user.role === "seller" && req.user.verification_status === "verified"
      ? next()
      : next(new HttpError(403, "An admin must approve your seller account before you can submit or edit catches."));
  const setSession = (res, user, sid) =>
    res.cookie(
      "harborx_session",
      jwt.sign({ sub: user.id, sid }, secret, {
        algorithm: "HS256",
        expiresIn: "12h",
      }),
      {
        httpOnly: true,
        secure: secureCookie,
        sameSite: "lax",
        maxAge: 12 * 3600000,
        path: "/",
      },
    );
  const createSession = async (client, userId) => {
    const sid = randomUUID();
    await client.withOrm((orm) => orm.insert(authSessions).values({
      id: sid,
      user_id: userId,
      expires_at: new Date(Date.now() + 12 * 3600000),
    }));
    return sid;
  };
  const audit = (c, lot, actor, action, detail) =>
    c.withOrm((orm) => orm.insert(auditEvents).values({
      id: randomUUID(), lot_id: lot, actor_id: actor, action, detail,
    }));
  const getCommissionRate = (c) => c.withOrm(async (orm) => {
    await orm.insert(harborSettings).values({ id: 1, commission_rate: commissionRate })
      .onConflictDoNothing({ target: harborSettings.id });
    const [settings] = await orm.select({ commission_rate: harborSettings.commission_rate })
      .from(harborSettings).where(eq(harborSettings.id, 1));
    return settings.commission_rate;
  });
  const getLot = async (c, id, lock = false) => {
    uuid.parse(id);
    const [lot] = lock
      ? (await c.query("SELECT * FROM lots WHERE id=$1 FOR UPDATE", [id])).rows
      : await c.withOrm((orm) => orm.select().from(lots).where(eq(lots.id, id)));
    fail(!lot, 404, "Auction lot not found.");
    return lot;
  };
  const lotQuery = `SELECT l.*,u.name AS seller_name,w.name AS winner_name,
  (SELECT p.version FROM lot_photos p WHERE p.lot_id=l.id) AS photo_version,
  (SELECT COUNT(*)::int FROM bids b WHERE b.lot_id=l.id) AS bid_count,
  ${effectivePaid} AS paid_amount,
  CASE WHEN l.status <> 'closed' THEN '—'
       WHEN ${effectivePaid} >= COALESCE(l.final_price,0) THEN 'Paid'
       WHEN l.payment_due_at IS NOT NULL AND l.payment_due_at <= NOW() THEN 'Overdue'
       WHEN ${effectivePaid} > 0 THEN 'Partially Paid'
       ELSE 'Pending' END AS payment_status,
  COALESCE(l.final_price,0) - COALESCE(l.commission,0) AS seller_net,
  GREATEST(0, COALESCE(l.final_price,0) - ${effectivePaid}) AS outstanding_balance
  FROM lots l JOIN users u ON u.id=l.seller_id LEFT JOIN users w ON w.id=l.winner_id`;
  const requireVisible = (lot, user) => {
    fail(
      user.role !== "admin" &&
        lot.seller_id !== user.id &&
        ["pending", "cancelled", "rejected"].includes(lot.status),
      403,
      "This lot is not published.",
    );
  };
  const savePhoto = async (c, lotId, photo) => {
    if (photo === undefined) return;
    if (photo === null) {
      await c.query("DELETE FROM lot_photos WHERE lot_id=$1", [lotId]);
      return;
    }
    const content = Buffer.from(photo.data, "base64");
    const signatures = {
      "image/jpeg": () =>
        content.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")),
      "image/png": () =>
        content.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
      "image/webp": () =>
        content.toString("ascii", 0, 4) === "RIFF" &&
        content.toString("ascii", 8, 12) === "WEBP",
    };
    fail(
      content.length > maxPhotoBytes,
      413,
      "Catch photos must be 5 MB or smaller.",
    );
    fail(
      !signatures[photo.mime_type](),
      400,
      "Choose a valid JPEG, PNG or WebP catch photo.",
    );
    await c.query(
      `INSERT INTO lot_photos(lot_id,version,mime_type,content) VALUES($1,$2,$3,$4)
       ON CONFLICT(lot_id) DO UPDATE SET version=EXCLUDED.version,mime_type=EXCLUDED.mime_type,content=EXCLUDED.content`,
      [lotId, randomUUID(), photo.mime_type, content],
    );
  };
  const decorate = (l) => {
    return {
      ...l,
      balance: Number(l.outstanding_balance),
    };
  };
  const visibleLot = (l, user) => {
    const result = decorate(l);
    if (user.role !== "admin" && l.highest_buyer_id !== user.id) delete result.highest_buyer_id;
    if (user.role === "admin" || l.seller_id === user.id || l.winner_id === user.id) return result;
    for (const field of ["paid_amount", "balance", "outstanding_balance", "payment_status", "payment_due_at", "original_payment_due_at", "commission", "commission_rate", "seller_net"]) delete result[field];
    return result;
  };
  app.get(
    "/api/health",
    route(async (req, res) => {
      await db.query("SELECT 1");
      res.json({
        status: "ok",
        database: db.kind,
        demo: process.env.DEMO_SEED === "true",
        commission_rate: Number(await getCommissionRate(db)),
        payment_monitoring_preview: previewEnabled,
      });
    }),
  );
  app.patch("/api/settings/commission", session, roles("admin"), route(async (req, res) => {
    const rate = req.body?.rate;
    fail(typeof rate !== "number" || !Number.isFinite(rate) || rate < 0 || rate > 100 || !/^\d+(?:\.\d{1,2})?$/.test(String(rate)), 400, "Commission rate must be between 0 and 100 with at most two decimal places.");
    await db.transaction(async (c) => {
      await getCommissionRate(c);
      const previous = await c.withOrm(async (orm) => {
        const [settings] = await orm.select({ commission_rate: harborSettings.commission_rate })
          .from(harborSettings).where(eq(harborSettings.id, 1)).for("update");
        await orm.update(harborSettings).set({ commission_rate: rate }).where(eq(harborSettings.id, 1));
        return settings.commission_rate;
      });
      await audit(c, null, req.user.id, "Commission rate changed", `${previous} -> ${rate.toFixed(2)}`);
    });
    res.json({ commission_rate: rate });
  }));
  app.post(
    "/api/auth/register",
    authLimit,
    route(async (req, res) => {
      const data = z
        .object({
          name: z.string().trim().min(2).max(80),
          email: z
            .email()
            .max(254)
            .transform((v) => v.toLowerCase()),
          password: z.string().min(12).max(128),
          role: z.enum(["seller", "buyer"]),
          phone: z.string().max(30).default(""),
          boat_name: z.string().max(100).default(""),
        })
        .parse(req.body);
      const { u, sid } = await db.transaction(async (c) => {
        const [u] = await c.withOrm((orm) => orm.insert(users).values({
          id: randomUUID(),
          name: data.name,
          email: data.email,
          password_hash: hashPassword(data.password),
          role: data.role,
          phone: data.phone,
          boat_name: data.boat_name,
        }).returning(publicUserColumns));
        return { u, sid: await createSession(c, u.id) };
      });
      setSession(res, u, sid);
      res.status(201).json({ user: publicUser(u) });
    }),
  );
  app.post(
    "/api/auth/login",
    authLimit,
    route(async (req, res) => {
      const { email, password } = z
        .object({
          email: z.email().max(254).transform((x) => x.toLowerCase()),
          password: z.string().max(128),
        })
        .parse(req.body);
      const { u, sid } = await db.transaction(async (c) => {
        const [u] = await c.withOrm((orm) =>
          orm.select().from(users).where(eq(users.email, email)).for("update"),
        );
        const passwordMatches = checkPassword(password, u?.password_hash || dummyPasswordHash);
        fail(!u || !u.active || !passwordMatches, 401, "Incorrect email or password.");
        return { u, sid: await createSession(c, u.id) };
      });
      setSession(res, u, sid);
      res.json({ user: publicUser(u) });
    }),
  );
  app.post("/api/auth/logout", session, route(async (req, res) => {
    await db.withOrm((orm) => orm.delete(authSessions).where(and(
      eq(authSessions.id, req.sessionId), eq(authSessions.user_id, req.user.id),
    )));
    res.clearCookie("harborx_session", {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: secureCookie,
    });
    res.json({ ok: true });
  }));
  app.patch("/api/auth/password", authLimit, session, route(async (req, res) => {
    const { current_password, new_password } = z.object({
      current_password: z.string().max(128),
      new_password: z.string().min(12).max(128),
    }).strict().parse(req.body);
    const sid = await db.transaction(async (c) => {
      const [u] = await c.withOrm((orm) =>
        orm.select().from(users).where(eq(users.id, req.user.id)).for("update"),
      );
      const [activeSession] = await c.withOrm((orm) =>
        orm.select({ id: authSessions.id }).from(authSessions).where(and(
          eq(authSessions.id, req.sessionId),
          eq(authSessions.user_id, req.user.id),
          gt(authSessions.expires_at, databaseNow),
        )),
      );
      fail(!u || !u.active || !activeSession, 401, "Your session expired. Please log in again.");
      fail(!checkPassword(current_password, u.password_hash), 403, "Current password is incorrect.");
      fail(checkPassword(new_password, u.password_hash), 400, "New password must be different.");
      await c.withOrm(async (orm) => {
        await orm.update(users).set({ password_hash: hashPassword(new_password) }).where(eq(users.id, u.id));
        await orm.delete(authSessions).where(eq(authSessions.user_id, u.id));
      });
      return createSession(c, u.id);
    });
    setSession(res, req.user, sid);
    res.json({ ok: true });
  }));
  app.get("/api/auth/me", session, (req, res) => res.json({ user: req.user }));
  app.patch(
    "/api/auth/profile",
    session,
    route(async (req, res) => {
      const d = z
        .object({
          name: z.string().trim().min(2).max(80),
          phone: z.string().max(30),
          boat_name: z.string().max(100),
        })
        .parse(req.body);
      const [u] = await db.withOrm((orm) =>
        orm.update(users).set(d).where(eq(users.id, req.user.id)).returning(publicUserColumns),
      );
      res.json({ user: publicUser(u) });
    }),
  );
  app.get(
    "/api/lots",
    session,
    route(async (req, res) => {
      const { rows } = await db.query(
        `${lotQuery} WHERE ($1::text='admin' OR l.seller_id=$2 OR l.status NOT IN ('pending','cancelled','rejected')) ORDER BY l.created_at DESC`,
        [req.user.role, req.user.id],
      );
      res.json({ lots: rows.map((lot) => visibleLot(lot, req.user)) });
    }),
  );
  app.get(
    "/api/lots/:id",
    session,
    route(async (req, res) => {
      const id = uuid.parse(req.params.id);
      const {
        rows: [l],
      } = await db.query(`${lotQuery} WHERE l.id=$1`, [id]);
      fail(!l, 404, "Lot not found.");
      requireVisible(l, req.user);
      // Buyers see bid amounts and their own identity; other bidder identities are private.
      const ownBid = eq(bids.buyer_id, req.user.id);
      const bidRows = await db.withOrm((orm) => orm.select({
        id: bids.id,
        amount: bids.amount,
        round: bids.round,
        created_at: bids.created_at,
        buyer_name: req.user.role === "admin"
          ? users.name
          : sql`case when ${ownBid} then ${users.name} else 'Verified buyer' end`,
        is_mine: ownBid,
      }).from(bids).innerJoin(users, eq(users.id, bids.buyer_id))
        .where(eq(bids.lot_id, id)).orderBy(desc(bids.created_at), desc(bids.amount)));
      const financialAccess = req.user.role === "admin" || l.seller_id === req.user.id || l.winner_id === req.user.id;
      const events = await db.withOrm((orm) => orm.select(auditSummary).from(auditEvents).where(and(
        eq(auditEvents.lot_id, id),
        financialAccess ? undefined : notInArray(auditEvents.action, financialAuditActions),
      )).orderBy(desc(auditEvents.created_at)).limit(30));
      res.json({ lot: visibleLot(l, req.user), bids: bidRows, events });
    }),
  );
  app.get(
    "/api/lots/:id/photo",
    session,
    route(async (req, res) => {
      const id = uuid.parse(req.params.id);
      const {
        rows: [photo],
      } = await db.query(
        `SELECT l.seller_id,l.status,p.mime_type,p.content FROM lots l
         LEFT JOIN lot_photos p ON p.lot_id=l.id WHERE l.id=$1`,
        [id],
      );
      fail(!photo, 404, "Lot not found.");
      requireVisible(photo, req.user);
      fail(!photo.content, 404, "This lot has no catch photo.");
      res.type(photo.mime_type).send(Buffer.from(photo.content));
    }),
  );
  app.get(
    "/api/lots/:id/photo",
    session,
    route(async (req, res) => {
      const id = uuid.parse(req.params.id);
      const {
        rows: [photo],
      } = await db.query(
        `SELECT l.seller_id,l.status,p.mime_type,p.content FROM lots l
         LEFT JOIN lot_photos p ON p.lot_id=l.id WHERE l.id=$1`,
        [id],
      );
      fail(!photo, 404, "Lot not found.");
      requireVisible(photo, req.user);
      fail(!photo.content, 404, "This lot has no catch photo.");
      res.type(photo.mime_type).send(Buffer.from(photo.content));
    }),
  );
  app.post(
    "/api/lots",
    session,
    approvedSeller,
    catchJson,
    route(async (req, res) => {
      const { photo, ...catchDetails } = catchSchema.parse(req.body);
      const id = req.body.client_id
        ? uuid.parse(req.body.client_id)
        : randomUUID();
      const result = await db.transaction(async (c) => {
        // Offline retries reuse client_id, so a lost response cannot create a second lot.
        const [existing] = await c.withOrm((orm) =>
          orm.select().from(lots).where(eq(lots.id, id)),
        );
        if (existing) {
          fail(
            existing.seller_id !== req.user.id,
            409,
            "Catch identifier already in use.",
          );
          return { lot: existing, duplicate: true };
        }
        const code = `HX-${randomUUID().slice(0, 8).toUpperCase()}`;
        const [lot] = await c.withOrm((orm) => orm.insert(lots).values({
          ...catchDetails, id, code, seller_id: req.user.id,
        }).returning());
        if (photo) await savePhoto(c, id, photo);
        await audit(
          c,
          id,
          req.user.id,
          "Catch registered",
          "Catch submitted for auction manager review.",
        );
        return { lot };
      });
      res.status(result.duplicate ? 200 : 201).json(result);
    }),
  );
  app.patch(
    "/api/lots/:id",
    session,
    approvedSeller,
    catchJson,
    route(async (req, res) => {
      const { photo, ...catchDetails } = catchSchema.parse(req.body);
      const lot = await db.transaction(async (c) => {
        const l = await getLot(c, req.params.id, true);
        fail(
          l.seller_id !== req.user.id,
          403,
          "This catch belongs to another seller.",
        );
        fail(
          l.status !== "pending",
          409,
          "Only catches awaiting review can be edited.",
        );
        const [updated] = await c.withOrm((orm) =>
          orm.update(lots).set(catchDetails).where(eq(lots.id, l.id)).returning(),
        );
        await savePhoto(c, l.id, photo);
        await audit(
          c,
          l.id,
          req.user.id,
          "Catch edited",
          "Pending catch details updated.",
        );
        return updated;
      });
      res.json({ lot });
    }),
  );
  app.post(
    "/api/lots/:id/bids",
    session,
    roles("buyer"),
    route(async (req, res) => {
     fail(
  req.user.verification_status !== "verified",
  403,
  "The auction manager must verify your buyer account before you can bid.",
        );
      const { amount, request_key } = z
        .object({ amount: money, request_key: uuid })
        .parse(req.body);
      const result = await db.transaction(async (c) => {
        const l = await getLot(c, req.params.id, true);
        const [previous] = await c.withOrm((orm) => orm.select().from(bids).where(and(
          eq(bids.buyer_id, req.user.id), eq(bids.request_key, request_key),
        )));
        if (previous) {
          fail(
            previous.lot_id !== l.id || Number(previous.amount) !== amount,
            409,
            "This request key was already used for a different bid.",
          );
          return { bid: previous, duplicate: true };
        }
        fail(
          l.status !== "live" ||
            !l.round_ends_at ||
            new Date(l.round_ends_at) <= new Date(),
          409,
          "This bidding round is closed.",
        );
        fail(
          l.seller_id === req.user.id,
          403,
          "You cannot bid on your own catch.",
        );
        const minimumCents =
          l.highest_bid === null
            ? Math.round(Number(l.base_price) * 100)
            : Math.round(Number(l.highest_bid) * 100) +
              Math.round(Number(l.min_increment) * 100);
        const minimum = minimumCents / 100;
        fail(
          Math.round(amount * 100) < minimumCents,
          409,
          `The minimum accepted bid is LKR ${minimum.toFixed(2)} per kg. Refresh the auction and try again.`,
        );
        const [bid] = await c.withOrm((orm) => orm.insert(bids).values({
          id: randomUUID(), lot_id: l.id, buyer_id: req.user.id, amount, round: l.round, request_key,
        }).returning());
        await c.withOrm((orm) => orm.update(lots)
          .set({ highest_bid: amount, highest_buyer_id: req.user.id }).where(eq(lots.id, l.id)));
        return { bid };
      });
      res.status(result.duplicate ? 200 : 201).json(result);
    }),
  );
  app.get(
    "/api/my-bids",
    session,
    roles("buyer"),
    route(async (req, res) => {
      const rows = await db.withOrm((orm) => orm.select({
        ...getTableColumns(bids),
        code: lots.code,
        species: lots.species,
        status: lots.status,
        highest_bid: lots.highest_bid,
        winner_id: lots.winner_id,
        highest_buyer_id: sql`case when ${eq(lots.highest_buyer_id, req.user.id)} then ${lots.highest_buyer_id} end`,
        round_ends_at: lots.round_ends_at,
      }).from(bids).innerJoin(lots, eq(lots.id, bids.lot_id))
        .where(eq(bids.buyer_id, req.user.id)).orderBy(desc(bids.created_at)));
      res.json({ bids: rows });
    }),
  );
  app.post(
    "/api/lots/:id/publish",
    session,
    auctionOperator,
    route(async (req, res) => {
      await db.transaction(async (c) => {
        const l = await getLot(c, req.params.id, true);
        fail(
          l.status !== "pending",
          409,
          "Only pending catches can be published.",
        );
        await c.withOrm((orm) => orm.update(lots).set({ status: "scheduled" }).where(eq(lots.id, l.id)));
        await audit(
          c,
          l.id,
          req.user.id,
          "Lot published",
          "Approved and visible to buyers.",
        );
      });
      res.json({ ok: true });
    }),
  );
  app.post(
    "/api/lots/:id/reject",
    session,
    auctionOperator,
    route(async (req, res) => {
      const { reason } = z
        .object({ reason: z.string().trim().min(5).max(500) })
        .parse(req.body);
      await db.transaction(async (c) => {
        const l = await getLot(c, req.params.id, true);
        fail(
          l.status !== "pending",
          409,
          "Only pending catches can be rejected.",
        );
        await c.withOrm((orm) => orm.update(lots)
          .set({ status: "rejected", cancel_reason: reason }).where(eq(lots.id, l.id)));
        await audit(c, l.id, req.user.id, "Catch rejected", reason);
      });
      res.json({ ok: true });
    }),
  );
  app.post(
    "/api/lots/:id/start-round",
    session,
    auctionOperator,
    route(async (req, res) => {
      const { minutes } = z
        .object({
          minutes: z.coerce.number().int().min(1).max(120).default(10),
        })
        .parse(req.body);
      await db.transaction(async (c) => {
        const l = await getLot(c, req.params.id, true);
        fail(
          !["scheduled", "live"].includes(l.status),
          409,
          "Publish the lot before starting a round.",
        );
        fail(
          l.round >= 3,
          409,
          "This auction has already used its three rounds.",
        );
        fail(
          l.status === "live" && new Date(l.round_ends_at) > new Date(),
          409,
          "End the current round before starting another.",
        );
        await c.withOrm((orm) => orm.update(lots)
          .set({ status: "live", round: l.round + 1, round_ends_at: new Date(Date.now() + minutes * 60000) }).where(eq(lots.id, l.id)));
        await audit(
          c,
          l.id,
          req.user.id,
          "Round started",
          `Round ${l.round + 1}; duration ${minutes} minutes.`,
        );
      });
      res.json({ ok: true });
    }),
  );
  app.post(
    "/api/lots/:id/end-round",
    session,
    auctionOperator,
    route(async (req, res) => {
      await db.transaction(async (c) => {
        const l = await getLot(c, req.params.id, true);
        fail(l.status !== "live", 409, "No active round.");
        await c.withOrm((orm) => orm.update(lots).set({ round_ends_at: databaseNow }).where(eq(lots.id, l.id)));
        await audit(
          c,
          l.id,
          req.user.id,
          "Round ended",
          `Round ${l.round} ended by auction manager.`,
        );
      });
      res.json({ ok: true });
    }),
  );
  app.post(
    "/api/lots/:id/arrival",
    session,
    auctionOperator,
    route(async (req, res) => {
      const { actual_weight } = z
        .object({ actual_weight: money.max(50000) })
        .parse(req.body);
      await db.transaction(async (c) => {
        const l = await getLot(c, req.params.id, true);
        fail(
          !["scheduled", "live"].includes(l.status),
          409,
          "Arrival can only be confirmed for a published, unfinished auction.",
        );
        fail(
          l.arrived &&
            l.highest_bid !== null &&
            Number(l.actual_weight) !== actual_weight,
          409,
          "Cancel and relist to change a verified weight after bids.",
        );
        fail(
          actual_weight !== Number(l.weight),
          409,
          "Weight differs from the advertised weight. Cancel and relist the lot so buyers can bid on the corrected quantity.",
        );
        await c.withOrm((orm) => orm.update(lots)
          .set({ arrived: true, actual_weight }).where(eq(lots.id, l.id)));
        await audit(
          c,
          l.id,
          req.user.id,
          "Arrival verified",
          `Inspected weight: ${actual_weight} kg.`,
        );
      });
      res.json({ ok: true });
    }),
  );
  app.post(
    "/api/lots/:id/close",
    session,
    auctionOperator,
    route(async (req, res) => {
      await db.transaction(async (c) => {
        const l = await getLot(c, req.params.id, true);
        fail(
          !["scheduled", "live"].includes(l.status),
          409,
          "This auction cannot be closed.",
        );
        fail(
          !l.arrived || !l.actual_weight,
          409,
          "Confirm the boat arrival and inspected weight before closing.",
        );
        fail(
          l.status === "live" && new Date(l.round_ends_at) > new Date(),
          409,
          "End the current bidding round before closing.",
        );
        if (l.highest_bid === null) {
          await c.withOrm((orm) => orm.update(lots)
            .set({ status: "unsold", closed_at: databaseNow, round_ends_at: null }).where(eq(lots.id, l.id)));
          await audit(
            c,
            l.id,
            req.user.id,
            "Unsold",
            "No valid bids. Seller may create a new lot.",
          );
          return;
        }
        const currentRate = await getCommissionRate(c);
        const { rows: [{ total, commission }] } = await c.query(
          "SELECT gross AS total, ROUND(gross * $3::numeric / 100, 2) AS commission FROM (SELECT ROUND($1::numeric * $2::numeric, 2) AS gross) sale",
          [l.actual_weight, l.highest_bid, currentRate],
        );
        const paymentDeadline = sql`now() + interval '2 hours'`;
        await c.withOrm((orm) => orm.update(lots).set({
          status: "closed",
          winner_id: l.highest_buyer_id,
          final_price: total,
          commission,
          commission_rate: currentRate,
          payment_due_at: paymentDeadline,
          original_payment_due_at: paymentDeadline,
          closed_at: databaseNow,
          round_ends_at: null,
        }).where(eq(lots.id, l.id)));
        await audit(
          c,
          l.id,
          req.user.id,
          "Auction closed",
          `Highest valid bid won; total LKR ${Number(total).toFixed(2)}.`,
        );
      });
      res.json({ ok: true });
    }),
  );
  app.post(
    "/api/lots/:id/cancel",
    session,
    roles("admin", "seller"),
    route(async (req, res) => {
      const { reason } = z
        .object({ reason: z.string().trim().min(5).max(500) })
        .parse(req.body);
      await db.transaction(async (c) => {
        const l = await getLot(c, req.params.id, true);
        fail(
          ["closed", "cancelled", "unsold", "rejected"].includes(l.status),
          409,
          "This auction has already ended.",
        );
        if (req.user.role === "seller")
          fail(
            l.seller_id !== req.user.id || l.status !== "pending",
            403,
            "Sellers may only withdraw their own pending catches. Ask the manager to cancel a published lot.",
          );
        else fail(!req.user.auction_operator, 403, "Auction officer permission required.");
        await c.withOrm((orm) => orm.update(lots)
          .set({ status: "cancelled", cancel_reason: reason, round_ends_at: null }).where(eq(lots.id, l.id)));
        await audit(c, l.id, req.user.id, "Lot cancelled", reason);
      });
      res.json({ ok: true });
    }),
  );
  app.get(
    "/api/payments",
    session,
    route(async (req, res) => {
      const { rows } = await db.query(
        `${lotQuery} WHERE l.status='closed' AND ($1::text='admin' OR l.seller_id=$2 OR l.winner_id=$2) ORDER BY l.closed_at DESC`,
        [req.user.role, req.user.id],
      );
      res.json({ invoices: rows.map(decorate) });
    }),
  );
  app.get(
    "/api/lots/:id/payments",
    session,
    route(async (req, res) => {
      const result = await db.transaction(async (c) => {
      if (db.kind === "postgresql") await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const l = await getLot(c, req.params.id);
      fail(
        req.user.role !== "admin" &&
          l.seller_id !== req.user.id &&
          l.winner_id !== req.user.id,
        403,
        "You cannot view these payment records.",
      );
      const { rows } = await c.query(
        "SELECT p.id,p.lot_id,p.amount,p.reference,p.method,p.created_at,u.name AS recorded_by, COALESCE((SELECT corrected_amount FROM payment_corrections WHERE payment_id=p.id ORDER BY sequence_no DESC LIMIT 1),p.amount) AS effective_amount FROM payments p JOIN users u ON u.id=p.recorded_by WHERE lot_id=$1 ORDER BY p.created_at DESC",
        [l.id],
      );
      const { rows: [invoice] } = await c.query(`${lotQuery} WHERE l.id=$1`, [l.id]);
      const financials = decorate(invoice);
      const corrections = await c.withOrm((orm) => orm.select({
        id: paymentCorrections.id,
        payment_id: paymentCorrections.payment_id,
        previous_amount: paymentCorrections.previous_amount,
        corrected_amount: paymentCorrections.corrected_amount,
        reason: paymentCorrections.reason,
        created_at: paymentCorrections.created_at,
        recorded_by: users.name,
      }).from(paymentCorrections)
        .innerJoin(payments, eq(payments.id, paymentCorrections.payment_id))
        .innerJoin(users, eq(users.id, paymentCorrections.actor_id))
        .where(eq(payments.lot_id, l.id)).orderBy(paymentCorrections.sequence_no));
      const listExtensions = (columns) => c.withOrm((orm) => orm.select(columns).from(paymentDeadlineExtensions)
        .where(eq(paymentDeadlineExtensions.lot_id, l.id))
        .orderBy(paymentDeadlineExtensions.created_at, paymentDeadlineExtensions.id));
      const extensions = req.user.role === "admin" ? await listExtensions() : undefined;
      let historical;
      if (previewEnabled) {
        const historyExtensions = extensions || await listExtensions({
          id: paymentDeadlineExtensions.id,
          lot_id: paymentDeadlineExtensions.lot_id,
          created_at: paymentDeadlineExtensions.created_at,
          previous_deadline: paymentDeadlineExtensions.previous_deadline,
          new_deadline: paymentDeadlineExtensions.new_deadline,
        });
        const { rows: [{ server_time }] } = await c.query("SELECT NOW() AS server_time");
        historical = reconstructPaymentHistory({ gross: l.final_price, originalDeadline: l.original_payment_due_at, effectiveDeadline: l.payment_due_at, effectivePaid: financials.paid_amount, closedAt: l.closed_at, lotId: l.id, payments: rows, corrections, extensions: historyExtensions, now: server_time });
      }
      return {
        payments: rows,
        corrections,
        ...(previewEnabled ? { historical } : {}),
        original_payment_due_at: l.original_payment_due_at,
        payment_due_at: l.payment_due_at,
        ...(extensions ? { extensions } : {}),
        gross_sale: financials.final_price,
        commission_rate: financials.commission_rate,
        commission: financials.commission,
        seller_net: financials.seller_net,
        paid_amount: financials.paid_amount,
        balance: financials.balance,
      };
      });
      res.json(result);
    }),
  );
  app.patch("/api/lots/:id/payment-deadline", session, roles("admin"), route(async (req, res) => {
    const data = z.object({ payment_deadline: z.iso.datetime({ offset: true }), reason: z.string().trim().min(5).max(500), request_key: uuid }).parse(req.body);
    const result = await db.transaction(async (c) => {
      const lot = await getLot(c, req.params.id, true);
      const lookup = async () => {
        const [row] = await c.withOrm((orm) => orm.select().from(paymentDeadlineExtensions)
          .where(eq(paymentDeadlineExtensions.request_key, data.request_key)));
        if (!row) return null;
        fail(row.lot_id !== lot.id || new Date(row.new_deadline).getTime() !== new Date(data.payment_deadline).getTime() || row.reason !== data.reason, 409, "Extension request key already used with different data.");
        return row;
      };
      const existing = await lookup();
      if (existing) return { extension: existing, duplicate: true };
      const { rows: [state] } = await c.query(`SELECT ${effectivePaid} < COALESCE(l.final_price,0) AS outstanding, $2::timestamptz > l.payment_due_at AND $2::timestamptz > NOW() AS valid_deadline FROM lots l WHERE l.id=$1`, [lot.id, data.payment_deadline]);
      fail(lot.status !== "closed" || !lot.winner_id || !lot.payment_due_at || !state.outstanding || !state.valid_deadline, 409, "Invoice or deadline is not eligible for extension.");
      const [extension] = await c.withOrm((orm) => orm.insert(paymentDeadlineExtensions).values({
        id: randomUUID(),
        lot_id: lot.id,
        previous_deadline: lot.payment_due_at,
        new_deadline: data.payment_deadline,
        reason: data.reason,
        actor_id: req.user.id,
        request_key: data.request_key,
      }).onConflictDoNothing({ target: paymentDeadlineExtensions.request_key }).returning());
      if (!extension) return { extension: await lookup(), duplicate: true };
      await c.withOrm((orm) => orm.update(lots)
        .set({ payment_due_at: data.payment_deadline }).where(eq(lots.id, lot.id)));
      await audit(c, lot.id, req.user.id, "Payment deadline extended", `${lot.payment_due_at} -> ${data.payment_deadline}; ${data.reason}`);
      return { extension, duplicate: false };
    });
    res.status(result.duplicate ? 200 : 201).json(result);
  }));
  app.post(
    "/api/lots/:id/payments",
    session,
    roles("admin"),
    route(async (req, res) => {
      const { amount, reference, method, request_key } = z
        .object({ amount: money, reference: z.string().trim().min(3).max(100), method: z.enum(["cash", "bank_transfer"]).optional().default("legacy"), request_key: uuid.optional() })
        .parse(req.body);
      const result = await db.transaction(async (c) => {
        const l = await getLot(c, req.params.id, true);
        fail(l.status !== "closed", 409, "Payments require a completed sale.");
        const checkExisting = async () => {
          if (!request_key) return null;
          const [existing] = await c.withOrm((orm) => orm.select(paymentSummary).from(payments)
            .where(eq(payments.request_key, request_key)));
          if (!existing) return null;
          fail(existing.lot_id !== l.id || Number(existing.amount) !== amount || existing.reference !== reference || existing.method !== method, 409, "Payment request key already used with different data.");
          return existing;
        };
        const existing = await checkExisting();
        if (existing) return { payment: existing, duplicate: true };
        const {
          rows: [p],
        } = await c.query(
          `SELECT ${effectivePaid} AS paid FROM lots l WHERE l.id=$1`,
          [l.id],
        );
        const { rows: [{ exceeds }] } = await c.query(
          "SELECT $1::numeric + $2::numeric > $3::numeric AS exceeds",
          [amount, p.paid, l.final_price],
        );
        fail(
          exceeds,
          409,
          "This payment exceeds the outstanding balance.",
        );
        const [payment] = await c.withOrm((orm) => orm.insert(payments).values({
          id: randomUUID(), lot_id: l.id, amount, reference, recorded_by: req.user.id, method, request_key,
        }).onConflictDoNothing({ target: payments.request_key }).returning(paymentSummary));
        if (!payment) return { payment: await checkExisting(), duplicate: true };
        await audit(
          c,
          l.id,
          req.user.id,
          "Payment recorded",
          `LKR ${amount.toFixed(2)}; reference ${reference}.`,
        );
        return { payment, duplicate: false };
      });
      res.status(result.duplicate ? 200 : 201).json({ ok: true, ...result });
    }),
  );
  app.post("/api/lots/:id/payments/:paymentId/corrections", session, roles("admin"), route(async (req, res) => {
    const { corrected_amount, reason, request_key } = z.object({
      corrected_amount: z.number().min(0).max(10000000).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 0.00001),
      reason: z.string().trim().min(5).max(500), request_key: uuid,
    }).parse(req.body);
    const paymentId = uuid.parse(req.params.paymentId);
    const result = await db.transaction(async (c) => {
      const l = await getLot(c, req.params.id, true);
      const [payment] = await c.withOrm((orm) => orm.select().from(payments).where(and(
        eq(payments.id, paymentId), eq(payments.lot_id, l.id),
      )));
      fail(!payment, 404, "Payment not found.");
      const lookup = async () => {
        const [prior] = await c.withOrm((orm) => orm.select(correctionColumns).from(paymentCorrections)
          .where(eq(paymentCorrections.request_key, request_key)));
        if (!prior) return null;
        fail(prior.payment_id !== paymentId || Number(prior.corrected_amount) !== corrected_amount || prior.reason !== reason, 409, "Correction request key already used with different data.");
        return prior;
      };
      const prior = await lookup();
      if (prior) return { correction: prior, duplicate: true };
      const { rows: [calc] } = await c.query(`SELECT COALESCE((SELECT corrected_amount FROM payment_corrections WHERE payment_id=$2 ORDER BY sequence_no DESC LIMIT 1),$3::numeric) AS previous, ${effectivePaid} AS paid FROM lots l WHERE l.id=$1`, [l.id, paymentId, payment.amount]);
      const { rows: [validation] } = await c.query("SELECT $1::numeric = $2::numeric AS unchanged, $3::numeric - $1::numeric + $2::numeric > $4::numeric AS exceeds", [calc.previous, corrected_amount, calc.paid, l.final_price]);
      fail(validation.unchanged || validation.exceeds, 409, "Correction is unchanged or exceeds the outstanding balance.");
      const [correction] = await c.withOrm((orm) => orm.insert(paymentCorrections).values({
        id: randomUUID(),
        payment_id: paymentId,
        previous_amount: calc.previous,
        corrected_amount,
        reason,
        actor_id: req.user.id,
        request_key,
      }).onConflictDoNothing({ target: paymentCorrections.request_key }).returning(correctionColumns));
      if (!correction) return { correction: await lookup(), duplicate: true };
      await audit(c, l.id, req.user.id, "Payment corrected", `Payment ${paymentId}: ${calc.previous} -> ${corrected_amount.toFixed(2)}; ${reason}`);
      return { correction, duplicate: false };
    });
    res.status(result.duplicate ? 200 : 201).json(result);
  }));
  app.get(
    "/api/users",
    session,
    roles("admin"),
    route(async (req, res) => {
      const rows = await db.withOrm((orm) =>
        orm.select(publicUserColumns).from(users).orderBy(desc(users.created_at)),
      );
      res.json({ users: rows });
    }),
  );
  app.patch(
  "/api/users/:id",
  session,
  roles("admin"),
  route(async (req, res) => {
    const id = uuid.parse(req.params.id);

    const d = z
      .object({
        verified: z.boolean().optional(),
        verification_status: z
          .enum(["pending", "verified", "rejected"])
          .optional(),
        active: z.boolean().optional(),
      })
      .strict()
      .refine(
        (v) =>
          v.verified !== undefined ||
          v.verification_status !== undefined ||
          v.active !== undefined,
      )
      .refine(
        (v) =>
          v.verified === undefined ||
          v.verification_status === undefined,
        "Provide only one verification field.",
      )
      .parse(req.body);

    fail(
      id === req.user.id,
      409,
      "You cannot change your own account status.",
    );

    await db.transaction(async (c) => {
      const [u] = await c.withOrm((orm) =>
        orm.select(publicUserColumns).from(users).where(eq(users.id, id)).for("update"),
      );

      fail(!u, 404, "User not found.");

      fail(
        u.role === "admin",
        403,
        "Admin accounts are managed through the provisioning script.",
      );

      const status =
        d.verification_status ??
        (d.verified === undefined
          ? u.verification_status
          : d.verified
            ? "verified"
            : "pending");

      const active = d.active ?? u.active;

      await c.withOrm((orm) => orm.update(users).set({
        verified: status === "verified", verification_status: status, active,
      }).where(eq(users.id, id)));

      await audit(
        c,
        null,
        req.user.id,
        "User updated",
        `${u.email}: verification ${u.verification_status} -> ${status}; active ${u.active} -> ${active}`,
      );
    });

    res.json({ ok: true });
  }),
  );
  app.get(
    "/api/activity",
    session,
    route(async (req, res) => {
      const ownLot = or(eq(lots.seller_id, req.user.id), eq(lots.winner_id, req.user.id));
      const visible = req.user.role === "admin" ? undefined : and(
        or(ownLot, eq(auditEvents.actor_id, req.user.id)),
        or(ownLot, notInArray(auditEvents.action, financialAuditActions)),
      );
      const rows = await db.withOrm((orm) => orm.select({ ...auditSummary, code: lots.code })
        .from(auditEvents).leftJoin(lots, eq(lots.id, auditEvents.lot_id))
        .where(visible).orderBy(desc(auditEvents.created_at)).limit(25));
      res.json({ events: rows });
    }),
  );
  app.get("/api/admin/payment-monitoring", session, roles("admin"), route(async (req, res) => {
    fail(!previewEnabled, 404, "Payment monitoring preview is disabled.");
    const result = await db.transaction(async (c) => {
    if (db.kind === "postgresql") await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows: [{ server_time }] } = await c.query("SELECT NOW() AS server_time");
    const end = new Date(server_time).getTime(), start = end - 90 * 86400000;
    const lots = (await c.query(`${lotQuery} WHERE l.status='closed' AND l.winner_id IS NOT NULL`)).rows;
    const payments = (await c.query("SELECT id,lot_id,amount,created_at FROM payments")).rows;
    const corrections = (await c.query("SELECT pc.id,pc.payment_id,pc.previous_amount,pc.corrected_amount,pc.created_at,p.lot_id FROM payment_corrections pc JOIN payments p ON p.id=pc.payment_id ORDER BY pc.sequence_no")).rows;
    const extensions = (await c.query("SELECT id,lot_id,previous_deadline,new_deadline,created_at FROM payment_deadline_extensions ORDER BY created_at,id")).rows;
    const groupByLot = (rows) => {
      const groups = new Map();
      for (const row of rows) {
        if (!groups.has(row.lot_id)) groups.set(row.lot_id, []);
        groups.get(row.lot_id).push(row);
      }
      return groups;
    };
    const paymentGroups = groupByLot(payments), correctionGroups = groupByLot(corrections), extensionGroups = groupByLot(extensions);
    const grouped = new Map();
    for (const lot of lots) {
      const historical = reconstructPaymentHistory({ gross: lot.final_price, originalDeadline: lot.original_payment_due_at, effectiveDeadline: lot.payment_due_at, effectivePaid: lot.paid_amount, closedAt: lot.closed_at, lotId: lot.id, payments: paymentGroups.get(lot.id) || [], corrections: correctionGroups.get(lot.id) || [], extensions: extensionGroups.get(lot.id) || [], now: server_time });
      const buyer = grouped.get(lot.winner_id) || { buyer_id: lot.winner_id, buyer_name: lot.winner_name, recorded_overdue_invoice_count: 0, currently_overdue_invoice_count: 0, recorded_late_settled_invoice_count: 0, confirmed_qualifying_invoice_count: 0, current_overdue_outstanding_cents: 0n, most_recent_recorded_overdue: null, historical_evidence: "buyer_attribution_unknown", confirmed_repeat_late_payer: null };
      if (historical.historical_evidence === "insufficient") buyer.historical_evidence = "insufficient";
      const relevant = historical.recorded_overdue_occurrences.filter((v) => new Date(v).getTime() >= start && new Date(v).getTime() <= end);
      if (relevant.length) { buyer.recorded_overdue_invoice_count++; if (historical.recorded_late_settlement) buyer.recorded_late_settled_invoice_count++; const latest = relevant[relevant.length - 1]; if (!buyer.most_recent_recorded_overdue || latest > buyer.most_recent_recorded_overdue) buyer.most_recent_recorded_overdue = latest; }
      if (lot.payment_status === "Overdue") { buyer.currently_overdue_invoice_count++; const [whole, fraction = ""] = String(lot.outstanding_balance).split("."); buyer.current_overdue_outstanding_cents += BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2)); }
      grouped.set(lot.winner_id, buyer);
    }
    const buyers = [...grouped.values()].map(({ current_overdue_outstanding_cents: amount, ...buyer }) => ({ ...buyer, current_overdue_outstanding: `${amount / 100n}.${String(amount % 100n).padStart(2, "0")}`, repeated_recorded_overdue: buyer.recorded_overdue_invoice_count >= 2 }));
    return { window_start: new Date(start).toISOString(), window_end: new Date(end).toISOString(), buyers };
    });
    res.json(result);
  }));
  app.get('/api/reports/analytics', session, roles('admin'), route(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json(await financialReport(db, req.query));
  }));
  app.get('/api/reports/analytics/export', session, roles('admin'), route(async (req, res) => {
    const type = String(req.query.type || 'auctions');
    const formats = {
      auctions: ['code','species','closed_at','actual_weight','highest_bid','final_price','commission_rate','commission','seller_net','paid_amount','outstanding_balance','payment_status','buyer_name','seller_name'],
      commission: ['code','species','closed_at','final_price','commission_rate','commission'],
      sellers: ['seller_name','auction_count','quantity','gross','commission','seller_net','outstanding'],
      outstanding: ['code','species','buyer_name','final_price','paid_amount','outstanding_balance','original_payment_due_at','payment_due_at','payment_status'],
      species: ['species','catch_count','recorded_quantity','auction_count','quantity','gross','average_price'],
      summary: ['auction_count','gross','commission','seller_net','paid','outstanding','overdue','quantity'],
      collections: ['id','reference','code','buyer_name','seller_name','method','original_amount','amount','recorded_at','event_type','species'],
    };
    if (!Object.hasOwn(formats, type)) throw new HttpError(400, 'Invalid report export type.');
    const report = await financialReport(db, { ...req.query, page: 1, limit: 10000 }, { exportRows: true });
    if ((type === 'collections' && report.activity.inconsistent) || (type !== 'collections' && report.summary.inconsistent)) throw new HttpError(409, 'Report data is inconsistent and cannot be exported.');
    const columns = formats[type];
    const textColumns = new Set(['id','reference','code','species','closed_at','recorded_at','original_payment_due_at','payment_due_at','payment_status','seller_name','buyer_name','method','event_type']);
    const rows = type === 'summary' ? [report.summary] : type === 'collections' ? report.activity_rows : type === 'sellers' ? report.sellers : type === 'species' ? report.species_report : type === 'outstanding' ? report.rows.filter(row => /^[+]?\d/.test(String(row.outstanding_balance)) && !/^[+]?0+(?:\.0+)?$/.test(String(row.outstanding_balance))) : report.rows;
    const cell = (value, text) => {
      let s = value instanceof Date ? value.toISOString() : String(value ?? '');
      if (text && /^[\s\x00-\x1f]*[=+@\-\t\r\n]/.test(s)) s = `'${s}`;
      return `"${s.replaceAll('"', '""')}"`;
    };
    res.set({ 'Cache-Control': 'private, no-store', 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="harborx-${type}.csv"` });
    res.send('\uFEFF' + [columns.join(','), ...rows.map(row => columns.map(name => cell(row[name], textColumns.has(name))).join(','))].join('\r\n'));
  }));
  app.get(
    "/api/reports",
    session,
    roles("admin"),
    route(async (req, res) => {
      const { rows } = await db.query(`${lotQuery} ORDER BY l.created_at DESC`);
      res.json({
        lots: rows.map(decorate),
        generated_at: new Date().toISOString(),
      });
    }),
  );
  app.get(
    "/api/reports/export",
    session,
    roles("admin"),
    route(async (req, res) => {
      const { rows } = await db.query(`${lotQuery} ORDER BY l.created_at DESC`);
      const cell = (v, text = true) => {
        let s = String(v ?? "");
        if (text && /^[\s\x00-\x1f]*[=+@\-\t\r\n]/.test(s)) s = "'" + s;
        return '"' + s.replaceAll('"', '""') + '"';
      };
      const columns = [
        "code",
        "species",
        "harbor",
        "seller_name",
        "weight",
        "actual_weight",
        "status",
        "round",
        "highest_bid",
        "winner_name",
        "final_price",
        "commission",
        "paid_amount",
        "payment_status",
        "closed_at",
      ];
      res
        .set({
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition":
            'attachment; filename="HarborX-auction-report.csv"',
        })
        .send(
          "\uFEFF" +
            [
              columns.join(","),
              ...rows
                .map(decorate)
                .map((l) => columns.map((k) => cell(l[k], !['weight', 'actual_weight', 'round', 'highest_bid', 'final_price', 'commission', 'paid_amount'].includes(k))).join(",")),
            ].join("\r\n"),
        );
    }),
  );
  const dist = fileURLToPath(new URL("../../frontend/dist", import.meta.url));
  if (existsSync(`${dist}/index.html`)) {
    const shell = readFileSync(`${dist}/index.html`, 'utf8');
    // Handle HTML before static index resolution. Verification files must exist;
    // unknown filenames must never be "verified" by a 200 SPA fallback.
    app.get('/{*path}', (req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) return next();
      if (/^\/google[^/]+\.html$/.test(req.path)) {
        const filename = req.path.slice(1);
        if (!/^google[a-zA-Z0-9_-]+\.html$/.test(filename) || !existsSync(`${dist}/${filename}`))
          return res.status(404).set('X-Robots-Tag','noindex').type('text').send('Verification file not found');
        return res.sendFile(`${dist}/${filename}`);
      }
      if (req.path === '/index.html')
        return res.set('X-Robots-Tag','noindex').type('html').send(shell);
      if (req.path === '/' || !pageSeo(req.path).notFound) {
        res.set('Cache-Control','no-cache');
        return res.type('html').send(routeHtml(shell,req.path));
      }
      return next();
    });
    app.use(
      express.static(dist, {
        setHeaders(res, path) {
          // Let the browser discover new workers and manifests on each visit.
          // Versioned JS/CSS remain safe to precache in the public app shell.
          if (/\/(?:sw\.js|index\.html|manifest\.webmanifest)$/.test(path))
            res.set("Cache-Control", "no-cache");
        },
      }),
    );
    app.get("/{*path}", (req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) return next();
      return res.status(404).set('X-Robots-Tag','noindex').type('html').send(routeHtml(shell,req.path));
    });
  }
  app.use((req, res) => res.status(404).json({ error: "Endpoint not found." }));
  app.use((err, req, res, next) => {
    if (err instanceof ZodError)
      return res.status(400).json({
        error: err.issues
          .map((i) => `${i.path.join(".") || "Input"}: ${i.message}`)
          .join(" "),
      });
    const code = err instanceof DrizzleQueryError ? err.cause?.code : err.code;
    if (code === "23505")
      return res
        .status(409)
        .json({ error: "This email or record already exists." });
    if (err.type === "entity.parse.failed")
      return res.status(400).json({ error: "Invalid JSON request." });
    if (!err.status && !testing) console.error("API request failed", typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code) ? code : "internal");
    res.status(err.status || 500).json({
      error: err.status
        ? err.message
        : "Something went wrong. Please try again.",
    });
  });
  return app;
}
