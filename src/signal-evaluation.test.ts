import assert from "node:assert/strict";
import { test } from "node:test";
import { compileScreens, loopbackHost } from "../scripts/screen-host.mjs";
import { fixtureSnapshot } from "../scripts/daily-input.mjs";
import { CATALOG, checkedConfig, resolveConfig } from "./signal-catalog.ts";
import { isFinal, makeScreenContext, normalizeScreenStep, runScreen, screenBundle, screenClose, screenHistory, screenRow, screenScanRows, screenWarmupRows, verifyScreenArtifact, type ScreenRow } from "./signal-evaluation.ts";

const compiled = compileScreens();
function row(price: number, i: number, extra: Partial<ScreenRow> = {}): ScreenRow {
  const day = new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10);
  return { day, closeAt: `${day}T21:00:00Z`, state: "final", availableAt: `${day}T21:30:00Z`, revision: "v1",
    open: price, high: price, low: price, close: price, volume: 100, ...extra };
}
const rowsOf = (amount: number, price = 100) => Array.from({ length: amount }, (_, i) => row(price, i));
async function evalRows(id: string, rows: ScreenRow[], rvol = false, evaluateFrom = rows.length - 1) {
  const config = resolveConfig(id, rvol);
  const context = await makeScreenContext(config, "dataset-v1", "listing-A");
  return runScreen({ context, compiled: await compiled, rows, evaluateFrom, host: loopbackHost(() => config.inputs) });
}

test("real Chartlang compiler/host emits typed confirmed edges for ten variants", async () => {
  for (const t of CATALOG.filter(template => template.family <= 3)) {
    const up = t.direction === "up";
    const rows = rowsOf(t.coverage - 1);
    rows.push(t.family === 3 ? row(up ? 104 : 96, rows.length, { open: up ? 102 : 98, low: up ? 102 : 96, high: up ? 104 : 98 })
      : row(up ? 104 : 96, rows.length));
    const [step] = await evalRows(t.id, rows);
    assert.equal(step.eligibility, "eligible", t.id);
    assert.equal(step.events.length, 1, t.id);
    const [event] = step.events;
    assert.equal(event.direction, t.direction, t.id);
    assert.ok(event.hit, t.id);
    assert.equal(event.evidence.level === 100, t.family !== 2, t.id);
    assert.equal(event.evidence.previousLevel, 100, t.id);
  }
});

test("RSI exits are single confirmed edges with bounded scan/replay parity", async () => {
  for (const [direction, sign, threshold, extreme] of [["up", -1, 30, 0], ["down", 1, 70, 100]] as const) {
    const id = `rsi-14-${direction}`;
    const zone = Array.from({ length: 15 }, (_, i) => row(100 + sign * i, i + 25));
    const last = zone.at(-1)!.close;
    const exit = row(last - sign * 7, 40);
    const next = row(exit.close, 41);
    assert.deepEqual((await evalRows(id, zone)).at(-1)?.events, []);
    const scanRows = [...rowsOf(25, 50), ...zone, exit].slice(-21);
    const [scan] = await evalRows(id, scanRows);
    const [minimumWindow] = await evalRows(id, [...zone, exit]);
    assert.equal(minimumWindow.events[0].evidence.value, scan.events[0].evidence.value);
    const [replay, repeat] = await evalRows(id, [...rowsOf(25, 50), ...zone, exit, next], false, 40);
    assert.deepEqual(replay, scan);
    assert.equal(scan.events.length, 1);
    assert.equal(scan.events[0].hit, true);
    assert.equal(scan.events[0].evidence.level, threshold);
    assert.equal(scan.events[0].evidence.previous, extreme);
    assert.deepEqual(repeat.events, []);
  }
});

test("Wilder RSI SMA crosses at the confirmed close and matches the 252-session replay seed", async () => {
  for (const [direction, sign, threshold] of [["up", -1, 30], ["down", 1, 70]] as const) {
    const id = `rsi-14-sma-14-${direction}`;
    const config = resolveConfig(id);
    assert.equal(screenScanRows(config), 352);
    assert.equal(screenWarmupRows(config), 100);
    // 344 bars in the zone followed by eight reversal days. Wilder RSI itself
    // leaves the zone on day two; averaging it delays the signal until day eight.
    const rows = Array.from({ length: 353 }, (_, i) => row(1000 + sign * (i < 344 ? i : 343 - (i - 343) * 4), i));
    const [scan] = await evalRows(id, rows.slice(0, 352));
    const replay = await evalRows(id, rows, false, 100);
    assert.deepEqual(replay[251], scan);
    assert.deepEqual(replay.flatMap(step => step.events.map(event => event.day)), [rows[351].day]);
    const [event] = scan.events;
    assert.equal(event.hit, true);
    assert.equal(event.evidence.level, threshold);
    const orient = (value: number) => direction === "up" ? value : 100 - value;
    assert.ok(Math.abs(orient(event.evidence.previous) - 26.918756) < 1e-6);
    assert.ok(Math.abs(orient(event.evidence.value) - 32.375645) < 1e-6);
    const host = loopbackHost(() => config.inputs);
    try {
      await host.load(screenBundle(config, await compiled));
      await host.push(screenHistory(rows.slice(0, 351)));
      assert.deepEqual((await host.drain()).alerts, []);
      await host.push({ ...screenClose(rows[351]), kind: "tick" });
      assert.deepEqual((await host.drain()).alerts, []);
    } finally { host.dispose(); }
  }
});

