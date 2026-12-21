import { validOhlc } from "../daily-ohlc.ts";

export const EXECUTION_REALITY_SCHEMA = "chartlang-lab.execution-reality-check/1" as const;

export const DEFAULT_EXECUTION_CONFIG = Object.freeze({
  initialCapital: 10_000,
  feeBps: 5,
  slippageBps: 5,
  sizing: "integer-shares" as const,
});

export const EXECUTION_MODEL_LIMITS: readonly string[] = Object.freeze([
  "Synthetic fixtures are for deterministic testing and education, not real market performance or trading advice.",
  "Signals are evaluated strictly after each bar closes; no intrabar order sequencing or tick-level fills are modeled.",
  "Earliest execution occurs at the next bar's opening price; partial fills, order-book depth, and market impact beyond fixed bps slippage are not modeled.",
  "Long-only, unlevered integer-share sizing is assumed; short selling, borrow rates, margin, dividends, corporate actions, and taxes are excluded.",
  "Missing sessions, trading halts, and limit-up/limit-down auction failures are not modeled; a signal on the final bar with no following candle remains unexecuted.",
]);

export type ExecutionBar = Readonly<{
  day: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}>;

export type SignalAction = "buy" | "exit";

export type SignalDecision = Readonly<{
  action: SignalAction;
  label?: string;
  reason?: string;
}>;

export type CausalSignalContext = Readonly<{
  barIndex: number;
  bar: ExecutionBar;
  /** Strictly causal, frozen prefix containing only bars[0..barIndex]. */
  history: readonly ExecutionBar[];
  position: "flat" | "long";
}>;

export type CausalSignalEvaluator = (context: CausalSignalContext) => SignalDecision | null | undefined;

export type PositionSizing = "integer-shares" | "fractional-shares";
export type ModelMode = "idealized" | "realistic";

export type ExecutionModelConfig = Readonly<{
  initialCapital?: number;
  feeBps?: number;
  slippageBps?: number;
  sizing?: PositionSizing;
}>;

export type ResolvedExecutionConfig = Readonly<{
  initialCapital: number;
  feeBps: number;
  slippageBps: number;
  sizing: PositionSizing;
}>;

export type FilledLedgerEntry = Readonly<{
  id: string;
  mode: ModelMode;
  action: SignalAction;
  status: "filled";
  signalBarIndex: number;
  signalDay: string;
  signalClose: number;
  executionBarIndex: number;
  executionDay: string;
  referencePrice: number;
  executionPrice: number;
  gapFromSignalClose: number;
  gapPct: number;
  quantity: number;
  notional: number;
  fee: number;
  slippageCost: number;
  realizedPnl: number | null;
  label?: string;
  reason?: string;
}>;

export type UnexecutedLedgerEntry = Readonly<{
  id: string;
  mode: ModelMode;
  action: SignalAction;
  status: "unexecuted";
  unexecutedReason: "no-following-bar";
  signalBarIndex: number;
  signalDay: string;
  signalClose: number;
  label?: string;
  reason?: string;
}>;

export type DroppedLedgerEntry = Readonly<{
  id: string;
  mode: ModelMode;
  action: SignalAction;
  status: "dropped";
  droppedReason: "insufficient-cash";
  signalBarIndex: number;
  signalDay: string;
  signalClose: number;
  executionBarIndex: number;
  executionDay: string;
  referencePrice: number;
  label?: string;
  reason?: string;
}>;

export type LedgerEntry = FilledLedgerEntry | UnexecutedLedgerEntry | DroppedLedgerEntry;

export type RoundTripTrade = Readonly<{
  tradeNumber: number;
  entrySignalDay: string;
  entryExecutionDay: string;
  entrySignalClose: number;
  entryReferencePrice: number;
  entryPrice: number;
  exitSignalDay: string;
  exitExecutionDay: string;
  exitSignalClose: number;
  exitReferencePrice: number;
  exitPrice: number;
  quantity: number;
  grossPnl: number;
  entryFee: number;
  exitFee: number;
  slippageCost: number;
  totalCosts: number;
  netPnl: number;
  netReturnPct: number;
  heldBars: number;
}>;

