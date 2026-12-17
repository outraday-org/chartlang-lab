import assert from "node:assert/strict";
import test from "node:test";
import { assertUse, evaluateScopedDisplayRights } from "./case-permissions.mjs";

const use = { audience: "private", channel: "local", territory: "local", purpose: "structure-review", disclosures: ["still"] };

test("assertUse accepts a complete private or public use", () => {
  assert.doesNotThrow(() => assertUse(use));
  assert.doesNotThrow(() => assertUse({ ...use, audience: "public", disclosures: ["still", "code"] }));
});

test("assertUse refuses an incomplete or unsupported use by name", () => {
  for (const bad of [
    undefined, null,
    { ...use, audience: "team" },
    { ...use, disclosures: [] },
    { ...use, disclosures: ["still", "screenshot"] },
    { ...use, disclosures: "still" },
    { ...use, channel: "" },
    { ...use, territory: "   " },
    { ...use, purpose: "x".repeat(513) },
    { ...use, purpose: 7 },
  ]) {
    assert.throws(() => assertUse(bad), /export-use-required/, JSON.stringify(bad));
  }
});

test("scoped display rights refuse a bad use before reading the payload", () => {
  assert.throws(() => evaluateScopedDisplayRights(undefined, { ...use, channel: "" }), /export-use-required/);
});

test("scoped display rights need a confirmed real source and at least one approval", () => {
  const payload = { source: { kind: "real" } };
  assert.throws(() => evaluateScopedDisplayRights({ source: { kind: "synthetic" } }, use, { confirmed: true, approvals: [{}] }), /operator-display-confirmation-required/);
  assert.throws(() => evaluateScopedDisplayRights(payload, use, { confirmed: false, approvals: [{}] }), /operator-display-confirmation-required/);
  assert.throws(() => evaluateScopedDisplayRights(payload, use, { confirmed: true, approvals: [] }), /real-display-approval-required/);
  assert.throws(() => evaluateScopedDisplayRights(payload, use, { confirmed: true, approvals: Array(51).fill({}) }), /real-display-approval-required/);
});
