import { test } from "node:test";
import assert from "node:assert/strict";
import { deadlineTime, deadlineDate, deadlineDuration } from "../src/payment-deadline.js";

test("payment deadline parsing and Colombo display handle missing data", () => {
  assert.equal(deadlineTime(null), null); assert.equal(deadlineTime(""), null); assert.equal(deadlineTime("invalid"), null);
  assert.match(deadlineDate("2026-01-01T06:30:00Z"), /12:00/);
  assert.equal(deadlineDuration("2026-01-01T06:30:00Z", null), null);
});
test("payment deadline duration handles remaining overdue and boundary", () => {
  const server = "2026-01-01T00:00:00Z", due = "2026-01-01T01:25:00Z";
  assert.deepEqual(deadlineDuration(due, server), { overdue: false, hours: 1, minutes: 25 });
  assert.deepEqual(deadlineDuration(due, server, 5100000), { overdue: true, hours: 0, minutes: 0 });
  assert.deepEqual(deadlineDuration(due, server, 7800000), { overdue: true, hours: 0, minutes: 45 });
});
