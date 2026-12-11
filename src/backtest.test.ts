import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateBacktest } from "../scripts/backtest-case.mjs";
import { fixtureSnapshot } from "../scripts/daily-input.mjs";
import { digest } from "../scripts/local-records.mjs";
import { backtestWindow, bracketTrigger, simulateBacktest, storedBacktestOptions } from "./backtest.ts";
import { FIXTURE_DAY } from "./scanner-fixture.ts";
import { resolveConfig, type Direction } from "./signal-catalog.ts";
import type { ScreenStep } from "./signal-evaluation.ts";

const seed = fixtureSnapshot();
const d = FIXTURE_DAY, h = "2026-04-24";
const sessions = seed.calendar.sessions;
const clean = fixtureSnapshot(h).series[0].bars;
const cfg = (dir: Direction) => resolveConfig(`channel-20-${dir}`, true);
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
function scenario(dir: Direction, hits: Record<string, Direction>, prices: Record<string, readonly [number, number]>, horizon?: string) {
  const bars = clean.map(bar => {
    const pair = prices[bar.day];
    if (!pair || bar.state !== "final") return bar;
    const [open, close] = pair;
    return { ...bar, open, close, high: Math.max(open, close), low: Math.min(open, close) };
  });
  const steps: ScreenStep[] = bars.map(({ day }) => {
    const direction = hits[day];
    const event = { id: day, day, direction, hit: direction === dir };
    return { day, eligibility: "eligible", events: direction ? [event, event] as never[] : [] };
  });
  return { config: cfg(dir), sessions, bars, steps, d, h: horizon };
}

test("dated RSI study keeps its own full D-only evaluation window, separate from frozen cases", () => {
  const extended = Array.from({ length: 1_355 }, (_, i) => {
    const day = new Date(Date.UTC(2021, 0, i + 1)).toISOString().slice(0, 10);
    return { day, openAt: `${day}T14:30:00Z`, closeAt: `${day}T21:00:00Z` };
  });
  const config = resolveConfig("rsi-14-sma-14-up");
  const cutoff = extended[1354].day;
  const studyStart = extended[100].day;
  const bars = extended.map(({ day, closeAt }) => ({ day, open: 100, high: 100, low: 100, close: 100, volume: 1000, state: "final" as const, availableAt: closeAt, revision: "test" }));
  const steps = bars.slice(100).map(({ day }) => ({ day, eligibility: "eligible" as const, events: [] }));
  const input = { config, sessions: extended, bars, steps, d: cutoff };
  const study = simulateBacktest({ ...input, studyStart });
  assert.equal(study.baseline.status, "complete");
  assert.equal(study.baseline.start, studyStart);
  assert.equal(study.baseline.rows.length, 1255);
  assert.equal(study.model.evaluationSessions, 1255);
  assert.equal(simulateBacktest(input).baseline.rows.length, 252);
  assert.throws(() => storedBacktestOptions(study.model), /invalid-backtest-model/);
  assert.throws(() => simulateBacktest({ ...input, studyStart: extended[99].day }), /backtest-insufficient-history/);
  assert.throws(() => simulateBacktest({ ...input, studyStart, h: cutoff }), /unsupported-backtest-study/);
});

test("long: next scheduled open, friction, opposite base exit, realized ledger and benchmark", () => {
  const { baseline: b } = simulateBacktest(scenario("up", { "2026-04-16": "up", "2026-04-17": "down" },
    { "2026-04-17": [110, 108], "2026-04-20": [115, 116] }));
  assert.equal(b.rows.length, 252);
  assert.equal(b.startEquity, 10_000);
  assert.equal(b.orders.length, 2);
  const [entry, exit] = b.orders;
  assert.ok(entry.status === "filled" && exit.status === "filled");
  const qty = 90, buy = 110 * 1.0005, sell = 115 * .9995;
  assert.equal(entry.fill.day, "2026-04-17");
  assert.equal(exit.fill.day, "2026-04-20");
  assert.equal(entry.fill.quantity, qty);
  near(entry.fill.price, buy);
  near(exit.fill.price, sell);
  near(entry.fill.fee, qty * buy * .0005);
  near(exit.fill.fee, qty * sell * .0005);
  const profit = qty * (sell - buy) - qty * (buy + sell) * .0005;
  near(b.rows.at(-1)!.realized, profit);
  near(b.endEquity, 10_000 + profit);
  near(b.return!, profit / 10_000);
  near(b.maxDrawdown, qty * (buy * 1.0005 - 108) / 10_000);
  near(b.benchmarkReturn!, 103 / 99 - 1);
  assert.equal(b.closedTrades, 1);
  assert.equal(b.events.length, 2);
});

