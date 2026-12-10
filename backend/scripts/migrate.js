import { createDatabase } from "../src/db.js";

try {
  const db = await createDatabase();
  await db.close();
  console.log("Database migrations are up to date.");
} catch (error) {
  // Connection errors may contain connection information; never print the URL.
  console.error(
    "Database migration failed. Check connectivity, permissions and schema compatibility.",
  );
  if (
    error.message.startsWith("Baseline rejected:") ||
    error.message.startsWith("Migration history mismatch:")
  )
    console.error(error.message);
  process.exitCode = 1;
}
