import { test } from "node:test";
import assert from "node:assert/strict";
import { paymentIntentForSubmission, correctionIntentForSubmission, correctionBalancePreview, retainFinancialIntent, readFinancialIntent } from "../src/payment-retry.js";
import { financialAmount } from "../src/api.js";

test("retained financial intent reads fail closed on unavailable or malformed storage", () => {
  assert.equal(readFinancialIntent({ getItem() { throw new Error('unavailable'); } }, 'key', 'payment').error, true);
  assert.equal(readFinancialIntent(() => { throw new Error('storage getter unavailable'); }, 'key', 'payment').error, true);
  for (const raw of ['{broken', '{}', 'null']) assert.equal(readFinancialIntent({ getItem: () => raw }, 'key', 'correction').error, true);
  assert.deepEqual(readFinancialIntent({ getItem: () => null }, 'key', 'payment'), { intent: null, error: false });
});

test("financial amounts display two decimal places", () => {
  for (const [value, expected] of [[1000, "1,000.00"], [1250.5, "1,250.50"], [0, "0.00"], [156969.13, "156,969.13"]]) assert.equal(financialAmount(value), expected);
});

test("correction preview calculates exact balances and rejects invalid values", () => {
  assert.equal(correctionBalancePreview({ balance: "100.00", effective: "60.00", amount: "90.01" }), "69.99");
  assert.equal(correctionBalancePreview({ balance: "100.00", effective: "60.00", amount: "45.00" }), "115.00");
  assert.equal(correctionBalancePreview({ balance: "100.00", effective: "60.00", amount: "0" }), "160.00");
  assert.throws(() => correctionBalancePreview({ balance: "100", effective: "60", amount: "0.001" }));
  assert.throws(() => correctionBalancePreview({ balance: "100", effective: "60", amount: "160.01" }));
});

function lostResponseServer() {
  const records = new Map();
  const requests = [];
  let loseResponse = true;
  return {
    records, requests,
    async submit(payload) {
      requests.push(structuredClone(payload));
      const previous = records.get(payload.request_key);
      if (previous) assert.deepEqual(payload, previous);
      else records.set(payload.request_key, structuredClone(payload));
      if (loseResponse) { loseResponse = false; throw new Error("response lost"); }
      return { ok: true };
    },
  };
}

test("payment retry after lost response with zero outstanding balance", async () => {
  const server = lostResponseServer();
  const payload = paymentIntentForSubmission({ amount: "50000", reference: "RECEIPT", method: "cash", balance: "50000", createKey: () => "payment-key" });
  await assert.rejects(server.submit(payload), /response lost/);
  const retry = paymentIntentForSubmission({ existing: payload, amount: "50000", reference: "RECEIPT", method: "cash", balance: "0", createKey: () => { throw new Error("unexpected key"); } });
  await server.submit(retry);
  assert.deepEqual(server.requests, [payload, payload]);
  assert.equal(server.records.size, 1);
});

test("correction retry after lost response with refreshed effective amount", async () => {
  const server = lostResponseServer();
  const payload = correctionIntentForSubmission({ amount: "45000", reason: "Correct receipt", effective: "60000", balance: "0", createKey: () => "correction-key" });
  await assert.rejects(server.submit(payload), /response lost/);
  const retry = correctionIntentForSubmission({ existing: payload, amount: "45000", reason: "Correct receipt", effective: "45000", balance: "15000", createKey: () => { throw new Error("unexpected key"); } });
  await server.submit(retry);
  assert.deepEqual(server.requests, [payload, payload]);
  assert.equal(server.records.size, 1);
});

test("uncertain financial requests remain retained through later rejection until confirmed", () => {
  assert.equal(retainFinancialIntent({ previouslyUnresolved: false, confirmed: false }), true);
  for (const status of [401, 403, 400, 409, 429, 500, undefined]) assert.equal(retainFinancialIntent({ previouslyUnresolved: true, confirmed: false, status }), true);
  assert.equal(retainFinancialIntent({ previouslyUnresolved: true, confirmed: true }), false);
  assert.equal(retainFinancialIntent({ previouslyUnresolved: false, confirmed: false, status: 400 }), false);
});

test("unresolved payment and correction reject conflicting retry payloads", () => {
  const payment = { amount: 50000, method: "cash", reference: "receipt", request_key: "original" };
  assert.throws(() => paymentIntentForSubmission({ existing: payment, amount: "1", reference: "receipt", method: "cash" }));
  const correction = { corrected_amount: 45000, reason: "Correct receipt", request_key: "original" };
  assert.throws(() => correctionIntentForSubmission({ existing: correction, amount: "45000", reason: "Different reason" }));
  assert.equal(payment.request_key, "original"); assert.equal(correction.request_key, "original");
});