test("short: restricted proceeds, adverse fills, actual/365 weekend borrow, and no intraday borrow", () => {
  const { baseline: b } = simulateBacktest(scenario("down", { "2026-04-16": "down", "2026-04-17": "up" },
    { "2026-04-17": [100, 98], "2026-04-20": [94, 95] }));
  const qty = 100, sell = 100 * .9995, buy = 94 * 1.0005, charge = qty * 98 * .03 * 3 / 365;
  const friday = b.rows.find(r => r.day === "2026-04-17")!;
  assert.equal(friday.borrow, 0);
  near(friday.restricted, qty * sell);
  near(friday.equity, 10_000 - qty * sell * .0005 + qty * (sell - 98));
  near(b.rows.at(-1)!.borrow, charge);
  const profit = qty * (sell - buy) - qty * (sell + buy) * .0005 - charge;
  near(b.endEquity, 10_000 + profit);
  near(b.return!, profit / 10_000);
  near(b.maxDrawdown, 0);
  assert.equal(b.closedTrades, 1);
});

test("an immediately missing execution day drops the intent; no later fill or shortened start", () => {
  const input = scenario("up", { "2026-04-16": "up" }, {});
  input.bars = input.bars.filter(row => row.day !== "2026-04-17");
  const b = simulateBacktest(input).baseline;
  assert.deepEqual(b.incomplete, { day: "2026-04-17", reason: "missing-execution-bar" });
  assert.equal(b.orders[0].status, "dropped");
  assert.equal(b.rows.at(-1)?.day, "2026-04-16");
  assert.equal(b.benchmarkReturn, null);
  assert.throws(() => simulateBacktest({ ...input, sessions: sessions.slice(-252) }), /backtest-insufficient-history/);
});

test("warm-up starts flat, no zero-share trades, and the tenth held close only queues an exit", () => {
  const { baseline, warmup } = backtestWindow(cfg("up"), sessions, d);
  const ignored = simulateBacktest(scenario("up", { [warmup.at(-1)!.day]: "up" }, {})).baseline;
  assert.equal(ignored.rows[0].day, baseline[0].day);
  assert.deepEqual(ignored.orders, []);
  const tooDear = simulateBacktest(scenario("up", { "2026-04-21": "up" }, { [d]: [20_000, 20_001] })).baseline;
  assert.deepEqual(tooDear.orders.map(o => o.status), ["dropped"]);
  const start = baseline.at(-11)!.day;
  const timed = simulateBacktest(scenario("up", { [start]: "up" }, {})).baseline;
  assert.equal(timed.position?.held, 10);
  assert.equal(timed.pending?.reason, "time-limit");
  assert.equal(timed.pending?.day, d);
  assert.equal(timed.closedTrades, 0);
  assert.equal(timed.orders.at(-1)?.status, "pending");
});

test("D cutoff marks positions and remains unchanged by explicit forward evaluation", async () => {
  const end = scenario("up", { [d]: "up" }, {});
  const current = simulateBacktest(end);
  const forward = simulateBacktest(scenario("up", { [d]: "up" }, { "2026-04-23": [108, 106], [h]: [115, 110] }, h));
  assert.deepEqual(current.baseline, forward.baseline);
  assert.equal(current.baseline.pending?.day, d);
  assert.equal(current.baseline.position, null);
  assert.equal(forward.forward?.orders[0].status, "filled");
  assert.equal(forward.forward?.position?.entryDay, "2026-04-23");
  const config = resolveConfig("channel-20-up");
  const exact = await evaluateBacktest({ config, datasetId: digest(seed), listingId: seed.series[0].listingId, sessions,
    bars: seed.series[0].bars, d });
  assert.equal(exact.baseline.endEquity, 10_000);
  assert.equal(exact.baseline.orders.length, 1);
  assert.equal(exact.baseline.orders[0].status, "pending");
  assert.deepEqual(exact.baseline.events.filter(e => e.hit).map(e => e.day), [d]);
});


test("gap brackets resolve ambiguous bars conservatively and honor gap opens", () => {
  const long = { stop: 95, target: 105 }, short = { stop: 105, target: 95 };
  const both = { open: 100, low: 93, high: 107 };
  assert.deepEqual(bracketTrigger("long", long, both, true), { reason: "stop-loss", price: 95, atOpen: false });
  assert.deepEqual(bracketTrigger("short", short, both, true), { reason: "stop-loss", price: 105, atOpen: false });
  assert.deepEqual(bracketTrigger("short", short, { open: 110, low: 91, high: 113 }, false), { reason: "stop-loss", price: 110, atOpen: true });
  assert.deepEqual(bracketTrigger("short", short, { open: 92, low: 91, high: 110 }, false), { reason: "take-profit", price: 95, atOpen: true });
  assert.equal(bracketTrigger("long", long, { open: 100, low: 96, high: 104 }, false), null);
});

