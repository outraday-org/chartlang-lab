import assert from "node:assert/strict";
import test from "node:test";
import { findPivots, findStructures } from "./chart-structure.ts";
import type { SetupBar } from "./chart-setups.ts";
import { drawStructure, headline, shortlistStructures } from "../scripts/structures.mjs";

const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
const series = (closes: number[]): SetupBar[] => closes.map((close, i) => {
  const open = i ? closes[i - 1] : close;
  return { day: day(i), open, high: Math.max(open, close) + 0.5, low: Math.min(open, close) - 0.5, close, volume: 1000 };
});
const rows = (bars: SetupBar[]) => bars.map(row => ({ ...row, state: "final" as const, availableAt: `${row.day}T22:00:00.000Z`, revision: "t", closeAt: `${row.day}T21:00:00.000Z` }));

// A rising channel: lows on 50 + 0.1i every 50 bars, highs 6 above; the last close falls through the lower rail.
const base = (i: number) => 50 + 0.1 * i;
const channel = [...Array.from({ length: 291 }, (_, i) => base(i) + 3 * (1 - Math.cos((2 * Math.PI * i) / 50))), base(291) - 1.5];

// A flat floor at 100 that price returned to from above every 60 bars, and is back at today.
const floor = Array.from({ length: 301 }, (_, i) => 100 + 8 * Math.abs(Math.sin((Math.PI * i) / 60)));

test("pivots carry the largest scale they win on", () => {
  const pivots = findPivots(series(floor));
  const lows = pivots.filter(p => p.side === "low" && p.scale >= 20).map(p => p.i);
  assert.deepEqual(lows, [60, 120, 180, 240]);
});

test("a close through the lower rail of a rising channel is a channel break, drawn by the script", async () => {
  const bars = series(channel);
  const found = findStructures(bars).find(s => s.kind === "channel");
  assert.ok(found);
  assert.equal(found.side, "support");
  assert.equal(found.event, "break");
  assert.ok(found.touches.length >= 3);
  assert.match(headline("XYZ", found), /^\$XYZ fell out of its \d+-month channel$/);
  const drawn = await drawStructure(rows(bars), found);
  assert.equal(drawn.lines.length, 2);
  assert.equal(drawn.lines[0].anchors[0].price, found.line!.a.price);
});

test("a return to a floor that held four times is a zone test, drawn by the script", async () => {
  const bars = series(floor);
  const found = findStructures(bars).find(s => s.kind === "zone");
  assert.ok(found);
  assert.equal(found.side, "support");
  assert.equal(found.event, "test");
  assert.equal(found.touches.length, 4);
  assert.equal(headline("XYZ", found), "$XYZ is back at a floor that held 4 times");
  const drawn = await drawStructure(rows(bars), found);
  assert.equal(drawn.zone.anchors[0].price, found.zone!.top);
});

test("swing highs at a level price keeps closing through make no zone", () => {
  // Swings alternate between ±6 and ±12: the highs at 106 are crossed by every wide swing.
  const chop = series(Array.from({ length: 301 }, (_, i) => 100 + (Math.floor(i / 40) % 2 ? 12 : 6) * Math.sin((2 * Math.PI * i) / 40)));
  assert.equal(findStructures(chop).filter(s => s.kind === "zone").length, 0);
});

test("the shortlist keeps one structure per stock, strong ones first", () => {
  const row = (symbol: string, score: number, rank = 1) => ({ symbol, score, rank }) as never;
  const picked = shortlistStructures([row("A", 11), row("A", 14), row("B", 9), row("C", 12)], { top: 5 });
  assert.deepEqual(picked.map((r: { symbol: string; score: number }) => [r.symbol, r.score]), [["A", 14], ["C", 12]]);
});

test("short history yields nothing", () => {
  assert.deepEqual(findStructures(series(floor.slice(0, 200))), []);
});