export type EquityPoint = Readonly<{
  barIndex: number;
  day: string;
  close: number;
  cash: number;
  equity: number;
  positionQuantity: number;
  drawdown: number;
}>;

export type ExecutionMetrics = Readonly<{
  initialCapital: number;
  finalEquity: number;
  netPnl: number;
  netReturn: number;
  maxDrawdown: number;
  totalTradedNotional: number;
  turnover: number;
  totalFees: number;
  totalSlippageCost: number;
  totalCosts: number;
  costDragReturn: number;
  executedFills: number;
  closedTrades: number;
  unexecutedSignals: number;
  droppedOrders: number;
  openPositionAtEnd: boolean;
}>;

export type ExecutionRunResult = Readonly<{
  mode: ModelMode;
  config: ResolvedExecutionConfig;
  metrics: ExecutionMetrics;
  equityCurve: readonly EquityPoint[];
  ledger: readonly LedgerEntry[];
  trades: readonly RoundTripTrade[];
  unexecutedSignals: readonly UnexecutedLedgerEntry[];
}>;

export type FixtureMetadata = Readonly<{
  id: string;
  name: string;
  synthetic: true;
  note: string;
}>;

export type StrategyMetadata = Readonly<{
  name: string;
  description: string;
}>;

export type ExecutionComparison = Readonly<{
  schema: typeof EXECUTION_REALITY_SCHEMA;
  fixture: FixtureMetadata & Readonly<{
    barCount: number;
    startDay: string;
    endDay: string;
  }>;
  strategy: StrategyMetadata;
  assumptions: Readonly<{
    signalTiming: "confirmed-bar-close";
    idealizedExecution: "same-bar-close-zero-cost";
    realisticExecution: "next-bar-open-with-bps-costs";
    finalBarRule: "unexecuted-when-no-following-bar";
    initialCapital: number;
    feeBps: number;
    slippageBps: number;
    sizing: PositionSizing;
    turnoverDefinition: "total-traded-notional-divided-by-initial-capital";
    drawdownDefinition: "max-peak-to-trough-equity-fraction";
    modelLimits: readonly string[];
  }>;
  idealized: ExecutionRunResult;
  realistic: ExecutionRunResult;
  delta: Readonly<{
    netReturnDiff: number;
    netPnlDiff: number;
    maxDrawdownDiff: number;
    turnoverDiff: number;
    totalCostsDiff: number;
    unexecutedSignalsDiff: number;
  }>;
}>;

export function resolveExecutionConfig(config: ExecutionModelConfig = {}): ResolvedExecutionConfig {
  const initialCapital = config.initialCapital ?? DEFAULT_EXECUTION_CONFIG.initialCapital;
  const feeBps = config.feeBps ?? DEFAULT_EXECUTION_CONFIG.feeBps;
  const slippageBps = config.slippageBps ?? DEFAULT_EXECUTION_CONFIG.slippageBps;
  const sizing = config.sizing ?? DEFAULT_EXECUTION_CONFIG.sizing;

  if (!Number.isFinite(initialCapital) || initialCapital <= 0) {
    throw new Error("initialCapital must be a positive finite number.");
  }
  if (!Number.isFinite(feeBps) || feeBps < 0 || feeBps > 10_000) {
    throw new Error("feeBps must be a finite number between 0 and 10000.");
  }
  if (!Number.isFinite(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) {
    throw new Error("slippageBps must be a finite number between 0 and 9999.99.");
  }
  if (sizing !== "integer-shares" && sizing !== "fractional-shares") {
    throw new Error("sizing must be 'integer-shares' or 'fractional-shares'.");
  }

  return Object.freeze({ initialCapital, feeBps, slippageBps, sizing });
}

function validateBars(bars: readonly ExecutionBar[]): readonly ExecutionBar[] {
  if (!Array.isArray(bars) || bars.length === 0) {
    throw new Error("Execution model requires at least one daily bar.");
  }
  const normalized: ExecutionBar[] = [];
  let prevDay = "";
  for (let i = 0; i < bars.length; i += 1) {
    const row = bars[i];
    if (!row || typeof row.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.day)) {
      throw new Error(`Invalid bar day at index ${i}.`);
    }
    if (prevDay && row.day <= prevDay) {
      throw new Error(`Bars must be strictly ascending by day (at index ${i}: ${row.day}).`);
    }
    if (!validOhlc(row.open, row.high, row.low, row.close)) {
      throw new Error(`Invalid OHLC values at index ${i} (${row.day}).`);
    }
    prevDay = row.day;
    normalized.push(Object.freeze({
      day: row.day,
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
      ...(row.volume !== undefined ? { volume: row.volume } : {}),
    }));
  }
  return normalized;
}

