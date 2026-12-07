import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { MessageChannel } from "node:worker_threads";
import { compile } from "@invinite-org/chartlang-compiler";
import { createWorkerBoot, createWorkerHost } from "@invinite-org/chartlang-host-worker";
import { normalizeDailyCandles, SYNTHETIC_DAILY_CANDLES } from "./daily-ohlc.ts";
import type { CandleEvent } from "@invinite-org/chartlang-adapter-kit";
import { createReplay, replayTimeWindow, type ReplaySnapshot } from "./replay.ts";
import { historyFrom, readStudy, STUDY_TITLES, type FastLength } from "./study.ts";
import { WEBGL_CAPABILITIES } from "./vendor/webgl/capabilities.ts";

async function compileStudy() {
  const sourcePath = "examples/trend-and-momentum.chart.ts";
  return compile(await readFile(new URL(`../${sourcePath}`, import.meta.url), "utf8"), {
    apiVersion: 1, sourcePath,
  });
}

// Real host and worker protocol, over a loopback message port rather than a GPU/browser.
function loopbackHost(resolveInputs: () => { fastLength: FastLength; replayLevel?: number; showReplayLevel?: boolean }) {
  const { port1, port2 } = new MessageChannel();
  createWorkerBoot({
    addEventListener: (_, listener) => port2.addEventListener("message", listener),
    postMessage: (frame) => port2.postMessage(frame),
  });
  port1.start();
  port2.start();
  return createWorkerHost({
    workerLike: {
      addEventListener: (type, listener) => { if (type === "message") port1.addEventListener(type, listener); },
      postMessage: (frame) => port1.postMessage(frame),
      terminate: () => { port1.close(); port2.close(); },
    },
    capabilities: WEBGL_CAPABILITIES,
    resolveInputs,
  });
}

test("one compiled study reloads only the fast EMA values on a real Chartlang host", async () => {
  const compiled = await compileStudy();
  let length: FastLength = 20;
  const host = loopbackHost(() => ({ fastLength: length }));
  try {
    const rows = normalizeDailyCandles(SYNTHETIC_DAILY_CANDLES);
    async function run(nextLength: FastLength) {
      length = nextLength;
      await host.load(compiled);
      await host.push(historyFrom(rows));
      const emissions = await host.drain();
      assert.deepEqual(emissions.diagnostics, []);
      return { emissions, readings: readStudy(emissions, rows) };
    }
    const { emissions, readings } = await run(20);
    assert.deepEqual(readings.Close, rows.map(({ close }) => close));
    assert.deepEqual([...new Set(emissions.plots.map(({ title, pane }) => `${title}:${pane}`))].sort(),
      ["30:rsi", "70:rsi", "EMA 50:overlay", "Fast EMA:overlay", "RSI 14:rsi"]);
    assert.deepEqual([...new Set(emissions.plots.filter(({ style }) => style.kind === "horizontal-line").map(({ value }) => value))].sort(), [30, 70]);
    assert.equal(readings["RSI 14"][0], null);
    assert.ok(readings["RSI 14"].every((value) => value === null || (value >= 0 && value <= 100)));
    assert.ok(readings["RSI 14"][116] < 50);
    assert.ok(readings["Fast EMA"][116] > readings["EMA 50"][116]);
    for (const otherLength of [10, 30, 20] as const) {
      const next = (await run(otherLength)).readings;
      assert.deepEqual(next.Close, readings.Close);
      assert.deepEqual(next["EMA 50"], readings["EMA 50"]);
      assert.deepEqual(next["RSI 14"], readings["RSI 14"]);
      if (otherLength === 20) assert.deepEqual(next["Fast EMA"], readings["Fast EMA"]);
      else assert.notEqual(next["Fast EMA"][116], readings["Fast EMA"][116]);
    }
  } finally { host.dispose(); }
});

const demo = normalizeDailyCandles(SYNTHETIC_DAILY_CANDLES);
const sequence = ["2025-04-20", "2025-04-21", "2025-04-22", "2025-04-23"];
const seed = demo.findIndex(({ day }) => day === sequence[0]);

