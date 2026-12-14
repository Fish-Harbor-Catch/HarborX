import { test } from "node:test";
import assert from "node:assert/strict";
import { reconstructPaymentHistory } from "../src/payment-overdue-history.js";

const base = { gross: "100.00", originalDeadline: "2026-01-01T12:00:00Z", now: "2026-01-01T16:00:00Z", payments: [], corrections: [], extensions: [] };
const payment = (time, amount = "100.00") => ({ id: "p", amount, created_at: `2026-01-01T${time}:00Z` });
const extension = (time, deadline, previous = "12:00") => ({ created_at: `2026-01-01T${time}:00Z`, previous_deadline: `2026-01-01T${previous}:00Z`, new_deadline: `2026-01-01T${deadline}:00Z` });
test("recorded overdue history survives late settlement without asserting buyer fault", () => {
  const h = reconstructPaymentHistory({ ...base, payments: [payment("11:00", "60.00"), { ...payment("13:00", "40.00"), id: "q" }] });
  assert.deepEqual(h.recorded_overdue_occurrences, ["2026-01-01T12:00:00.000Z"]);
  assert.equal(h.recorded_late_settlement, true); assert.deepEqual(h.qualifying_overdue_occurrences, []); assert.equal(h.historical_evidence, "buyer_attribution_unknown");
});
test("recorded deadlines respect on-time settlement and extensions", () => {
  for (const time of ["11:00", "12:00"]) assert.deepEqual(reconstructPaymentHistory({ ...base, payments: [payment(time)] }).recorded_overdue_occurrences, []);
  assert.deepEqual(reconstructPaymentHistory({ ...base, payments: [payment("13:00")], extensions: [extension("11:30", "14:00")] }).recorded_overdue_occurrences, []);
  assert.deepEqual(reconstructPaymentHistory({ ...base, payments: [payment("13:00")], extensions: [extension("12:30", "14:00")] }).recorded_overdue_occurrences, ["2026-01-01T12:00:00.000Z"]);
});
test("administrative reversal after on-time settlement does not create past deadline occurrence", () => {
  const h = reconstructPaymentHistory({ ...base, payments: [payment("11:00")], corrections: [{ payment_id: "p", previous_amount: "100.00", corrected_amount: "0.00", created_at: "2026-01-01T15:00:00Z" }] });
  assert.deepEqual(h.recorded_overdue_occurrences, []); assert.equal(h.recorded_settlement_at, null);
  assert.equal(reconstructPaymentHistory({ ...base, originalDeadline: null }).historical_evidence, "insufficient");
});
test("multiple extensions preserve earlier recorded deadline occurrences", () => {
  const timely = reconstructPaymentHistory({ ...base, payments: [payment("15:00")], extensions: [extension("11:30", "14:00"), extension("13:30", "16:00", "14:00")] });
  assert.deepEqual(timely.recorded_overdue_occurrences, []);
  const late = reconstructPaymentHistory({ ...base, extensions: [extension("12:30", "14:00"), extension("14:30", "16:00", "14:00")] });
  assert.deepEqual(late.recorded_overdue_occurrences, ["2026-01-01T12:00:00.000Z", "2026-01-01T14:00:00.000Z", "2026-01-01T16:00:00.000Z"]);
});
test("missing or inconsistent correction history is insufficient", () => {
  const correction = { payment_id: "p", previous_amount: "50.00", corrected_amount: "40.00", created_at: "2026-01-01T11:30:00Z" };
  for (const payments of [[], [payment("11:00")]]) assert.equal(reconstructPaymentHistory({ ...base, payments, corrections: [correction] }).historical_evidence, "insufficient");
});
test("valid correction chain retains reliable evidence", () => {
  const corrections = [{ payment_id: "p", previous_amount: "60.00", corrected_amount: "80.00", created_at: "2026-01-01T11:10:00Z" }, { payment_id: "p", previous_amount: "80.00", corrected_amount: "100.00", created_at: "2026-01-01T11:20:00Z" }];
  const h = reconstructPaymentHistory({ ...base, payments: [payment("11:00", "60.00")], corrections });
  assert.equal(h.historical_evidence, "buyer_attribution_unknown"); assert.deepEqual(h.recorded_overdue_occurrences, []);
});
test("invalid extension preserves reliable earlier overdue occurrence", () => {
  const h = reconstructPaymentHistory({ ...base, extensions: [extension("12:30", "14:00", "11:00")] });
  assert.equal(h.historical_evidence, "insufficient"); assert.deepEqual(h.recorded_overdue_occurrences, ["2026-01-01T12:00:00.000Z"]);
});
test("current deadline and payment mismatches mark evidence insufficient", () => {
  assert.equal(reconstructPaymentHistory({ ...base, effectiveDeadline: "2026-01-01T14:00:00Z" }).historical_evidence, "insufficient");
  assert.equal(reconstructPaymentHistory({ ...base, effectivePaid: "1.00" }).historical_evidence, "insufficient");
});
test("future payment does not change earlier recorded settlement", () => {
  const h = reconstructPaymentHistory({ ...base, payments: [payment("11:00"), payment("17:00")] });
  assert.equal(h.recorded_settlement_at, "2026-01-01T11:00:00.000Z");
});