type OpenPosition = {
  quantity: number;
  entryBarIndex: number;
  entrySignalDay: string;
  entryExecutionDay: string;
  entrySignalClose: number;
  entryReferencePrice: number;
  entryPrice: number;
  entryFee: number;
  entrySlippageCost: number;
};

type QueuedSignal = {
  action: SignalAction;
  signalBarIndex: number;
  signalDay: string;
  signalClose: number;
  label?: string;
  reason?: string;
};

function computeOrderQuantity(cash: number, executionPrice: number, feeRate: number, sizing: PositionSizing): number {
  const unitCost = executionPrice * (1 + feeRate);
  if (!(unitCost > 0) || !(cash > 0)) return 0;
  if (sizing === "fractional-shares") {
    return cash / unitCost;
  }
  let qty = Math.floor(cash / unitCost);
  if (qty > 0 && qty * executionPrice * (1 + feeRate) > cash) {
    qty -= 1;
  }
  return qty;
}

export function runExecutionModel(
  bars: readonly ExecutionBar[],
  evaluateSignal: CausalSignalEvaluator,
  options: { readonly mode: ModelMode; readonly config?: ExecutionModelConfig },
): ExecutionRunResult {
  const cleanBars = validateBars(bars);
  const mode = options.mode;
  const baseConfig = resolveExecutionConfig(options.config);
  const config: ResolvedExecutionConfig = mode === "idealized"
    ? Object.freeze({ ...baseConfig, feeBps: 0, slippageBps: 0 })
    : baseConfig;

  const feeRate = config.feeBps / 10_000;
  const slippageRate = config.slippageBps / 10_000;

  let cash = config.initialCapital;
  let position: OpenPosition | null = null;
  let pending: QueuedSignal | null = null;
  let peakEquity = config.initialCapital;
  let maxDrawdown = 0;
  let totalTradedNotional = 0;
  let totalFees = 0;
  let totalSlippageCost = 0;
  let orderCounter = 0;

  const ledger: LedgerEntry[] = [];
  const trades: RoundTripTrade[] = [];
  const equityCurve: EquityPoint[] = [];
  const committedPrefix: ExecutionBar[] = [];

  function executeOrder(queued: QueuedSignal, executionBarIndex: number, referencePrice: number) {
    const executionBar = cleanBars[executionBarIndex];
    const id = `${mode}-${++orderCounter}`;
    const gapFromSignalClose = referencePrice - queued.signalClose;
    const gapPct = gapFromSignalClose / queued.signalClose;

    if (queued.action === "buy") {
      if (position !== null) return;
      const executionPrice = referencePrice * (1 + slippageRate);
      const quantity = computeOrderQuantity(cash, executionPrice, feeRate, config.sizing);
      if (quantity <= 0) {
        ledger.push(Object.freeze({
          id,
          mode,
          action: "buy",
          status: "dropped",
          droppedReason: "insufficient-cash",
          signalBarIndex: queued.signalBarIndex,
          signalDay: queued.signalDay,
          signalClose: queued.signalClose,
          executionBarIndex,
          executionDay: executionBar.day,
          referencePrice,
          ...(queued.label ? { label: queued.label } : {}),
          ...(queued.reason ? { reason: queued.reason } : {}),
        }));
        return;
      }
      const notional = quantity * executionPrice;
      const fee = notional * feeRate;
      const slippageCost = quantity * Math.abs(executionPrice - referencePrice);
      cash -= notional + fee;
      totalTradedNotional += notional;
      totalFees += fee;
      totalSlippageCost += slippageCost;
      position = {
        quantity,
        entryBarIndex: executionBarIndex,
        entrySignalDay: queued.signalDay,
        entryExecutionDay: executionBar.day,
        entrySignalClose: queued.signalClose,
        entryReferencePrice: referencePrice,
        entryPrice: executionPrice,
        entryFee: fee,
        entrySlippageCost: slippageCost,
      };
      ledger.push(Object.freeze({
        id,
        mode,
        action: "buy",
        status: "filled",
        signalBarIndex: queued.signalBarIndex,
        signalDay: queued.signalDay,
        signalClose: queued.signalClose,
        executionBarIndex,
        executionDay: executionBar.day,
        referencePrice,
        executionPrice,
        gapFromSignalClose,
        gapPct,
        quantity,
        notional,
        fee,
        slippageCost,
        realizedPnl: null,
        ...(queued.label ? { label: queued.label } : {}),
        ...(queued.reason ? { reason: queued.reason } : {}),
      }));
      return;
    }

    if (queued.action === "exit" && position !== null) {
      const executionPrice = referencePrice * (1 - slippageRate);
      const quantity = position.quantity;
      const notional = quantity * executionPrice;
      const fee = notional * feeRate;
      const slippageCost = quantity * Math.abs(executionPrice - referencePrice);
      const grossPnl = (referencePrice - position.entryReferencePrice) * quantity;
      const netPnl = (executionPrice - position.entryPrice) * quantity - position.entryFee - fee;
      const totalTradeCosts = position.entryFee + fee + position.entrySlippageCost + slippageCost;
      const entryBasis = position.quantity * position.entryPrice + position.entryFee;

      cash += notional - fee;
      totalTradedNotional += notional;
      totalFees += fee;
      totalSlippageCost += slippageCost;

      trades.push(Object.freeze({
        tradeNumber: trades.length + 1,
        entrySignalDay: position.entrySignalDay,
        entryExecutionDay: position.entryExecutionDay,
        entrySignalClose: position.entrySignalClose,
        entryReferencePrice: position.entryReferencePrice,
        entryPrice: position.entryPrice,
        exitSignalDay: queued.signalDay,
        exitExecutionDay: executionBar.day,
        exitSignalClose: queued.signalClose,
        exitReferencePrice: referencePrice,
        exitPrice: executionPrice,
        quantity,
        grossPnl,
        entryFee: position.entryFee,
        exitFee: fee,
        slippageCost: position.entrySlippageCost + slippageCost,
        totalCosts: totalTradeCosts,
        netPnl,
        netReturnPct: entryBasis > 0 ? netPnl / entryBasis : 0,
        heldBars: executionBarIndex - position.entryBarIndex,
      }));

      ledger.push(Object.freeze({
        id,
        mode,
        action: "exit",
        status: "filled",
        signalBarIndex: queued.signalBarIndex,
        signalDay: queued.signalDay,
        signalClose: queued.signalClose,
        executionBarIndex,
        executionDay: executionBar.day,
        referencePrice,
        executionPrice,
        gapFromSignalClose,
        gapPct,
        quantity,
        notional,
        fee,
        slippageCost,
        realizedPnl: netPnl,
        ...(queued.label ? { label: queued.label } : {}),
        ...(queued.reason ? { reason: queued.reason } : {}),
      }));

      position = null;
    }
  }

  for (let i = 0; i < cleanBars.length; i += 1) {
    const bar = cleanBars[i];
    committedPrefix.push(bar);

    // 1. In realistic mode, any signal from the previous confirmed close fills
    //    at the earliest possible moment: this bar's opening price.
    if (mode === "realistic" && pending !== null) {
      const queued = pending;
      pending = null;
      executeOrder(queued, i, bar.open);
    }

    // 2. Evaluate signal strictly after this bar closes, exposing only bars[0..i].
    const frozenHistory = Object.freeze(committedPrefix.slice());
    const decision = evaluateSignal(Object.freeze({
      barIndex: i,
      bar,
      history: frozenHistory,
      position: position ? "long" : "flat",
    }));

    const actionable = decision
      && ((decision.action === "buy" && position === null) || (decision.action === "exit" && position !== null));

    if (actionable && decision) {
      const queued: QueuedSignal = {
        action: decision.action,
        signalBarIndex: i,
        signalDay: bar.day,
        signalClose: bar.close,
        ...(decision.label ? { label: decision.label } : {}),
        ...(decision.reason ? { reason: decision.reason } : {}),
      };

      if (mode === "idealized") {
        // Idealized reference assumes instantaneous zero-cost fill at the signal close.
        executeOrder(queued, i, bar.close);
      } else if (i < cleanBars.length - 1) {
        pending = queued;
      } else {
        // Final bar without a following candle must remain unexecuted.
        ledger.push(Object.freeze({
          id: `${mode}-${++orderCounter}`,
          mode,
          action: queued.action,
          status: "unexecuted",
          unexecutedReason: "no-following-bar",
          signalBarIndex: i,
          signalDay: bar.day,
          signalClose: bar.close,
          ...(queued.label ? { label: queued.label } : {}),
          ...(queued.reason ? { reason: queued.reason } : {}),
        }));
      }
    }

    // 3. Mark-to-market at the confirmed close.
    const equity = cash + (position ? position.quantity * bar.close : 0);
    if (equity > peakEquity) peakEquity = equity;
    const drawdown = peakEquity > 0 ? Math.max(0, (peakEquity - equity) / peakEquity) : 0;
    if (drawdown > maxDrawdown) maxDrawdown = drawdown;

    equityCurve.push(Object.freeze({
      barIndex: i,
      day: bar.day,
      close: bar.close,
      cash,
      equity,
      positionQuantity: position?.quantity ?? 0,
      drawdown,
    }));
  }

  const finalEquity = equityCurve[equityCurve.length - 1].equity;
  const netPnl = finalEquity - config.initialCapital;
  const netReturn = netPnl / config.initialCapital;
  const totalCosts = totalFees + totalSlippageCost;
  const unexecutedSignals = ledger.filter((entry): entry is UnexecutedLedgerEntry => entry.status === "unexecuted");
  const executedFills = ledger.filter(entry => entry.status === "filled").length;
  const droppedOrders = ledger.filter(entry => entry.status === "dropped").length;

  return Object.freeze({
    mode,
    config,
    metrics: Object.freeze({
      initialCapital: config.initialCapital,
      finalEquity,
      netPnl,
      netReturn,
      maxDrawdown,
      totalTradedNotional,
      turnover: totalTradedNotional / config.initialCapital,
      totalFees,
      totalSlippageCost,
      totalCosts,
      costDragReturn: totalCosts / config.initialCapital,
      executedFills,
      closedTrades: trades.length,
      unexecutedSignals: unexecutedSignals.length,
      droppedOrders,
      openPositionAtEnd: position !== null,
    }),
    equityCurve: Object.freeze(equityCurve),
    ledger: Object.freeze(ledger),
    trades: Object.freeze(trades),
    unexecutedSignals: Object.freeze(unexecutedSignals),
  });
}

