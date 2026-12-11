export function deadlineTime(value) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}
export function deadlineDate(value) {
  const time = deadlineTime(value);
  return time === null ? null : new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "short" }).format(time);
}
export function deadlineDuration(deadline, serverTime, elapsed = 0) {
  const due = deadlineTime(deadline), server = deadlineTime(serverTime);
  if (due === null || server === null) return null;
  const difference = due - server - Math.max(0, elapsed);
  const minutes = Math.floor(Math.abs(difference) / 60000);
  return { overdue: difference <= 0, hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}
