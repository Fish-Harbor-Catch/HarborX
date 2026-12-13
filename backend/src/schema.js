import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  numeric,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const instant = customType({
  dataType: () => "timestamp with time zone",
  fromDriver: (value) => new Date(value),
  toDriver: (value) => (value instanceof Date ? value.toISOString() : value),
});
const bytes = customType({ dataType: () => "bytea" });
const decimal = (precision = 12) => numeric({ precision, scale: 2 });
const createdAt = () =>
  instant()
    .notNull()
    .default(sql`now()`);

export const users = pgTable(
  "users",
  {
    id: uuid().primaryKey(),
    name: text().notNull(),
    email: text().notNull().unique(),
    password_hash: text().notNull(),
    role: text().notNull(),
    phone: text().notNull().default(""),
    boat_name: text().notNull().default(""),
    verified: boolean().notNull().default(false),
    verification_status: text().notNull().default("pending"),
    auction_operator: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    created_at: createdAt(),
  },
  (t) => [
    check("users_role_check", sql`${t.role} in ('seller','buyer','admin')`),
    check("users_verification_status_check", sql`${t.verification_status} in ('pending','verified','rejected')`),
    check("users_verification_consistency", sql`${t.verified} = (${t.verification_status} = 'verified')`),
    check("users_operator_admin", sql`not ${t.auction_operator} or ${t.role} = 'admin'`),
    uniqueIndex("users_single_auction_operator").on(t.auction_operator).where(sql`${t.auction_operator} = true`),
  ],
);

export const lots = pgTable(
  "lots",
  {
    id: uuid().primaryKey(),
    code: text().notNull().unique(),
    seller_id: uuid()
      .notNull()
      .references(() => users.id),
    species: text().notNull(),
    grade: text().notNull(),
    weight: decimal().notNull(),
    actual_weight: decimal(),
    base_price: decimal().notNull(),
    min_increment: decimal().notNull().default("50"),
    harbor: text().notNull(),
    boat_name: text().notNull().default(""),
    arrival_at: instant().notNull(),
    notes: text().notNull().default(""),
    image_key: text().notNull().default("tuna"),
    status: text().notNull().default("pending"),
    round: integer().notNull().default(0),
    round_ends_at: instant(),
    arrived: boolean().notNull().default(false),
    highest_bid: decimal(),
    highest_buyer_id: uuid().references(() => users.id),
    winner_id: uuid().references(() => users.id),
    final_price: decimal(14),
    commission: decimal(14),
    commission_rate: decimal(5),
    payment_due_at: instant(),
    original_payment_due_at: instant(),
    cancel_reason: text(),
    created_at: createdAt(),
    closed_at: instant(),
  },
  (t) => [
    index("lots_seller_idx").on(t.seller_id),
    check("lots_weight_check", sql`${t.weight} > 0`),
    check("lots_actual_weight_check", sql`${t.actual_weight} > 0`),
    check("lots_base_price_check", sql`${t.base_price} > 0`),
    check("lots_min_increment_check", sql`${t.min_increment} > 0`),
    check(
      "lots_status_check",
      sql`${t.status} in ('pending','scheduled','live','closed','cancelled','unsold','rejected')`,
    ),
    check("lots_round_check", sql`${t.round} between 0 and 3`),
  ],
);

export const bids = pgTable(
  "bids",
  {
    id: uuid().primaryKey(),
    lot_id: uuid()
      .notNull()
      .references(() => lots.id),
    buyer_id: uuid()
      .notNull()
      .references(() => users.id),
    amount: decimal().notNull(),
    round: integer().notNull(),
    request_key: uuid().notNull(),
    created_at: createdAt(),
  },
  (t) => [
    unique("bids_buyer_id_request_key_key").on(t.buyer_id, t.request_key),
    index("bids_lot_idx").on(t.lot_id, t.created_at),
    check("bids_amount_check", sql`${t.amount} > 0`),
  ],
);