test("gap comparison binds ATR at signal close, preserves a pending D and keeps v1 available", () => {
  const signalDay = "2026-04-16", entryDay = "2026-04-17";
  const fixture = scenario("down", { [signalDay]: "down", [d]: "down" }, {});
  assert.throws(() => simulateBacktest({ ...fixture, exitPolicy: "atr-1r" }), /unsupported-backtest-exit-policy/);
  const input = { ...fixture, config: resolveConfig("gap-down"), bars: fixture.bars.map(bar => {
    if (bar.state !== "final" || bar.day < "2026-03-26" || bar.day > entryDay) return bar;
    return { ...bar, open: 100, high: bar.day === entryDay ? 101 : 105, low: bar.day === entryDay ? 93 : 95, close: 100 };
  }) };
  const one = simulateBacktest({ ...input, exitPolicy: "atr-1r" });
  const two = simulateBacktest({ ...input, exitPolicy: "atr-2r" });
  const legacy = simulateBacktest(input);
  assert.equal(one.model.version, 2);
  assert.equal(legacy.model.version, 1);
  const a = one.baseline.rows.find(r => r.day === entryDay)?.position;
  const b = two.baseline.rows.find(r => r.day === entryDay)?.position;
  assert.ok(a?.bracket && b?.bracket);
  near(a.bracket.stop - a.entryPrice, 10);
  near(a.entryPrice - a.bracket.target, 10);
  near(b.entryPrice - b.bracket.target, 20);
  assert.equal(one.baseline.orders[0].reason, "signal");
  const lastOnly = simulateBacktest({ ...input, steps: input.steps.filter(step => step.day !== signalDay).concat({ day: signalDay, eligibility: "eligible", events: [] }), exitPolicy: "atr-1r" });
  assert.equal(lastOnly.baseline.pending?.day, d);
  assert.equal(lastOnly.baseline.orders.at(-1)?.status, "pending");
  assert.equal(lastOnly.baseline.endEquity, 10_000);
});


test("gap entry uses only the next raw open and the signal candle’s inclusive range", () => {
  const signalDay = "2026-04-16", entryDay = "2026-04-17";
  for (const direction of ["up", "down"] as const) {
    for (const open of [94.99, 95, 105, 105.01]) {
      const fixture = scenario(direction, { [signalDay]: direction }, {});
      const bars = fixture.bars.map(bar => {
        if (bar.state !== "final") return bar;
        if (bar.day === signalDay) return { ...bar, open: 100, close: 100, low: 95, high: 105 };
        // Both extremes are outside the signal range. They are unknown when the entry decision is made.
        if (bar.day === entryDay) return { ...bar, open, close: 110, low: 90, high: 111 };
        return bar;
      });
      const model = simulateBacktest({ ...fixture, bars, config: resolveConfig(`gap-${direction}`), gapEntry: "inside-signal-range" });
      const entry = model.baseline.orders.find(order => order.action === "entry");
      assert.equal(model.model.version, 3);
      if (open >= 95 && open <= 105) {
        assert.equal(entry?.status, "filled");
        if (entry?.status === "filled") assert.equal(entry.fill.day, entryDay);
      } else {
        assert.equal(entry?.status, "dropped");
        if (entry?.status === "dropped") assert.deepEqual(entry.entryCheck, { day: entryDay, open, low: 95, high: 105 });
        assert.equal(model.baseline.closedTrades, 0);
      }
    }
  }
});


test("gap fade reverses positions, not signal eligibility or entry checks", () => {
  const signalDay = "2026-04-16", entryDay = "2026-04-17";
  for (const direction of ["up", "down"] as const) {
    const fixture = scenario(direction, { [signalDay]: direction }, {});
    const config = resolveConfig(`gap-${direction}`);
    const opposite = simulateBacktest({ ...fixture, config, gapEntry: "inside-signal-range", gapTrade: "fade" });
    const continuation = simulateBacktest({ ...fixture, config, gapEntry: "inside-signal-range" });
    assert.equal(opposite.model.version, 4);
    assert.deepEqual(opposite.baseline.events, continuation.baseline.events);
    const fade = opposite.baseline.rows.find(r => r.day === entryDay)?.position;
    const follow = continuation.baseline.rows.find(r => r.day === entryDay)?.position;
    assert.equal(fade?.side, direction === "down" ? "long" : "short");
    assert.equal(follow?.side, direction === "down" ? "short" : "long");
    assert.notEqual(fade?.entryPrice, follow?.entryPrice);
    assert.throws(() => simulateBacktest({ ...fixture, config, gapTrade: "fade" }), /unsupported-gap-trade-policy/);
  }
});
