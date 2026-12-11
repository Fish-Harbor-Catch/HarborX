export function registeredBoats(accounts) {
  return accounts
    .filter(({ role, boat_name }) => role === "seller" && boat_name?.trim())
    .map(({ id, name, boat_name }) => ({
      id,
      owner: name,
      name: boat_name.trim(),
    }));
}

export function activeRound(lot, now = Date.now()) {
  return lot.status === "live" && Date.parse(lot.round_ends_at) > now;
}

export function monthlyTotals(
  records,
  stamp,
  amount,
  months,
  now = new Date(),
) {
  const periods = new Map();
  for (let offset = months - 1; offset >= 0; offset--) {
    const month = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset),
    );
    periods.set(month.toISOString().slice(0, 7), { month, value: 0 });
  }
  for (const record of records) {
    if (!record[stamp]) continue;
    const time = new Date(record[stamp]);
    if (!Number.isFinite(time.getTime()) || time > now) continue;
    const period = periods.get(time.toISOString().slice(0, 7));
    if (period) period.value += amount(record);
  }
  return [...periods.values()];
}
