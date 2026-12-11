import assert from "node:assert/strict";
import test from "node:test";
import { findSetups, type SetupBar } from "./chart-setups.ts";
import { drawLevel } from "../scripts/render-setup.mjs";

const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
const bar = (close: number, i: number): SetupBar => ({ day: day(i), open: close, high: close + 1, low: close - 1, close, volume: 1000 });
const line = (from: number, to: number, steps: number) => Array.from({ length: steps }, (_, i) => from + (to - from) * (i + 1) / steps);
const rows = (bars: SetupBar[]) => bars.map(row => ({ ...row, state: "final" as const, availableAt: `${row.day}T22:00:00.000Z`, revision: "t", closeAt: `${row.day}T21:00:00.000Z` }));

// Low at 80 about 190 sessions ago, rally to 130, then a slide back into it.
const retest = [100, ...line(100, 80, 80), ...line(80, 130, 120), ...line(130, 80.5, 70)].map(bar);

test("a slide back into last year's low is a low test, and the script draws that level", async () => {
  const found = findSetups(retest);
  assert.deepEqual(found.map(setup => setup.kind), ["low-test"]);
  assert.equal(found[0].level, 79);
  assert.equal((await drawLevel(rows(retest), found[0])).line?.price, 79);
});

test("a first close under that low is a breakdown, and an already broken level is not fresh", () => {
  const broken = [...retest, bar(76, retest.length)];
  assert.deepEqual(findSetups(broken).map(setup => setup.kind), ["breakdown"]);
  assert.deepEqual(findSetups([...broken, bar(75, broken.length)]), []);
});

test("a close above a tight 60-session range is a range breakout drawn at the range top", async () => {
  const flat = [...line(60, 100, 220), ...Array.from({ length: 70 }, (_, i) => 100 + (i % 5)), 108].map(bar);
  const found = findSetups(flat).find(setup => setup.kind === "range-breakout");
  assert.equal(found?.level, 105);
  assert.equal((await drawLevel(rows(flat), found!)).line?.price, 105);
});

test("short history yields nothing", () => {
  assert.deepEqual(findSetups(retest.slice(-200)), []);
});
