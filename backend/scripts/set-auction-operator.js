import { assignAuctionOperator } from "../src/auction-operator.js";
import { createDatabase } from "../src/db.js";

const email = process.argv[2]?.trim().toLowerCase();
if (!email) throw new Error("Usage: node scripts/set-auction-operator.js <active-admin-email>");
const db = await createDatabase();
try {
  await assignAuctionOperator(db, email);
  console.log(`Auction officer assigned: ${email}`);
} finally {
  await db.close();
}
