const cents = (value) => {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) throw new Error("Invalid monetary value");
  return BigInt(match[1]) * 100n + BigInt((match[2] || "").padEnd(2, "0"));
};

// Recorded timestamps describe administrative records, not proven receipt by the harbor.
export function reconstructPaymentHistory({ gross, originalDeadline, payments, corrections, extensions, now, closedAt, lotId, effectiveDeadline, effectivePaid }) {
  if (!originalDeadline || gross == null) return { recorded_overdue_occurrences: [], recorded_settlement_at: null, recorded_late_settlement: false, qualifying_overdue_occurrences: [], historical_evidence: "insufficient" };
  const cutoff = new Date(now).getTime();
  const invalidResult = () => ({ recorded_overdue_occurrences: [], recorded_settlement_at: null, recorded_late_settlement: false, qualifying_overdue_occurrences: [], historical_evidence: "insufficient" });
  if (!Number.isFinite(cutoff) || !Number.isFinite(new Date(originalDeadline).getTime()) || (closedAt && !Number.isFinite(new Date(closedAt).getTime()))) return invalidResult();
  const closure = closedAt ? new Date(closedAt).getTime() : -Infinity;
  if (new Date(originalDeadline).getTime() < closure) return invalidResult();
  let unreliableAt = Infinity;
  const invalid = (time) => { unreliableAt = Math.min(unreliableAt, Number.isFinite(time) ? time : -Infinity); };
  const safeAmount = (v, time) => { try { return cents(v); } catch { invalid(time); return 0n; } };
  const events = [
    ...payments.map((p) => { const time = p.created_at == null ? NaN : new Date(p.created_at).getTime(); return { time, kind: "payment", id: p.id, lotId: p.lot_id, amount: safeAmount(p.amount, time) }; }),
    ...corrections.map((c) => { const time = c.created_at == null ? NaN : new Date(c.created_at).getTime(); return { time, kind: "correction", id: c.payment_id, lotId: c.lot_id, previous: c.previous_amount == null ? null : safeAmount(c.previous_amount, time), amount: safeAmount(c.corrected_amount, time) }; }),
  ].sort((a, b) => a.time - b.time);
  const deadlines = [...extensions].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  for (const event of events) if (!Number.isFinite(event.time) || event.time < closure || !event.id || (lotId && event.lotId && event.lotId !== lotId)) invalid(event.time);
  let deadline = new Date(originalDeadline).getTime(), deadlineKnownSince = closure, index = 0, paid = 0n, settlement = null;
  let target; try { target = cents(gross); } catch { return invalidResult(); }
  const amounts = new Map(), amountKnownSince = new Map(), occurrences = [];
  const advance = (until) => {
    while (index < events.length && events[index].time <= until) {
      const event = events[index++];
      if (index < events.length && events[index].time === event.time && (events[index].kind === "correction" || event.kind === "correction")) invalid(event.time);
      if (event.kind === "payment" && amounts.has(event.id)) invalid(event.time);
      if (event.kind === "correction" && (!amounts.has(event.id) || event.previous === null || event.previous !== amounts.get(event.id))) invalid(amountKnownSince.get(event.id) ?? -Infinity);
      const old = amounts.get(event.id) || 0n;
      paid += event.amount - old; amounts.set(event.id, event.amount);
      amountKnownSince.set(event.id, event.time);
      if (paid < 0n || paid > target) invalid(event.time);
      if (event.kind === "correction" && event.time === deadline && (paid < target) !== (paid - event.amount + old < target)) invalid(event.time);
      if (paid >= target && paid - event.amount + old < target) settlement = event.time;
      if (paid < target) settlement = null;
    }
  };
  for (const [extensionIndex, extension] of deadlines.entries()) {
    const at = extension.created_at == null ? NaN : new Date(extension.created_at).getTime();
    if (!Number.isFinite(at) || at < closure || (lotId && extension.lot_id && extension.lot_id !== lotId)) { invalid(at); break; }
    if (at > cutoff) break;
    if (deadline <= cutoff && at > deadline) { advance(deadline); if (paid < target && deadline < unreliableAt) occurrences.push(new Date(deadline).toISOString()); }
    const nextExtension = deadlines[extensionIndex + 1];
    if (nextExtension && nextExtension.created_at != null && new Date(nextExtension.created_at).getTime() === at) { invalid(at); break; }
    const next = extension.new_deadline == null ? NaN : new Date(extension.new_deadline).getTime();
    const previous = extension.previous_deadline == null ? NaN : new Date(extension.previous_deadline).getTime();
    if (!Number.isFinite(next) || previous !== deadline || next <= deadline) { invalid(Number.isFinite(previous) && previous > deadline ? deadlineKnownSince : at); break; }
    deadline = next;
    deadlineKnownSince = at;
  }
  if (deadline <= cutoff && deadline < unreliableAt) { advance(deadline); if (paid < target && deadline < unreliableAt && !occurrences.includes(new Date(deadline).toISOString())) occurrences.push(new Date(deadline).toISOString()); }
  advance(cutoff);
  if (effectiveDeadline !== undefined && (effectiveDeadline == null || new Date(effectiveDeadline).getTime() !== deadline)) invalid(-Infinity);
  if (effectivePaid !== undefined) { try { if (cents(effectivePaid) !== paid) invalid(-Infinity); } catch { invalid(-Infinity); } }
  const reliableOccurrences = occurrences.filter((time) => new Date(time).getTime() < unreliableAt);
  return { recorded_overdue_occurrences: reliableOccurrences, recorded_settlement_at: settlement === null || settlement >= unreliableAt ? null : new Date(settlement).toISOString(), recorded_late_settlement: settlement !== null && settlement < unreliableAt && reliableOccurrences.some((time) => new Date(time).getTime() < settlement), qualifying_overdue_occurrences: [], historical_evidence: unreliableAt <= cutoff ? "insufficient" : "buyer_attribution_unknown" };
}
