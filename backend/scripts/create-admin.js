import { randomUUID } from "node:crypto";
import { createDatabase } from "../src/db.js";
import { hashPassword } from "../src/security.js";
import { z } from "zod";
import { users } from "../src/schema.js";
const d = z
  .object({
    name: z.string().min(2),
    email: z.email().transform((s) => s.toLowerCase()),
    password: z.string().min(12).max(128),
  })
  .safeParse({
    name: process.env.ADMIN_NAME,
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  });
if (!d.success) {
  console.error(
    "Set ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD (12+ characters) in backend/.env or your shell.",
  );
  process.exit(1);
}
const db = await createDatabase();
try {
  const u = d.data;
  const [admin] = await db.withOrm((orm) => orm.insert(users).values({
    id: randomUUID(),
    name: u.name,
    email: u.email,
    password_hash: hashPassword(u.password),
    role: "admin",
    verified: true,
    verification_status: "verified",
  }).onConflictDoNothing({ target: users.email }).returning({ email: users.email }));
  if (admin) console.log(`Admin created: ${admin.email}`);
  else {
    console.error("This email already exists.");
    process.exitCode = 1;
  }
} catch {
  // ORM errors can include bound values, including credential hashes.
  console.error("Admin could not be created.");
  process.exitCode = 1;
} finally {
  await db.close();
}