test("real replay worker processes only the committed prefix and alerts on the confirmed crossing", async () => {
  const compiled = await compileStudy();
  const host = loopbackHost(() => ({ fastLength: 20 }));
  const rows = demo.slice(0, seed + sequence.length);
  async function run(source: typeof rows) {
    await host.load(compiled);
    const events: CandleEvent[] = [];
    const replay = createReplay(source, new AbortController().signal, async (event, validate) => {
      events.push(event);
      await host.push(event);
      const emissions = await host.drain();
      const day = sequence[events.length - 1];
      const time = Date.parse(day);
      assert.deepEqual(emissions.alerts.map((alert) => alert.time), day === sequence[2] ? [time] : []);
      assert.equal(Math.max(...emissions.plots.map((plot) => plot.time)), time);
      // Deliberately replay an emission at the consumer boundary, not in the worker.
      validate({ ...emissions, alerts: [...emissions.alerts, ...emissions.alerts] });
    });
    const snapshots: ReplaySnapshot[] = [];
    for (const [i, day] of sequence.entries()) {
      const pending = i === 0 ? replay.start() : replay.step();
      assert.equal(await (i === 0 ? replay.start() : replay.step()), undefined);
      const snapshot = await pending;
      assert.ok(snapshot);
      snapshots.push(snapshot);
      assert.equal(snapshot.rows.at(-1)?.day, day);
      assert.deepEqual(snapshot.rows, source.slice(0, seed + i + 1));
      assert.equal(snapshot.readings.Close.at(-1), [128.8, 128.4, 127.2, source.at(-1)?.close][i]);
      assert.deepEqual(snapshot.alerts.map((alert) => alert.day), i < 2 ? [] : [sequence[2]]);
      for (const title of STUDY_TITLES) {
        assert.equal(snapshot.readings[title].length, seed + i + 1);
        if (i) assert.deepEqual(snapshot.readings[title].slice(0, -1), snapshots[i - 1].readings[title]);
      }
    }
    assert.equal(snapshots.at(-1)?.ended, true);
    assert.equal(await replay.step(), undefined);
    assert.deepEqual(events.map((event) => event.kind), ["history", "close", "close", "close"]);
    return snapshots;
  }
  try {
    assert.equal(rows.at(-1)?.close, 126.5);
    const original = await run(rows);
    const altered = await run(rows.with(-1, { ...rows[rows.length - 1], low: 0.9, close: 1 }));
    assert.deepEqual(original.slice(0, -1), altered.slice(0, -1));
  } finally { host.dispose(); }
});

test("reset replaces the run even if a validated step settles late; failures stop until reset", async () => {
  const compiled = await compileStudy();
  const old = loopbackHost(() => ({ fastLength: 20 }));
  const fresh = loopbackHost(() => ({ fastLength: 20 }));
  const signal = new AbortController();
  const validated = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  try {
    await old.load(compiled);
    await fresh.load(compiled);
    const replay = createReplay(demo, signal.signal, async (event, validate) => {
      await old.push(event);
      validate(await old.drain());
      if (event.kind === "close" && event.bar.time === Date.parse(sequence[2])) {
        validated.resolve();
        await release.promise;
      }
    });
    const initial = await replay.start();
    await replay.step();
    const stale = replay.step();
    await validated.promise;
    signal.abort();
    const reset = createReplay(demo, new AbortController().signal, async (event, validate) => {
      await fresh.push(event);
      validate(await fresh.drain());
      if (event.kind === "close") throw new Error("render failed");
    });
    assert.deepEqual(await reset.start(), initial);
    release.resolve();
    assert.equal(await stale, undefined);
    await assert.rejects(reset.step(), /render failed/);
    assert.equal(await reset.step(), undefined);
  } finally {
    release.resolve();
    old.dispose();
    fresh.dispose();
  }
});

test("imported replay uses the configured close level and skips absent sessions", async () => {
  const compiled = await compileStudy();
  const rows = demo.slice(0, seed + 5).filter(({ day }) => day !== "2025-04-23").map(({ day, open, high, low, close, volume }) => ({
    day, open: open + 82, high: high + 82, low: low + 82, close: close + 82, volume,
  }));
  const level = 210.25;
  const host = loopbackHost(() => ({ fastLength: 20, replayLevel: level, showReplayLevel: true }));
  try {
    await host.load(compiled);
    const replay = createReplay(rows, new AbortController().signal, async (event, validate) => {
      await host.push(event);
      const emissions = await host.drain();
      if (event.kind === "history") {
        assert.ok(emissions.plots.some((p) => p.title === "Replay price level" && p.value === level && p.pane === "overlay"));
      }
      validate(emissions);
    }, { startDay: "2025-04-21", level, source: "import" });
    const warm = await replay.start();
    assert.equal(warm?.rows.at(-1)?.day, "2025-04-21");
    assert.deepEqual(warm?.alerts, []);
    const crossed = await replay.step();
    assert.equal(crossed?.rows.at(-1)?.day, "2025-04-22");
    assert.deepEqual(crossed?.alerts.map(({ day, bar, message }) => [day, bar, message]),
      [["2025-04-22", seed + 2, "Daily close crossed below 210.25"]]);
    const next = await replay.step();
    assert.equal(next?.rows.at(-1)?.day, "2025-04-24");
    assert.deepEqual(next?.alerts, crossed?.alerts);
  } finally { host.dispose(); }
});

test("replay fills and then scrolls a fixed-width window without stretching the first bar", () => {
  for (const count of [1, 2, 31, 32]) assert.deepEqual(replayTimeWindow(count, 32), { xMin: -0.5, xMax: 31.5 });
  for (const count of [33, 64, 122]) {
    const { xMin, xMax } = replayTimeWindow(count, 32);
    assert.equal(xMax - xMin, 32);
    assert.equal(xMax, count - 0.5);
  }
});

test("replay refuses missing seed, missing sequence days or insufficient warm-up before consuming any event", async () => {
  for (const rows of [[], demo.slice(0, seed), demo.filter(({ day }) => day !== sequence[2]), demo.slice(seed)]) {
    const replay = createReplay(rows, new AbortController().signal, async () => assert.fail("unexpected event"));
    await assert.rejects(replay.start(), /requires (the demo sequence|50 warm-up bars)/);
  }
});
