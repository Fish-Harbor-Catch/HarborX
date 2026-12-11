import { test } from "node:test";
import assert from "node:assert/strict";
import { createCommissionSubmitter } from "../src/commission-settings.js";

test("commission submitter accepts valid rates and rejects invalid inputs without requests", async () => {
  const calls = [];
  const submit = createCommissionSubmitter(async (path, options) => { calls.push({ path, options }); return { commission_rate: options.body.rate }; });
  for (const value of ["0", "5", "7.25", "100"]) assert.deepEqual(await submit(value), { status: "success", rate: Number(value) });
  for (const value of ["-1", "100.01", "7.251", "", "abc"]) assert.deepEqual(await submit(value), { status: "invalid" });
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.map((c) => c.options.body.rate), [0, 5, 7.25, 100]);
  assert.ok(calls.every((c) => c.path === "/settings/commission" && c.options.method === "PATCH"));
});

test("commission submitter prevents duplicate requests while saving", async () => {
  let finish, calls = 0;
  const submit = createCommissionSubmitter(() => { calls++; return new Promise((resolve) => { finish = resolve; }); });
  const pending = submit("7.25");
  assert.deepEqual(await submit("7.25"), { status: "busy" });
  assert.equal(calls, 1);
  finish({ commission_rate: 7.25 });
  assert.deepEqual(await pending, { status: "success", rate: 7.25 });
});

test("commission submitter clears saving after API, network and authorization failures", async () => {
  for (const error of [Object.assign(new Error("rejected"), { status: 400 }), new Error("network"), Object.assign(new Error("unauthorized"), { status: 403 })]) {
    let calls = 0;
    const submit = createCommissionSubmitter(async () => { if (++calls === 1) throw error; return { commission_rate: 5 }; });
    assert.deepEqual(await submit("7.25"), { status: "error" });
    assert.deepEqual(await submit("5"), { status: "success", rate: 5 });
  }
});