// This table exists in legacy installations created before versioned migrations.
export const lotPhotos = pgTable(
  "lot_photos",
  {
    lot_id: uuid()
      .primaryKey()
      .references(() => lots.id, { onDelete: "cascade" }),
    version: uuid().notNull(),
    mime_type: text().notNull(),
    content: bytes().notNull(),
  },
  (t) => [
    check(
      "lot_photos_mime_type_check",
      sql`${t.mime_type} in ('image/jpeg','image/png','image/webp')`,
    ),
    check(
      "lot_photos_content_check",
      sql`octet_length(${t.content}) between 1 and 5242880`,
    ),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: uuid().primaryKey(),
    lot_id: uuid()
      .notNull()
      .references(() => lots.id),
    amount: decimal(14).notNull(),
    reference: text().notNull(),
    method: text().notNull().default("legacy"),
    request_key: uuid().unique(),
    recorded_by: uuid()
      .notNull()
      .references(() => users.id),
    created_at: createdAt(),
  },
  (t) => [
    index("payments_lot_idx").on(t.lot_id),
    check("payments_amount_check", sql`${t.amount} > 0`),
    check("payments_method_check", sql`${t.method} in ('legacy','cash','bank_transfer')`),
  ],
);

export const auditEvents = pgTable("audit_events", {
  id: uuid().primaryKey(),
  lot_id: uuid().references(() => lots.id),
  actor_id: uuid().references(() => users.id),
  action: text().notNull(),
  detail: text().notNull(),
  created_at: createdAt(),
});

export const authSessions = pgTable(
  "auth_sessions",
  {
    id: uuid().primaryKey(),
    user_id: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
    expires_at: instant().notNull(),
  },
  (t) => [index("auth_sessions_user_id_idx").on(t.user_id)],
);

export const harborSettings = pgTable(
  "harbor_settings",
  {
    id: integer().primaryKey(),
    commission_rate: decimal(5).notNull(),
  },
  (t) => [
    check("harbor_settings_id_check", sql`${t.id} = 1`),
    check("harbor_settings_commission_rate_check", sql`${t.commission_rate} between 0 and 100`),
  ],
);

export const paymentCorrections = pgTable(
  "payment_corrections",
  {
    sequence_no: bigint({ mode: "bigint" }).notNull().generatedAlwaysAsIdentity().unique(),
    id: uuid().primaryKey(),
    payment_id: uuid().notNull().references(() => payments.id),
    previous_amount: decimal(14).notNull(),
    corrected_amount: decimal(14).notNull(),
    reason: text().notNull(),
    actor_id: uuid().notNull().references(() => users.id),
    created_at: createdAt(),
    request_key: uuid().notNull().unique(),
  },
  (t) => [
    index("payment_corrections_payment_idx").on(t.payment_id, t.sequence_no.desc()),
    check("payment_corrections_previous_amount_check", sql`${t.previous_amount} >= 0`),
    check("payment_corrections_corrected_amount_check", sql`${t.corrected_amount} >= 0`),
    check("payment_corrections_reason_check", sql`length(trim(${t.reason})) >= 5`),
  ],
);

export const paymentDeadlineExtensions = pgTable(
  "payment_deadline_extensions",
  {
    id: uuid().primaryKey(),
    lot_id: uuid().notNull().references(() => lots.id),
    previous_deadline: instant().notNull(),
    new_deadline: instant().notNull(),
    reason: text().notNull(),
    actor_id: uuid().notNull().references(() => users.id),
    created_at: createdAt(),
    request_key: uuid().notNull().unique(),
  },
  (t) => [
    index("payment_deadline_extensions_lot_idx").on(t.lot_id, t.created_at),
    check("payment_deadline_extensions_new_deadline_check", sql`${t.new_deadline} > ${t.previous_deadline}`),
    check("payment_deadline_extensions_reason_check", sql`length(trim(${t.reason})) >= 5`),
  ],
);
