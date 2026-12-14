// Expired session rows are no longer usable. Delete only a bounded batch per run;
// independent application processes can safely attempt the same cleanup.
export async function cleanupExpiredSessions(db, batchSize = 500) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 5000) throw new Error('Invalid session cleanup batch size.');
  const result = await db.query('DELETE FROM auth_sessions WHERE id IN (SELECT id FROM auth_sessions WHERE expires_at <= NOW() ORDER BY expires_at,id LIMIT $1) AND expires_at <= NOW()', [batchSize]);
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
