import assert from "node:assert/strict";
import test from "node:test";
import { parseStructureArgs } from "./structures.mjs";

const required = ["--dataset", "d1", "--rights", "rights.json", "--out", "out"];

test("structures args: defaults are the private local default-preset run", () => {
  const { values, top, wanted, use } = parseStructureArgs(required);
  assert.equal(values.preset, "default");
  assert.equal(values.mode, "all");
  assert.equal(top, 8);
  assert.equal(wanted, null);
  assert.deepEqual(use, { audience: "private", channel: "local", territory: "local", purpose: "structure-review",
    disclosures: ["still", "market-values", "code"] });
});

test("structures args: symbols are trimmed, upper-cased and de-duplicated", () => {
  const { wanted } = parseStructureArgs([...required, "--symbols", " aapl, msft ,AAPL"]);
  assert.deepEqual([...wanted], ["AAPL", "MSFT"]);
});

test("structures args: a missing dataset, rights or out names the usage", () => {
  for (const drop of ["--dataset", "--rights", "--out"]) {
    const at = required.indexOf(drop);
    const args = [...required.slice(0, at), ...required.slice(at + 2)];
    assert.throws(() => parseStructureArgs(args), /^.*usage: pnpm structures/);
  }
});

test("structures args: any preset but default is refused by name", () => {
  for (const preset of ["swing", "tight", ""]) {
    assert.throws(() => parseStructureArgs([...required, "--preset", preset]), /unsupported-zone-preset/);
  }
  assert.doesNotThrow(() => parseStructureArgs([...required, "--preset", "default"]));
});

test("structures args: paid review needs its explicit allow and never runs scan-only", () => {
  assert.throws(() => parseStructureArgs([...required, "--review"]), /paid-review-needs-explicit-allow-paid-review/);
  assert.throws(() => parseStructureArgs([...required, "--review", "--allow-paid-review", "--scan-only"]), /scan-only-cannot-review-images/);
  assert.doesNotThrow(() => parseStructureArgs([...required, "--review", "--allow-paid-review"]));
});

test("structures args: top must be a safe integer in 1..50", () => {
  for (const top of ["0", "51", "2.5", "abc", "-1"]) {
    assert.throws(() => parseStructureArgs([...required, `--top=${top}`]), /invalid-structure-top/, top);
  }
  assert.equal(parseStructureArgs([...required, "--top", "50"]).top, 50);
});

test("structures args: an unknown flag is refused", () => {
  assert.throws(() => parseStructureArgs([...required, "--force"]));
});
