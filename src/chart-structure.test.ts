import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";
import { findPivots, findStructures, replayZones, zoneBar, findZoneStructures } from "./chart-structure.ts";
import { createSupportResistanceEngine } from "@invinite-org/chartlang-runtime/structures";
import { evaluateScopedDisplayRights } from "../scripts/case-permissions.mjs";
import type { SetupBar } from "./chart-setups.ts";
import { drawStructure, headline, shortlistStructures, shadedStartIndex, chartCard, scanStructures, altText, engineIdentity } from "../scripts/structures.mjs";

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
  assert.equal(headline("XYZ", found), "$XYZ: support band near this close");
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

for (const options of [undefined, { mode: "percent" as const, tolerancePercent: 0.5 }]) {
  test(`pure engine, Lab and actual compiled TA drawings agree (${options?.mode ?? "atr"})`, async () => {
    const bars = series(floor);
    const engine = createSupportResistanceEngine(options);
    for (const bar of bars) engine.push(zoneBar(bar));
    assert.deepEqual(replayZones(bars, options).frame, engine.frame());
    const found = findZoneStructures(bars, options)[0];
    assert.ok(found?.zoneEvidence);
    assert.deepEqual(found.zoneEvidence, engine.frame().zones.find(zone => zone.id === found.zoneEvidence?.id));
    const drawn = await drawStructure(rows(bars), found);
    assert.equal(drawn.zone.anchors[0].price, found.zoneEvidence.upper);
    assert.equal(drawn.zone.anchors[1].price, found.zoneEvidence.lower);
    assert.equal(shadedStartIndex(bars, found, drawn), found.zoneEvidence.confirmedIndex);
    assert.ok(found.touches[0].i < found.zoneEvidence.confirmedIndex);
    const card = chartCard({ logo: "", symbol: "SYNTHETIC", structure: found, bars, drawn });
    assert.match(card, new RegExp(`data-zone-confirmed-index="${found.zoneEvidence.confirmedIndex}"`));
    assert.match(card, /Band \$/);
    assert.match(altText(found, bars.at(-1)!.day), /One band, not a two-sided range/);
    assert.throws(() => shadedStartIndex(bars, found, { ...drawn, zone: { ...drawn.zone,
      anchors: [{ ...drawn.zone.anchors[0], time: zoneBar(bars[found.touches[0].i]).time }, drawn.zone.anchors[1]] } }), /confirmation-anchor/);
  });
}

test("pending right pivot is not backdated; every prefix is causal", () => {
  const bars = series(floor);
  assert.equal(replayZones(bars.slice(0, 185)).frame.support.length, 0);
  const confirmed = replayZones(bars.slice(0, 186)).frame.support[0];
  assert.equal(confirmed.confirmedIndex, 185);
  const engine = createSupportResistanceEngine();
  for (let index = 0; index < bars.length; index += 1) {
    engine.push(zoneBar(bars[index]));
    if ([184, 185, 251, 300].includes(index)) assert.deepEqual(engine.frame(), replayZones(bars.slice(0, index + 1)).frame);
  }
});

test("buffered break uses a prior-known identity/bounds and retires after one bar", async () => {
  const prices = [...floor, 97];
  const bars = series(prices);
  const broken = findZoneStructures(bars).find(row => row.event === "break");
  assert.ok(broken?.zoneEvidence && broken.priorKnown);
  assert.equal(broken.priorKnown.id, broken.zoneEvidence.id);
  assert.equal(broken.priorKnown.lower, broken.zone!.bottom);
  const drawn = await drawStructure(rows(bars), broken);
  assert.equal(shadedStartIndex(bars, broken, drawn), broken.zoneEvidence.confirmedIndex);
  assert.equal(findZoneStructures(series([...prices, 97])).some(row => row.zoneEvidence?.id === broken.zoneEvidence?.id), false);
});

test("expiry removes a stale zone without inventing an exit or break", async () => {
  const stale = findZoneStructures(series(floor))[0];
  const bars = series([...floor, ...Array.from({ length: 300 }, () => 104)]);
  const frame = replayZones(bars).frame;
  assert.equal(frame.support.some(zone => zone.confirmedIndex === 185), false);
  assert.equal(frame.events.length, 0);
  const drawn = await drawStructure(rows(bars), stale);
  assert.equal(drawn.zone, undefined);
  assert.deepEqual(drawn.diagnostics, []);
});

const scanFixture = () => {
  const bars = rows(series(floor));
  const listing = (symbol: string, rank: number) => ({ listingId: symbol, symbol, rank, usListed: true, kind: "common" });
  return { source: { kind: "synthetic" }, basis: { currency: "USD" }, request: { session: bars.at(-1)!.day },
    calendar: { sessions: bars.map(bar => ({ day: bar.day })) },
    selection: { ranked: [listing("READY", 1), listing("GAP", 2), listing("MISSING", 3), listing("OMIT", 4)] },
    series: [{ listingId: "READY", bars }, { listingId: "GAP", bars: [bars[0], bars.at(-1)!] }, { listingId: "OMIT", bars }] };
};

