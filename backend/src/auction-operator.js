import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { auditEvents, users } from "./schema.js";

export async function assignAuctionOperator(db, email) {
  return db.transaction((c) => c.withOrm(async (orm) => {
    const [target] = await orm.select({
      id: users.id, email: users.email, role: users.role, active: users.active,
    }).from(users).where(eq(users.email, email.trim().toLowerCase())).for("update");
    if (!target || target.role !== "admin" || !target.active)
      throw new Error("Target must be an active admin account.");
    const previous = await orm.select({ id: users.id, email: users.email })
      .from(users).where(eq(users.auction_operator, true)).for("update");
    if (previous[0]?.id === target.id) return;
    await orm.update(users).set({ auction_operator: false }).where(eq(users.auction_operator, true));
    await orm.update(users).set({ auction_operator: true }).where(eq(users.id, target.id));
    await orm.insert(auditEvents).values({
      id: randomUUID(),
      action: "Auction officer changed",
      detail: `Provisioning script: ${previous[0]?.email || "none"} -> ${target.email}`,
    });
  }));
}