test("strict price edges, exact decimal gap thresholds, and filled gaps", async () => {
  assert.deepEqual((await evalRows("channel-20-up", rowsOf(23))).at(-1)?.events, []);
  assert.equal((await evalRows("channel-20-up", rowsOf(21))).at(-1)?.eligibility, "lookback");
  const continuing = [...rowsOf(21), row(103, 21), row(104, 22)];
  assert.deepEqual((await evalRows("channel-20-up", continuing, false, 21)).map(s => s.events.length), [1, 0]);
  for (const [id, open, close] of [["gap-up", 0.102, 0.104], ["gap-down", 0.098, 0.096]] as const) {
    const up = id === "gap-up";
    const base = row(0.1, 0);
    const bar = row(close, 1, { open, high: up ? close : open, low: up ? open : close });
    assert.equal((await evalRows(id, [base, bar]))[0].events[0].hit, true);
    assert.deepEqual((await evalRows(id, [base, { ...bar, open: open + (up ? -1 : 1) * 1e-16 }]))[0].events, []);
    assert.deepEqual((await evalRows(id, [base, { ...bar, ...(up ? { low: .1 } : { high: .1 }) }]))[0].events, []);
  }
});

test("RVOL gates only base hits; unavailable and numeric zero differ; exits remain base events", async () => {
  const prefix = rowsOf(21);
  const full = [...prefix, row(103, 21, { volume: 150 }), row(104, 22, { volume: 500 })];
  const [hit, later] = await evalRows("channel-20-up", full, true, 21);
  assert.equal(hit.events[0].evidence.rvol, 1.5);
  assert.equal(hit.events[0].hit, true);
  assert.deepEqual(later.events, []);
  const gated = await evalRows("channel-20-up", [...prefix, { ...full[21], volume: 0 }, full[22]], true, 21);
  assert.equal(gated[0].eligibility, "eligible");
  assert.equal(gated[0].events[0].hit, false);
  assert.equal(gated[0].events[0].evidence.rvol, 0);
  assert.deepEqual(gated[1].events, []);
  const missing = await evalRows("channel-20-up", [...prefix.slice(0, -1), { ...prefix[20], volume: null }, full[21]], true);
  assert.equal(missing[0].eligibility, "volume-unavailable");
  assert.equal(missing[0].events[0].evidence.rvol, null);
  const exit = await evalRows("channel-20-up", [...prefix, row(95, 21, { volume: null })], true);
  assert.equal(exit[0].events[0].direction, "down");
  assert.equal(exit[0].events[0].hit, false);
  const zeroMean = await evalRows("channel-20-up", [...prefix.map(x => ({ ...x, volume: 0 })), full[21]], true);
  assert.equal(zeroMean[0].eligibility, "volume-unavailable");
});

test("fixture batch matches fresh warm-up plus D; preview and history cannot emit", async () => {
  const fixture = fixtureSnapshot();
  const bars = fixture.series[0].bars.filter(isFinal);
  const rows = bars.map((bar, i) => screenRow(bar, fixture.calendar.sessions[i]));
  const config = resolveConfig("channel-20-up");
  const batch = await evalRows(config.template.id, rows, false, rows.length - 252);
  const [d] = await evalRows(config.template.id, rows);
  assert.deepEqual(batch.at(-1), d);
  assert.equal(batch.flatMap(s => s.events.filter(e => e.hit)).length, 1);
  assert.deepEqual(d.events[0].evidence, { value: 103, level: 100, previous: 99, previousLevel: 100, gap: null, rvol: 1.8 });
  const host = loopbackHost(() => config.inputs);
  try {
    await host.load(await compiled);
    await host.push(screenHistory(rows.slice(0, -1)));
    assert.deepEqual((await host.drain()).alerts, []);
    const close = screenClose(rows.at(-1)!);
    // The pinned runtime rewrites its head for ticks. Scanner runs never feed
    // previews into the confirmed-close worker; test suppression in isolation.
    await host.push({ ...close, kind: "tick" });
    assert.deepEqual((await host.drain()).alerts, []);
    await host.load(await compiled);
    await host.push(screenHistory(rows));
    assert.deepEqual((await host.drain()).alerts, []);
  } finally { host.dispose(); }
  const future = row(200, 0, { day: "2026-04-23", closeAt: "2026-04-23T20:00:00Z" });
  assert.deepEqual((await evalRows(config.template.id, [...rows, future], false, rows.length - 1))[0], d);
});

test("config drift, wrong bundle, malformed/duplicate/timestamp-mismatched emission and diagnostics refuse", async () => {
  const config = resolveConfig("channel-20-up");
  const context = await makeScreenContext(config, "input-v1", "listing-A");
  assert.throws(() => checkedConfig({ ...config, inputs: { ...config.inputs, length: 10 } }), /screen-config-drift/);
  await assert.rejects(verifyScreenArtifact(config, { ...await compiled, moduleSource: "wrong" }), /screen-artifact-drift/);
  const rows = rowsOf(22);
  const empty = { diagnostics: [], alerts: [], plots: [], drawings: [] };
  assert.throws(() => normalizeScreenStep(context, rows, 21, { ...empty, diagnostics: [{}] } as never), /screen-engine-diagnostic/);
  const bad = { time: Date.parse(rows[21].day), meta: { direction: "up" } };
  assert.throws(() => normalizeScreenStep(context, rows, 21, { ...empty, alerts: [bad] } as never), /invalid-screen-emission/);
  assert.throws(() => normalizeScreenStep(context, rows, 21, { ...empty, alerts: [bad, bad] } as never), /duplicate-screen-emission/);
  assert.throws(() => normalizeScreenStep(context, rows, 21, { ...empty, alerts: [{ ...bad, time: 0 }] } as never), /invalid-screen-emission/);
});