test("coverage distinguishes omitted, missing and isolated post-gap candles before counting", () => {
  const result = scanStructures(scanFixture(), { mode: "zones", symbols: new Set(["READY", "GAP", "MISSING"]) });
  assert.deepEqual(result.coverage.evaluated.map(row => row.symbol), ["READY"]);
  assert.deepEqual(result.coverage.insufficientHistory.map(row => row.symbol), ["GAP"]);
  assert.equal(result.coverage.insufficientHistory[0].contiguousBars, 1);
  assert.deepEqual(result.coverage.missingCandles.map(row => row.symbol), ["MISSING"]);
  assert.deepEqual(result.coverage.omitted.map(row => row.symbol), ["OMIT"]);
  assert.equal(result.prefixChecked, true);
});

test("canonical sensitivity is preserved and ordering independent of input iteration", () => {
  const fixture = scanFixture();
  const first = scanStructures(fixture, { mode: "zones", options: { rightBars: 6 } });
  const second = scanStructures({ ...fixture, selection: { ranked: [...fixture.selection.ranked].reverse() }, series: [...fixture.series].reverse() }, { mode: "zones", options: { rightBars: 6 } });
  assert.equal(first.options.rightBars, 6);
  assert.deepEqual(first.coverage, second.coverage);
  assert.deepEqual(first.found, second.found);
  assert.throws(() => scanStructures(fixture, { options: { rightBars: 0 } }), /invalid-options/);
});

test("built engine provenance records an artifact hash, never a fictitious published pin", async () => {
  const identity = await engineIdentity();
  assert.match(identity.artifactHash, /^[a-f0-9]{64}$/);
  assert.equal(identity.package, "@invinite-org/chartlang-runtime");
  assert.match(identity.availability, /does not prove publication/);
});

test("CLI refuses paid review without an explicit second permission flag before loading data", () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/structures.mjs", import.meta.url)),
    "--dataset", "unused", "--rights", "unused", "--out", "unused", "--review"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /paid-review-needs-explicit-allow-paid-review/);
  assert.equal(result.stdout, "");
});

test("unsupported listings and zero-range readiness never become evaluated zeros", () => {
  const fixture = scanFixture();
  fixture.selection.ranked[0].kind = "unsupported";
  fixture.series[2].bars = fixture.series[2].bars.map(bar => ({ ...bar, open: 100, high: 100, low: 100, close: 100 }));
  const result = scanStructures(fixture, { mode: "zones" });
  assert.deepEqual(result.coverage.unsupported.map(row => row.symbol), ["READY"]);
  assert.deepEqual(result.coverage.zeroAtr.map(row => row.symbol), ["OMIT"]);
  assert.equal(result.coverage.evaluated.length, 0);
});

test("structure-specific display approval needs every disclosure and no simulation", () => {
  const payload = { source: { kind: "real", provider: "test", dataset: "daily", revision: "1", attribution: "Test feed" },
    datasetId: "snapshot", listing: { id: "XYZ", symbol: "XYZ" }, basis: { policy: "split-only" },
    data: { sessions: [{ day: "2026-12-01" }, { day: "2026-12-11" }] } };
  const use = { audience: "private", channel: "local", territory: "local", purpose: "test", disclosures: ["still", "market-values", "code"] };
  const approval = { schema: 1, go: true, provider: "test", dataset: "daily", revision: "1", datasetId: "snapshot",
    listingId: "XYZ", ticker: "XYZ", from: "2026-12-01", through: "2026-12-11", adjustment: "split-only",
    audience: "private", channel: "local", territory: "local", purpose: "test", attribution: "Test feed",
    basis: "fixture-only", reference: "private standing approval", disclosures: ["still", "market-values", "code"],
    validFrom: "2026-12-01T00:00:00.000Z", validUntil: "2026-12-31T00:00:00.000Z" };
  const options = { confirmed: true, now: Date.parse("2026-12-15T00:00:00.000Z"), approvals: [approval] };
  assert.equal(evaluateScopedDisplayRights(payload, use, options).kind, "licensed-scope");
  assert.equal(JSON.stringify(evaluateScopedDisplayRights(payload, use, options)).includes(approval.reference), false);
  for (const drift of [{ disclosures: ["still"] }, { ticker: "OTHER" }, { validUntil: "2026-12-02T00:00:00.000Z" }, { adjustment: "raw" }]) {
    assert.throws(() => evaluateScopedDisplayRights(payload, use, { ...options, approvals: [{ ...approval, ...drift }] }), /scope-not-approved/);
  }
  assert.throws(() => evaluateScopedDisplayRights(payload, use, { ...options, confirmed: false }), /confirmation-required/);
});