test("correction before its original payment is insufficient", () => {
  const h = reconstructPaymentHistory({ ...base, payments: [payment("11:30", "60.00")], corrections: [{ payment_id: "p", previous_amount: "60.00", corrected_amount: "80.00", created_at: "2026-01-01T11:00:00Z" }] });
  assert.equal(h.historical_evidence, "insufficient");
});
test("invalid payment timestamps and events before closure are insufficient", () => {
  for (const p of [{ ...payment("11:00"), created_at: "invalid" }, payment("10:00")]) {
    const h = reconstructPaymentHistory({ ...base, closedAt: "2026-01-01T10:30:00Z", payments: [p] });
    assert.equal(h.historical_evidence, "insufficient");
  }
});
test("independent simultaneous payments reaching settlement are unambiguous", () => {
  const h = reconstructPaymentHistory({ ...base, payments: [payment("12:00", "60.00"), { ...payment("12:00", "40.00"), id: "q" }] });
  assert.equal(h.historical_evidence, "buyer_attribution_unknown"); assert.deepEqual(h.recorded_overdue_occurrences, []); assert.equal(h.recorded_settlement_at, "2026-01-01T12:00:00.000Z");
});
test("simultaneous payment and correction do not assume UUID ordering", () => {
  const h = reconstructPaymentHistory({ ...base, payments: [payment("11:00", "60.00")], corrections: [{ payment_id: "p", previous_amount: "60.00", corrected_amount: "100.00", created_at: "2026-01-01T11:00:00Z" }] });
  assert.equal(h.historical_evidence, "insufficient");
});
test("simultaneous corrections without reliable ordering are uncertain", () => {
  const h = reconstructPaymentHistory({ ...base, payments: [payment("10:00", "60.00")], corrections: [{ payment_id: "p", previous_amount: "60.00", corrected_amount: "80.00", created_at: "2026-01-01T11:00:00Z" }, { payment_id: "p", previous_amount: "80.00", corrected_amount: "100.00", created_at: "2026-01-01T11:00:00Z" }] });
  assert.equal(h.historical_evidence, "insufficient");
});
test("extension approved exactly at deadline replaces that deadline", () => {
  const h = reconstructPaymentHistory({ ...base, extensions: [extension("12:00", "14:00")] });
  assert.equal(h.historical_evidence, "buyer_attribution_unknown"); assert.deepEqual(h.recorded_overdue_occurrences, ["2026-01-01T14:00:00.000Z"]);
});
test("missing extension history fails deadline snapshot reconciliation", () => {
  const h = reconstructPaymentHistory({ ...base, effectiveDeadline: "2026-01-01T15:00:00Z" });
  assert.equal(h.historical_evidence, "insufficient");
});

test("historical overpayment is not treated as reliable settlement", () => {
  const h = reconstructPaymentHistory({ ...base, payments: [payment("11:00", "120.00")], effectivePaid: "120.00" });
  assert.equal(h.historical_evidence, "insufficient");
  assert.equal(h.recorded_settlement_at, null);
});

test('reliable overdue occurrence survives a later invalid correction', () => {
  const h = reconstructPaymentHistory({ ...base, payments: [payment('13:00','60.00')], corrections: [{ payment_id:'p', previous_amount:'50.00', corrected_amount:'40.00', created_at:'2026-01-01T15:00:00Z' }], effectivePaid:'40.00' });
  assert.equal(h.historical_evidence,'insufficient'); assert.deepEqual(h.recorded_overdue_occurrences,['2026-01-01T12:00:00.000Z']);
});
test('missing earlier correction can invalidate an apparently overdue deadline', () => {
  const h = reconstructPaymentHistory({ ...base, payments:[payment('11:00','60.00')], corrections:[{payment_id:'p',previous_amount:'100.00',corrected_amount:'40.00',created_at:'2026-01-01T15:00:00Z'}],effectivePaid:'40.00' });
  assert.equal(h.historical_evidence,'insufficient'); assert.deepEqual(h.recorded_overdue_occurrences,[]);
});
test('unexplained balance or deadline snapshot mismatch invalidates earlier occurrences', () => {
  for (const extra of [{effectivePaid:'40.00'}, {effectiveDeadline:'2026-01-01T14:00:00Z'}]) {
    const h=reconstructPaymentHistory({...base,...extra});assert.equal(h.historical_evidence,'insufficient');assert.deepEqual(h.recorded_overdue_occurrences,[]);
  }
});
test('equal-time extensions do not invent chronological ordering', () => {
  const h=reconstructPaymentHistory({...base,extensions:[extension('12:30','14:00'),extension('12:30','16:00','14:00')]});
  assert.equal(h.historical_evidence,'insufficient');assert.deepEqual(h.recorded_overdue_occurrences,['2026-01-01T12:00:00.000Z']);
});
test('payment and extension at the same time retain an unambiguous later deadline', () => {
  const h=reconstructPaymentHistory({...base,payments:[payment('11:30')],extensions:[extension('11:30','14:00')]});
  assert.equal(h.historical_evidence,'buyer_attribution_unknown');assert.deepEqual(h.recorded_overdue_occurrences,[]);
});

test('correction crossing settlement exactly at deadline is uncertain', () => {
  const h=reconstructPaymentHistory({...base,payments:[payment('11:00')],corrections:[{payment_id:'p',previous_amount:'100.00',corrected_amount:'0.00',created_at:'2026-01-01T12:00:00Z'}]});
  assert.equal(h.historical_evidence,'insufficient');assert.deepEqual(h.recorded_overdue_occurrences,[]);assert.equal(h.recorded_settlement_at,null);
});

test('original deadline before the known auction closure is insufficient', () => {
  const h=reconstructPaymentHistory({...base,closedAt:'2026-01-01T13:00:00Z'});
  assert.equal(h.historical_evidence,'insufficient');assert.deepEqual(h.recorded_overdue_occurrences,[]);
});