export function compareExecutionModels({
  bars,
  evaluateSignal,
  config,
  fixture,
  strategy,
}: {
  readonly bars: readonly ExecutionBar[];
  readonly evaluateSignal: CausalSignalEvaluator;
  readonly config?: ExecutionModelConfig;
  readonly fixture: FixtureMetadata;
  readonly strategy: StrategyMetadata;
}): ExecutionComparison {
  if (fixture.synthetic !== true) {
    throw new Error("Execution reality check requires an explicitly marked synthetic fixture.");
  }
  const resolved = resolveExecutionConfig(config);
  const idealized = runExecutionModel(bars, evaluateSignal, { mode: "idealized", config: resolved });
  const realistic = runExecutionModel(bars, evaluateSignal, { mode: "realistic", config: resolved });

  return Object.freeze({
    schema: EXECUTION_REALITY_SCHEMA,
    fixture: Object.freeze({
      ...fixture,
      barCount: bars.length,
      startDay: bars[0].day,
      endDay: bars[bars.length - 1].day,
    }),
    strategy: Object.freeze({ ...strategy }),
    assumptions: Object.freeze({
      signalTiming: "confirmed-bar-close",
      idealizedExecution: "same-bar-close-zero-cost",
      realisticExecution: "next-bar-open-with-bps-costs",
      finalBarRule: "unexecuted-when-no-following-bar",
      initialCapital: resolved.initialCapital,
      feeBps: resolved.feeBps,
      slippageBps: resolved.slippageBps,
      sizing: resolved.sizing,
      turnoverDefinition: "total-traded-notional-divided-by-initial-capital",
      drawdownDefinition: "max-peak-to-trough-equity-fraction",
      modelLimits: EXECUTION_MODEL_LIMITS,
    }),
    idealized,
    realistic,
    delta: Object.freeze({
      netReturnDiff: realistic.metrics.netReturn - idealized.metrics.netReturn,
      netPnlDiff: realistic.metrics.netPnl - idealized.metrics.netPnl,
      maxDrawdownDiff: realistic.metrics.maxDrawdown - idealized.metrics.maxDrawdown,
      turnoverDiff: realistic.metrics.turnover - idealized.metrics.turnover,
      totalCostsDiff: realistic.metrics.totalCosts - idealized.metrics.totalCosts,
      unexecutedSignalsDiff: realistic.metrics.unexecutedSignals - idealized.metrics.unexecutedSignals,
    }),
  });
}

