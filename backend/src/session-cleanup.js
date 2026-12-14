import { and, inArray, lte, sql } from "drizzle-orm";
import { authSessions } from "./schema.js";

// Expired session rows are no longer usable. Delete only a bounded batch per run;
// independent application processes can safely attempt the same cleanup.
export async function cleanupExpiredSessions(db, batchSize = 500) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 5000) throw new Error('Invalid session cleanup batch size.');
  const result = await db.withOrm((orm) => {
    const expired = lte(authSessions.expires_at, sql`now()`);
    const batch = orm.select({ id: authSessions.id }).from(authSessions)
      .where(expired).orderBy(authSessions.expires_at, authSessions.id).limit(batchSize);
    return orm.delete(authSessions).where(and(inArray(authSessions.id, batch), expired));
  });
  return result.rowCount ?? result.affectedRows ?? 0;
}

export function startSessionCleanup(db, { intervalMs = 60 * 60 * 1000, logger = console } = {}) {
  let stopped = false, pending = null;
  const run = () => {
    if (stopped || pending) return pending;
    pending = cleanupExpiredSessions(db).catch(() => { logger.error('Expired session cleanup failed; it will be retried.'); }).finally(() => { pending = null; });
    return pending;
  };
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  void run();
  return async () => { stopped = true; clearInterval(timer); if (pending) await pending; };
}
