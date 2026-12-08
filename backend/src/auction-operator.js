import { randomUUID } from "node:crypto";

export async function assignAuctionOperator(db, email) {
  return db.transaction(async (c) => {
    const { rows: [target] } = await c.query(
      "SELECT id,email,role,active FROM users WHERE email=$1 FOR UPDATE", [email.trim().toLowerCase()],
    );
    if (!target || target.role !== "admin" || !target.active)
      throw new Error("Target must be an active admin account.");
    const { rows: previous } = await c.query("SELECT id,email FROM users WHERE auction_operator=TRUE FOR UPDATE");
    if (previous[0]?.id === target.id) return;
    await c.query("UPDATE users SET auction_operator=FALSE WHERE auction_operator=TRUE");
    await c.query("UPDATE users SET auction_operator=TRUE WHERE id=$1", [target.id]);
    await c.query(
      "INSERT INTO audit_events(id,actor_id,action,detail) VALUES($1,NULL,$2,$3)",
      [randomUUID(), "Auction officer changed", `Provisioning script: ${previous[0]?.email || "none"} -> ${target.email}`],
    );
  });
}