export function exportComparisonJson(comparison: ExecutionComparison): string {
  const payload = {
    schema: comparison.schema,
    fixture: comparison.fixture,
    strategy: comparison.strategy,
    assumptions: comparison.assumptions,
    summary: {
      idealized: comparison.idealized.metrics,
      realistic: comparison.realistic.metrics,
      delta: comparison.delta,
    },
    tradeLedger: {
      idealized: {
        orders: comparison.idealized.ledger,
        closedTrades: comparison.idealized.trades,
      },
      realistic: {
        orders: comparison.realistic.ledger,
        closedTrades: comparison.realistic.trades,
        unexecutedSignals: comparison.realistic.unexecutedSignals,
      },
    },
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/**
 * Strictly causal EMA crossover signal evaluator (long-only).
 * Recomputes EMAs solely over the committed `history` prefix so it holds no
 * external mutable state and can never read future candles.
 */
export function createEmaCrossEvaluator(fastLength = 5, slowLength = 12): CausalSignalEvaluator {
  if (!Number.isInteger(fastLength) || !Number.isInteger(slowLength) || fastLength < 2 || slowLength <= fastLength) {
    throw new Error("EMA lengths must be integers with 2 <= fastLength < slowLength.");
  }
  const fastAlpha = 2 / (fastLength + 1);
  const slowAlpha = 2 / (slowLength + 1);

  return ({ history, position }) => {
    if (history.length < slowLength + 1) return null;
    let fastPrev = history[0].close;
    let slowPrev = history[0].close;
    let fastCurr = fastPrev;
    let slowCurr = slowPrev;

    for (let i = 1; i < history.length; i += 1) {
      fastPrev = fastCurr;
      slowPrev = slowCurr;
      const close = history[i].close;
      fastCurr = close * fastAlpha + fastPrev * (1 - fastAlpha);
      slowCurr = close * slowAlpha + slowPrev * (1 - slowAlpha);
    }

    const crossedUp = fastPrev <= slowPrev && fastCurr > slowCurr;
    const crossedDown = fastPrev >= slowPrev && fastCurr < slowCurr;

    if (position === "flat" && crossedUp) {
      return {
        action: "buy",
        label: `EMA(${fastLength}/${slowLength}) cross up`,
        reason: `Fast EMA (${fastCurr.toFixed(2)}) crossed above Slow EMA (${slowCurr.toFixed(2)}) on confirmed close.`,
      };
    }
    if (position === "long" && crossedDown) {
      return {
        action: "exit",
        label: `EMA(${fastLength}/${slowLength}) cross down`,
        reason: `Fast EMA (${fastCurr.toFixed(2)}) crossed below Slow EMA (${slowCurr.toFixed(2)}) on confirmed close.`,
      };
    }
    return null;
  };
}
