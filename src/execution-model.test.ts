import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareExecutionModels,
  createEmaCrossEvaluator,
  EXECUTION_MODEL_LIMITS,
  EXECUTION_REALITY_SCHEMA,
  exportComparisonJson,
  runExecutionModel,
  type CausalSignalEvaluator,
  type ExecutionBar,
  type FixtureMetadata,
} from "./replay/execution-model.ts";
import {
  REALITY_CHECK_STRATEGY,
  SYNTHETIC_REALITY_CHECK_BARS,
  SYNTHETIC_REALITY_CHECK_FIXTURE,
} from "../examples/execution-reality-check/fixture.ts";

const near = (actual: number, expected: number, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} ≈ ${expected} (diff ${Math.abs(actual - expected)})`);

function bar(day: string, open: number, close: number, high = Math.max(open, close), low = Math.min(open, close)): ExecutionBar {
  return { day, open, high, low, close, volume: 100_000 };
}

const TEST_FIXTURE: FixtureMetadata = {
  id: "synthetic-unit-test",
  name: "Synthetic Unit Test Series",
  synthetic: true,
  note: "SYNTHETIC FIXTURE for deterministic unit testing only.",
};

test("causal isolation: evaluator only sees bars[0..i] and future mutations never alter earlier signals or fills", () => {
  const baseBars: ExecutionBar[] = [
    bar("2026-01-05", 100, 100),
    bar("2026-01-06", 100, 102),
    bar("2026-01-07", 103, 105),
    bar("2026-01-08", 105, 104),
    bar("2026-01-09", 104, 101),
    bar("2026-01-12", 100, 99),
  ];

  // Mutate bars after index 3 drastically (e.g., 10x price jump) to prove no lookahead leakage.
  const mutatedFutureBars: ExecutionBar[] = [
    ...baseBars.slice(0, 4),
    bar("2026-01-09", 500, 520),
    bar("2026-01-12", 520, 540),
  ];

  const observedLengths: number[] = [];
  const evaluator: CausalSignalEvaluator = ({ barIndex, bar: current, history, position }) => {
    observedLengths.push(history.length);
    // Structurally verify only committed prefix bars[0..barIndex] is exposed.
    assert.equal(history.length, barIndex + 1);
    assert.equal(history[barIndex], current);
    assert.equal((history as unknown as ExecutionBar[])[barIndex + 1], undefined);
    assert.ok(Object.isFrozen(history));
    assert.ok(Object.isFrozen(current));

    if (position === "flat" && current.close >= 102) return { action: "buy", label: "Breakout" };
    if (position === "long" && current.close <= 104) return { action: "exit", label: "Pullback" };
    return null;
  };

  const baseRun = runExecutionModel(baseBars, evaluator, {
    mode: "realistic",
    config: { initialCapital: 10_000, feeBps: 5, slippageBps: 5 },
  });
  assert.deepEqual(observedLengths, [1, 2, 3, 4, 5, 6]);

  const mutatedRun = runExecutionModel(mutatedFutureBars, evaluator, {
    mode: "realistic",
    config: { initialCapital: 10_000, feeBps: 5, slippageBps: 5 },
  });

  // Prefix equity curve and the entry fill (signal on index 1, fill on index 2) must be identical.
  assert.deepEqual(baseRun.equityCurve.slice(0, 4), mutatedRun.equityCurve.slice(0, 4));
  assert.deepEqual(baseRun.ledger[0], mutatedRun.ledger[0]);
});

test("overnight gap: realistic model fills at next open while idealized fills at signal close", () => {
  const bars: ExecutionBar[] = [
    bar("2026-01-05", 100, 100), // Signal BUY at close 100
    bar("2026-01-06", 110, 112), // Gaps UP to 110 at open; Signal EXIT at close 112
    bar("2026-01-07", 104, 105), // Gaps DOWN to 104 at open
  ];

  const evaluator: CausalSignalEvaluator = ({ barIndex, position }) => {
    if (barIndex === 0 && position === "flat") return { action: "buy", label: "Buy close 100" };
    if (barIndex === 1 && position === "long") return { action: "exit", label: "Exit close 112" };
    return null;
  };

  // Use 0 bps fees & slippage to isolate pure overnight gap impact.
  const comparison = compareExecutionModels({
    bars,
    evaluateSignal: evaluator,
    config: { initialCapital: 10_000, feeBps: 0, slippageBps: 0 },
    fixture: TEST_FIXTURE,
    strategy: { name: "Gap Isolation", description: "Isolated gap test" },
  });

  // Idealized: buys 100 shares at 100.00, sells 100 shares at 112.00 -> +$1,200 (+12%).
  assert.equal(comparison.idealized.trades.length, 1);
  near(comparison.idealized.metrics.netPnl, 1_200);
  near(comparison.idealized.metrics.netReturn, 0.12);

  // Realistic: buys floor(10000 / 110) = 90 shares at 110.00, sells 90 shares at 104.00 -> -$540 (-5.4%).
  assert.equal(comparison.realistic.trades.length, 1);
  const realTrade = comparison.realistic.trades[0];
  assert.equal(realTrade.entrySignalDay, "2026-01-05");
  assert.equal(realTrade.entryExecutionDay, "2026-01-06");
  assert.equal(realTrade.entryReferencePrice, 110);
  assert.equal(realTrade.exitSignalDay, "2026-01-06");
  assert.equal(realTrade.exitExecutionDay, "2026-01-07");
  assert.equal(realTrade.exitReferencePrice, 104);
  assert.equal(realTrade.quantity, 90);
  near(comparison.realistic.metrics.netPnl, -540);
  near(comparison.realistic.metrics.netReturn, -0.054);

  // Ledger entries record exact gaps from signal close.
  const [buyFill, exitFill] = comparison.realistic.ledger;
  assert.equal(buyFill.status, "filled");
  assert.equal(exitFill.status, "filled");
  near(buyFill.gapFromSignalClose, 10);
  near(buyFill.gapPct, 0.10);
  near(exitFill.gapFromSignalClose, -8);
  near(exitFill.gapPct, -8 / 112);
});

test("configurable fees and slippage in basis points: exact arithmetic for PnL, costs, turnover, and drawdown", () => {
  const bars: ExecutionBar[] = [
    bar("2026-01-05", 100, 100), // BUY signal at close
    bar("2026-01-06", 100, 95),  // Fill BUY at open=100; mark-to-market at close=95 (drawdown!)
    bar("2026-01-07", 95, 110),  // EXIT signal at close
    bar("2026-01-08", 110, 110), // Fill EXIT at open=110
  ];

  const evaluator: CausalSignalEvaluator = ({ barIndex, position }) => {
    if (barIndex === 0 && position === "flat") return { action: "buy" };
    if (barIndex === 2 && position === "long") return { action: "exit" };
    return null;
  };

  // 10 bps fee (0.001) + 20 bps slippage (0.002)
  const run = runExecutionModel(bars, evaluator, {
    mode: "realistic",
    config: { initialCapital: 10_000, feeBps: 10, slippageBps: 20 },
  });

  const buyPrice = 100 * 1.002; // 100.2
  const qty = Math.floor(10_000 / (buyPrice * 1.001)); // floor(10000 / 100.3002) = 99
  const buyNotional = qty * buyPrice;
  const buyFee = buyNotional * 0.001;
  const buySlippage = qty * (buyPrice - 100);

  const sellPrice = 110 * 0.998; // 109.78
  const sellNotional = qty * sellPrice;
  const sellFee = sellNotional * 0.001;
  const sellSlippage = qty * (110 - sellPrice);

  const expectedNetPnl = (sellPrice - buyPrice) * qty - buyFee - sellFee;
  const expectedTotalFees = buyFee + sellFee;
  const expectedTotalSlippage = buySlippage + sellSlippage;
  const expectedTotalCosts = expectedTotalFees + expectedTotalSlippage;
  const expectedTurnover = (buyNotional + sellNotional) / 10_000;

  // On bar 1 close (95), equity = (10_000 - buyNotional - buyFee) + qty * 95
  const equityBar1 = (10_000 - buyNotional - buyFee) + qty * 95;
  const expectedMaxDrawdown = (10_000 - equityBar1) / 10_000;

  assert.equal(run.trades.length, 1);
  assert.equal(run.trades[0].quantity, qty);
  near(run.metrics.netPnl, expectedNetPnl);
  near(run.metrics.netReturn, expectedNetPnl / 10_000);
  near(run.metrics.totalFees, expectedTotalFees);
  near(run.metrics.totalSlippageCost, expectedTotalSlippage);
  near(run.metrics.totalCosts, expectedTotalCosts);
  near(run.metrics.turnover, expectedTurnover);
  near(run.metrics.maxDrawdown, expectedMaxDrawdown);
});

test("final signal bar without a following candle remains unexecuted (both entry and exit cases)", () => {
  // Case A: Entry signal on the final bar.
  const entryBars: ExecutionBar[] = [
    bar("2026-01-05", 100, 100),
    bar("2026-01-06", 100, 105), // Final bar triggers BUY
  ];
  const entryRun = runExecutionModel(
    entryBars,
    ({ barIndex, position }) => (barIndex === 1 && position === "flat" ? { action: "buy", label: "Late buy" } : null),
    { mode: "realistic", config: { initialCapital: 10_000, feeBps: 5, slippageBps: 5 } },
  );

  assert.equal(entryRun.metrics.executedFills, 0);
  assert.equal(entryRun.metrics.unexecutedSignals, 1);
  assert.equal(entryRun.metrics.totalCosts, 0);
  assert.equal(entryRun.metrics.openPositionAtEnd, false);
  assert.equal(entryRun.metrics.finalEquity, 10_000);
  assert.equal(entryRun.unexecutedSignals[0].status, "unexecuted");
  assert.equal(entryRun.unexecutedSignals[0].unexecutedReason, "no-following-bar");
  assert.equal(entryRun.unexecutedSignals[0].signalDay, "2026-01-06");

  // Case B: Exit signal on the final bar leaves the position open (marked at close), not closed.
  const exitBars: ExecutionBar[] = [
    bar("2026-01-05", 100, 100), // BUY signal
    bar("2026-01-06", 100, 108), // Filled at open 100; EXIT signal on final bar
  ];
  const exitRun = runExecutionModel(
    exitBars,
    ({ barIndex, position }) => {
      if (barIndex === 0 && position === "flat") return { action: "buy" };
      if (barIndex === 1 && position === "long") return { action: "exit", label: "Late exit" };
      return null;
    },
    { mode: "realistic", config: { initialCapital: 10_000, feeBps: 0, slippageBps: 0 } },
  );

  assert.equal(exitRun.metrics.executedFills, 1);
  assert.equal(exitRun.metrics.closedTrades, 0);
  assert.equal(exitRun.metrics.unexecutedSignals, 1);
  assert.equal(exitRun.metrics.openPositionAtEnd, true);
  assert.equal(exitRun.unexecutedSignals[0].action, "exit");
  assert.equal(exitRun.unexecutedSignals[0].unexecutedReason, "no-following-bar");
  near(exitRun.metrics.finalEquity, 10_800);
});

test("synthetic reality-check fixture demonstrates gaps, costs, unexecuted final signal, and deterministic JSON export", () => {
  assert.equal(SYNTHETIC_REALITY_CHECK_FIXTURE.synthetic, true);
  assert.match(SYNTHETIC_REALITY_CHECK_FIXTURE.note, /SYNTHETIC FIXTURE/);

  const evaluator = createEmaCrossEvaluator(5, 12);
  const runA = compareExecutionModels({
    bars: SYNTHETIC_REALITY_CHECK_BARS,
    evaluateSignal: evaluator,
    config: { initialCapital: 10_000, feeBps: 5, slippageBps: 5 },
    fixture: SYNTHETIC_REALITY_CHECK_FIXTURE,
    strategy: REALITY_CHECK_STRATEGY,
  });
  const runB = compareExecutionModels({
    bars: SYNTHETIC_REALITY_CHECK_BARS,
    evaluateSignal: evaluator,
    config: { initialCapital: 10_000, feeBps: 5, slippageBps: 5 },
    fixture: SYNTHETIC_REALITY_CHECK_FIXTURE,
    strategy: REALITY_CHECK_STRATEGY,
  });

  // Deterministic across repeated runs.
  const jsonA = exportComparisonJson(runA);
  const jsonB = exportComparisonJson(runB);
  assert.equal(jsonA, jsonB);

  const parsed = JSON.parse(jsonA);
  assert.equal(parsed.schema, EXECUTION_REALITY_SCHEMA);
  assert.equal(parsed.fixture.synthetic, true);
  assert.deepEqual(parsed.assumptions.modelLimits, EXECUTION_MODEL_LIMITS);
  assert.equal(parsed.assumptions.feeBps, 5);
  assert.equal(parsed.assumptions.slippageBps, 5);

  // Fixture produces at least 2 closed trades, realistic underperforms idealized due to gaps + costs,
  // and has 1 unexecuted signal on the final bar.
  assert.ok(runA.realistic.metrics.closedTrades >= 2, `expected >=2 closed trades, got ${runA.realistic.metrics.closedTrades}`);
  assert.ok(runA.realistic.metrics.totalCosts > 0);
  assert.ok(runA.realistic.metrics.netReturn < runA.idealized.metrics.netReturn);
  assert.equal(runA.realistic.metrics.unexecutedSignals, 1);
  assert.equal(runA.realistic.unexecutedSignals[0].signalDay, SYNTHETIC_REALITY_CHECK_BARS.at(-1)!.day);
});

test("validation rejects invalid configs, non-ascending bars, and malformed OHLC", () => {
  const valid = [bar("2026-01-05", 100, 100)];
  const noop: CausalSignalEvaluator = () => null;

  assert.throws(() => runExecutionModel([], noop, { mode: "realistic" }), /at least one daily bar/);
  assert.throws(() => runExecutionModel(valid, noop, { mode: "realistic", config: { feeBps: -1 } }), /feeBps/);
  assert.throws(() => runExecutionModel(valid, noop, { mode: "realistic", config: { slippageBps: 10_000 } }), /slippageBps/);
  assert.throws(() => runExecutionModel(valid, noop, { mode: "realistic", config: { initialCapital: 0 } }), /initialCapital/);
  assert.throws(
    () => runExecutionModel([bar("2026-01-06", 100, 100), bar("2026-01-05", 100, 100)], noop, { mode: "realistic" }),
    /strictly ascending/,
  );
  assert.throws(
    () => runExecutionModel([{ day: "2026-01-05", open: 100, high: 95, low: 90, close: 98 }], noop, { mode: "realistic" }),
    /Invalid OHLC/,
  );
});
