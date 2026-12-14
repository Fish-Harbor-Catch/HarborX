import { randomUUID } from "node:crypto";
import { count } from "drizzle-orm";
import { auditEvents, bids, lots, payments, users } from "./schema.js";
import { hashPassword } from "./security.js";
export const DEMO_PASSWORD = "HarborXDemo2026!";
export async function seedDemo(db) {
  const [existing] = await db.withOrm((orm) => orm.select({ count: count() }).from(users));
  if (existing.count > 0) return;
  const admin = randomUUID(),
    seller = randomUUID(),
    seller2 = randomUUID(),
    buyer = randomUUID(),
    buyer2 = randomUUID();
  const password = hashPassword(DEMO_PASSWORD);
  await db.transaction((c) => c.withOrm(async (orm) => {
    for (const [id, name, email, role, boat] of [
      [admin, "Nimal Perera", "admin@harborx.demo", "admin", ""],
      [
        seller,
        "Kasun Fernando",
        "seller@harborx.demo",
        "seller",
        "Ocean Pearl LK-2048",
      ],
      [
        seller2,
        "Dinesh Silva",
        "dinesh@harborx.demo",
        "seller",
        "Sea Breeze LK-1702",
      ],
      [buyer, "Aarsan Traders", "buyer@harborx.demo", "buyer", ""],
      [buyer2, "Southern Seafood", "buyer2@harborx.demo", "buyer", ""],
    ])
      await orm.insert(users).values({
        id,
        name,
        email,
        password_hash: password,
        role,
        boat_name: boat,
        phone: "+94 77 123 4567",
        verified: true,
        verification_status: "verified",
        auction_operator: id === admin,
      });
    const items = [
      [
        "Yellowfin Tuna",
        "A",
        120,
        1800,
        "Dikkowita",
        "tuna",
        "live",
        seller,
        2150,
        buyer,
        2,
      ],
      [
        "Seer Fish",
        "A",
        65,
        2400,
        "Negombo",
        "seer",
        "live",
        seller2,
        2600,
        buyer2,
        1,
      ],
      [
        "Skipjack Tuna",
        "B",
        180,
        950,
        "Galle",
        "tuna",
        "scheduled",
        seller,
        null,
        null,
        0,
      ],
      [
        "Prawns",
        "A",
        45,
        2200,
        "Dikkowita",
        "prawns",
        "pending",
        seller,
        null,
        null,
        0,
      ],
      [
        "Sardine",
        "A",
        220,
        550,
        "Mirissa",
        "sardine",
        "closed",
        seller,
        650,
        buyer,
        3,
      ],
      [
        "Mackerel",
        "B",
        85,
        800,
        "Negombo",
        "mackerel",
        "closed",
        seller2,
        1000,
        buyer,
        2,
      ],
    ];
    for (let i = 0; i < items.length; i++) {
      const [
          species,
          grade,
          weight,
          base,
          harbor,
          image,
          status,
          owner,
          highest,
          leader,
          round,
        ] = items[i],
        id = randomUUID(),
        closed = status === "closed";
      const arrival = new Date(Date.now() + (i - 1) * 45 * 60000),
        ends = status === "live" ? new Date(Date.now() + 90 * 60000) : null,
        total = closed ? weight * highest : null;
      await orm.insert(lots).values({
        id,
        code: `HX-00${248 + i}`,
        seller_id: owner,
        species,
        grade,
        weight,
        base_price: base,
        min_increment: 50,
        harbor,
        boat_name: owner === seller ? "Ocean Pearl LK-2048" : "Sea Breeze LK-1702",
        arrival_at: arrival,
        image_key: image,
        status,
        round,
        round_ends_at: ends,
        highest_bid: highest,
        highest_buyer_id: leader,
        arrived: closed,
        actual_weight: closed ? weight : null,
        winner_id: closed ? leader : null,
        final_price: total,
        commission: closed ? total * 0.05 : null,
        commission_rate: closed ? 5 : null,
        payment_due_at: closed ? new Date(Date.now() + (i === 4 ? 24 : -24) * 3600000) : null,
        closed_at: closed ? new Date(Date.now() - 86400000) : null,
        created_at: new Date(Date.now() - (6 - i) * 3600000),
        notes: "Fresh catch, stored on ice. Collection at the harbor after auction manager verification.",
      });
      if (highest) {
        for (let n = 0; n < 3; n++)
          await orm.insert(bids).values({
            id: randomUUID(),
            lot_id: id,
            buyer_id: n === 2 ? leader : n === 0 ? buyer : buyer2,
            amount: highest - (2 - n) * 50,
            round,
            request_key: randomUUID(),
            created_at: new Date(Date.now() - (3 - n) * 900000),
          });
      }
      if (closed && i === 4)
        await orm.insert(payments).values({
          id: randomUUID(), lot_id: id, amount: 40000, reference: "BANK-DEMO-001", recorded_by: admin,
        });
      await orm.insert(auditEvents).values({
        id: randomUUID(),
        lot_id: id,
        actor_id: admin,
        action: closed ? "Auction closed" : status === "live" ? "Round started" : "Catch registered",
        detail: closed
          ? "Winning bid recorded. Payment is due within 48 hours."
          : `${species} ? ${weight} kg ? ${harbor} harbor`,
      });
    }
  }));
}
