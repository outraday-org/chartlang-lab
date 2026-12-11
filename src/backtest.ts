import { fail, type BarSlot, type Session } from "./daily-data.ts";
import { validOhlc } from "./daily-ohlc.ts";
import { BACKTEST_SESSIONS, checkedConfig, type Direction, type ScreenConfig } from "./signal-catalog.ts";
import { isFinal, screenWarmupRows, type ScreenEvent, type ScreenStep } from "./signal-evaluation.ts";

export const MODEL_V1 = Object.freeze({ version: 1, startCash: 10_000, slippage: .0005, fee: .0005, shortBorrow: .03,
  borrowDayCount: "actual/365", maxHeldSessions: 10, evaluationSessions: BACKTEST_SESSIONS, exposure: "integer-shares-unlevered",
  basis: "USD-split-only-price-return", benchmark: "frictionless-buy-and-hold", rounding: "display-only" });

export const GAP_ATR_PERIOD = 14;
const bracketModel = (targetR: 1 | 2) => Object.freeze({ ...MODEL_V1, version: 2,
  exitPolicy: targetR === 1 ? "atr-1r" as const : "atr-2r" as const,
  atrPeriod: GAP_ATR_PERIOD, stopAtr: 1, targetR, ambiguousBar: "stop-first", timeout: "next-open" });
const GAP_MODELS = { "atr-1r": bracketModel(1), "atr-2r": bracketModel(2) };
export type ExitPolicy = "opposite-or-time" | keyof typeof GAP_MODELS;
export type GapEntryPolicy = "any-next-open" | "inside-signal-range";
export type GapTrade = "follow" | "fade";
export const tradeSide = (signal: Direction, mode: GapTrade = "follow") => (signal === "up") !== (mode === "fade") ? "long" : "short";
export function backtestModel(config: ScreenConfig, policy: unknown = "opposite-or-time", gapEntry: GapEntryPolicy = "any-next-open", gapTrade: GapTrade = "follow") {
  if ((gapTrade !== "follow" && gapTrade !== "fade") || (gapTrade === "fade" && (config.template.family !== 3 || gapEntry !== "inside-signal-range"))) fail("unsupported-gap-trade-policy");
  if ((gapEntry !== "any-next-open" && gapEntry !== "inside-signal-range") ||
      (gapEntry === "inside-signal-range" && config.template.family !== 3)) fail("unsupported-gap-entry-policy");
  const model = policy === "opposite-or-time" ? MODEL_V1
    : config.template.family === 3 && (policy === "atr-1r" || policy === "atr-2r") ? GAP_MODELS[policy]
    : fail("unsupported-backtest-exit-policy");
  if (gapTrade === "fade") return { ...model, version: 4, gapEntry, gapTrade };
  return gapEntry === "inside-signal-range" ? { ...model, version: 3, gapEntry } : model;
}
export function storedBacktestOptions(model: unknown): { exitPolicy: ExitPolicy; gapEntry: GapEntryPolicy; gapTrade?: GapTrade } {
  if (typeof model !== "object" || model === null || !("version" in model) || "studyStart" in model) fail("invalid-backtest-model");
  if (model.version === 1) return { exitPolicy: "opposite-or-time", gapEntry: "any-next-open" };
  if (model.version !== 2 && model.version !== 3 && model.version !== 4) fail("invalid-backtest-model");
  if (model.version >= 3 && (!("gapEntry" in model) || model.gapEntry !== "inside-signal-range")) fail("invalid-backtest-model");
  const exitPolicy = "exitPolicy" in model ? model.exitPolicy : "opposite-or-time";
  if ((exitPolicy !== "atr-1r" && exitPolicy !== "atr-2r" && exitPolicy !== "opposite-or-time") ||
      (model.version === 2 && exitPolicy === "opposite-or-time")) fail("invalid-backtest-model");
  if (model.version === 4) {
    if (!("gapTrade" in model) || model.gapTrade !== "fade") fail("invalid-backtest-model");
    return { exitPolicy, gapEntry: "inside-signal-range", gapTrade: "fade" };
  }
  return { exitPolicy, gapEntry: model.version === 3 ? "inside-signal-range" : "any-next-open" };
}
export const storedExitPolicy = (model: unknown) => storedBacktestOptions(model).exitPolicy;

type Position = { side: "long" | "short"; quantity: number; entryDay: string; entryPrice: number; entryFee: number; held: number; borrow: number; bracket?: { stop: number; target: number } };
type Pending = { action: "entry" | "exit"; day: string; reason: "signal" | "opposite" | "time-limit" | "stop-loss" | "take-profit"; signalId: string | null };
type Execution = { day: string; price: number; quantity: number; fee: number } & ({ openAt: string } | { timing: "intraday" });
type Order = Pending & ({ status: "pending" } | { status: "filled"; fill: Execution } | { status: "dropped"; why: string; entryCheck?: { day: string; open: number; low: number; high: number } });
type EquityRow = { day: string; cash: number; restricted: number; equity: number; realized: number; unrealized: number; borrow: number;
  held: number; position: Position | null; pending: Pending | null };
type State = { cash: number; position: Position | null; pending: Pending | null; restricted: number; realized: number; borrow: number;
  last: { day: string; close: number } | null; trades: number; equity: number };

export function backtestWindow(config: ScreenConfig, sessions: readonly Session[], d: string, h?: string, studyStart?: string) {
  const end = sessions.findIndex(s => s.day === d);
  const start = studyStart === undefined ? end + 1 - MODEL_V1.evaluationSessions : sessions.findIndex(s => s.day === studyStart);
  const forward = h === undefined ? end : sessions.findIndex(s => s.day === h);
  const warmup = screenWarmupRows(config);
  if (end < 0 || start < warmup || start > end) fail("backtest-insufficient-history");
  if (h !== undefined && forward <= end) fail("invalid-forward-cutoff");
  const slice = sessions.slice(start - warmup, forward + 1);
  if (slice.some((s, i) => !Number.isFinite(Date.parse(s.openAt)) || !Number.isFinite(Date.parse(s.closeAt)) ||
    s.openAt >= s.closeAt || i > 0 && (s.day <= slice[i - 1].day || Date.parse(s.openAt) <= Date.parse(slice[i - 1].closeAt)))) fail("invalid-backtest-calendar");
  return { warmup: sessions.slice(start - warmup, start), baseline: sessions.slice(start, end + 1), forward: sessions.slice(end + 1, forward + 1) };
}

function marked(state: State, price: number) {
  const p = state.position;
  if (!p) return { equity: state.cash, unrealized: 0 };
  const asset = p.quantity * price;
  const equity = state.cash + state.restricted + (p.side === "long" ? asset : -asset);
  const unrealized = (p.side === "long" ? price - p.entryPrice : p.entryPrice - price) * p.quantity - p.entryFee - p.borrow;
  return { equity, unrealized };
}

const MS_DAY = 86_400_000;

// A stop-market may gap past its stop. A resting target gets no credit for
// a better gap-open price. An ambiguous intraday bar resolves to the stop.
export function bracketTrigger(side: Position["side"], { stop, target }: NonNullable<Position["bracket"]>,
  bar: { open: number; high: number; low: number }, entryDay: boolean) {
  const long = side === "long";
  if (!entryDay) {
    if (long ? bar.open <= stop : bar.open >= stop) return { reason: "stop-loss" as const, price: bar.open, atOpen: true };
    if (long ? bar.open >= target : bar.open <= target) return { reason: "take-profit" as const, price: target, atOpen: true };
  }
  if (long ? bar.low <= stop : bar.high >= stop) return { reason: "stop-loss" as const, price: stop, atOpen: false };
  if (long ? bar.high >= target : bar.low <= target) return { reason: "take-profit" as const, price: target, atOpen: false };
  return null;
}

// Simple ATR(14): exactly fourteen true ranges through the signal close.
// This fixed history excludes the next day's opening fill and all later data.
function signalAtr(rows: ReadonlyMap<string, number>, day: string) {
  return rows.get(day) ?? fail("missing-signal-atr");
}
function atrByDay(sessions: readonly Session[], slots: ReadonlyMap<string, BarSlot>) {
  const bars = sessions.map(session => slots.get(session.day));
  return new Map(sessions.flatMap(({ day }, i) => {
    if (i < GAP_ATR_PERIOD) return [];
    let total = 0;
    for (let j = i - GAP_ATR_PERIOD + 1; j <= i; j += 1) {
      const bar = bars[j], prior = bars[j - 1];
      if (!bar || !prior || !isFinal(bar) || !isFinal(prior)) return [];
      total += Math.max(bar.high - bar.low, Math.abs(bar.high - prior.close), Math.abs(bar.low - prior.close));
    }
    return [[day, total / GAP_ATR_PERIOD] as const];
  }));
}

function sliceRun({ state, sessions, slots, signals, direction, model, atr, benchmarkStart }: {
  state: State; sessions: readonly Session[]; slots: Map<string, BarSlot>; signals: Map<string, ScreenStep>; direction: Direction; model: ReturnType<typeof backtestModel>; atr: ReadonlyMap<string, number>; benchmarkStart?: number;
}) {
  const { slippage, fee, maxHeldSessions } = model;
  const useBracket = "exitPolicy" in model;
  const side = tradeSide(direction, "gapTrade" in model ? model.gapTrade : "follow");
  const startEquity = state.equity;
  const startPosition = state.position ? { ...state.position } : null;
  const startTrades = state.trades;
  let firstPrice = benchmarkStart, peak = startEquity, maxDrawdown = 0;
  const rows: EquityRow[] = [], orders: Order[] = [], events: ScreenEvent[] = [];
  function exit(pending: Pending, price: number, when: { openAt: string } | { timing: "intraday" }, day: string) {
    const p = state.position;
    if (!p) fail("exit-without-position");
    const notional = p.quantity * price;
    const cost = notional * fee;
    state.cash += (side === "long" ? notional : state.restricted - notional) - cost;
    state.realized += (side === "long" ? price - p.entryPrice : p.entryPrice - price) * p.quantity - p.entryFee - cost - p.borrow;
    state.restricted = 0;
    state.position = null;
    state.trades += 1;
    orders.push({ ...pending, status: "filled", fill: { day, ...when, price, quantity: p.quantity, fee: cost } });
  }
  let incomplete: { day: string; reason: string } | null = null;
  for (const session of sessions) {
    const { day, openAt } = session;
    const row = slots.get(day);
    if (!row || !isFinal(row) || !validOhlc(row.open, row.high, row.low, row.close)) {
      incomplete = { day, reason: state.pending ? "missing-execution-bar" : "missing-confirmed-bar" };
      if (state.pending) { orders.push({ ...state.pending, status: "dropped", why: incomplete.reason }); state.pending = null; }
      break;
    }
    const step = signals.get(day);
    if (!step || step.eligibility === "lookback") fail("missing-backtest-signal-step");
    const { open, close } = row;
    if (firstPrice === undefined) firstPrice = open;
    if (state.position?.side === "short" && state.last) {
      const days = (Date.parse(day) - Date.parse(state.last.day)) / MS_DAY;
      const charge = state.position.quantity * state.last.close * model.shortBorrow * days / 365;
      state.cash -= charge;
      state.borrow += charge;
      state.position.borrow += charge;
    }
    if (state.pending) {
      const pending = state.pending;
      state.pending = null;
      const buying = pending.action === "entry" ? side === "long" : side === "short";
      const price = open * (1 + (buying ? slippage : -slippage));
      if (pending.action === "entry") {
        const signalBar = "gapEntry" in model ? slots.get(pending.day) : undefined;
        if ("gapEntry" in model && (!signalBar || !isFinal(signalBar))) fail("missing-gap-entry-signal-bar");
        if (signalBar && isFinal(signalBar) && (open < signalBar.low || open > signalBar.high)) {
          orders.push({ ...pending, status: "dropped", why: "open-outside-signal-range", entryCheck: { day, open, low: signalBar.low, high: signalBar.high } });
        } else {
          const budget = state.cash;
          const perShare = Math.max(open, price * (1 + fee));
          let quantity = Math.floor(Math.max(0, budget) / perShare);
          if (!Number.isSafeInteger(quantity) || !Number.isFinite(price)) fail("backtest-numeric-domain");
          if (quantity > 0 && quantity * price * (1 + fee) > budget) quantity--;
          const risk = useBracket ? signalAtr(atr, pending.day) * model.stopAtr : 0;
          const sign = side === "long" ? 1 : -1;
          const bracket = useBracket ? { stop: price - sign * risk, target: price + sign * risk * model.targetR } : undefined;
          if (bracket && (!(risk > 0) || ![bracket.stop, bracket.target].every(level => Number.isFinite(level) && level > 0))) {
            orders.push({ ...pending, status: "dropped", why: "invalid-atr-bracket" });
          } else if (quantity <= 0) orders.push({ ...pending, status: "dropped", why: budget <= 0 ? "equity-exhausted" : "zero-shares" });
          else {
            const notional = quantity * price;
            const cost = notional * fee;
            state.cash -= cost + (side === "long" ? notional : 0);
            state.restricted = side === "short" ? notional : 0;
            state.position = { side, quantity, entryDay: day, entryPrice: price, entryFee: cost, held: 0, borrow: 0, ...(bracket ? { bracket } : {}) };
            orders.push({ ...pending, status: "filled", fill: { day, openAt, price, quantity, fee: cost } });
          }
        }
      } else exit(pending, price, { openAt }, day);
    }
    const active = state.position;
    if (active?.bracket) {
      const trigger = bracketTrigger(side, active.bracket, row, active.entryDay === day);
      if (trigger) {
        const price = trigger.reason === "stop-loss" ? trigger.price * (1 + (side === "short" ? slippage : -slippage)) : trigger.price;
        exit({ action: "exit", day, reason: trigger.reason, signalId: null }, price, trigger.atOpen ? { openAt } : { timing: "intraday" }, day);
      }
    }
    const { equity, unrealized } = marked(state, close);
    if (![equity, unrealized, state.cash, state.borrow, state.realized].every(Number.isFinite)) fail("backtest-numeric-domain");
    state.equity = equity;
    peak = Math.max(peak, equity);
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
    const distinct = new Map<string, ScreenEvent>();
    for (const event of step.events) {
      if (event.day !== day || event.hit && event.direction !== direction) fail("invalid-backtest-signal");
      if (!distinct.has(event.id)) distinct.set(event.id, event);
    }
    events.push(...distinct.values());
    if (state.position) {
      state.position.held++;
      const opposite = useBracket ? undefined : [...distinct.values()].find(e => e.direction !== direction);
      if (opposite || state.position.held === maxHeldSessions) {
        state.pending = { day, action: "exit", reason: opposite ? "opposite" : "time-limit", signalId: opposite?.id ?? null };
      }
    } else {
      const hit = [...distinct.values()].find(e => e.hit);
      if (hit && equity > 0) state.pending = { day, action: "entry", reason: "signal", signalId: hit.id };
    }
    state.last = { day, close };
    rows.push({ day, cash: state.cash, restricted: state.restricted, equity, realized: state.realized, unrealized, borrow: state.borrow,
      held: state.position?.held ?? 0, position: state.position ? { ...state.position } : null, pending: state.pending });
  }
  if (state.pending) orders.push({ ...state.pending, status: "pending" });
  const status = incomplete ? "incomplete" : "complete";
  return { status, incomplete, start: sessions[0].day, end: sessions.at(-1)!.day, startEquity, startPosition,
    endEquity: state.equity, return: startEquity > 0 ? state.equity / startEquity - 1 : null,
    maxDrawdown, benchmarkReturn: !incomplete && state.last && firstPrice !== undefined && firstPrice > 0 ? state.last.close / firstPrice - 1 : null,
    closedTrades: state.trades - startTrades, position: state.position ? { ...state.position } : null, pending: state.pending,
    rows, orders, events };
}

export function simulateBacktest({ config: raw, sessions, bars, steps, d, h, exitPolicy, gapEntry, gapTrade, studyStart }: {
  config: ScreenConfig; sessions: readonly Session[]; bars: readonly BarSlot[]; steps: readonly ScreenStep[]; d: string; h?: string; exitPolicy?: ExitPolicy; gapEntry?: GapEntryPolicy; gapTrade?: GapTrade; studyStart?: string;
}) {
  const config = checkedConfig(raw);
  const standardModel = backtestModel(config, exitPolicy, gapEntry, gapTrade);
  // Private D-only studies may extend the evaluation window without changing the frozen case protocol.
  if (studyStart !== undefined && (config.template.family !== 5 || h !== undefined || standardModel !== MODEL_V1)) fail("unsupported-backtest-study");
  const window = backtestWindow(config, sessions, d, h, studyStart);
  const model = studyStart === undefined ? standardModel : { ...MODEL_V1, studyStart, evaluationSessions: window.baseline.length };
  const bound = h ?? d;
  const slots = new Map<string, BarSlot>();
  let last = "";
  for (const bar of bars) {
    if (bar.day > bound) continue;
    if (bar.day <= last) fail("invalid-backtest-bar-order");
    last = bar.day;
    slots.set(bar.day, bar);
  }
  for (const { day } of window.warmup) {
    const bar = slots.get(day);
    if (!bar || !isFinal(bar) || !validOhlc(bar.open, bar.high, bar.low, bar.close)) fail("backtest-insufficient-warmup");
  }
  const signals = new Map<string, ScreenStep>();
  for (const step of steps) {
    if (step.day < window.baseline[0].day || step.day > bound) continue;
    if (signals.has(step.day)) fail("duplicate-backtest-step");
    signals.set(step.day, step);
  }
  const state: State = { cash: MODEL_V1.startCash, position: null, pending: null, restricted: 0, realized: 0, borrow: 0, last: null,
    trades: 0, equity: MODEL_V1.startCash };
  const atr = "exitPolicy" in model ? atrByDay(sessions, slots) : new Map<string, number>();
  const args = { state, slots, signals, direction: config.template.direction, model, atr };
  const baseline = sliceRun({ ...args, sessions: window.baseline });
  const forward = window.forward.length && baseline.status === "complete" ? sliceRun({ ...args, sessions: window.forward, benchmarkStart: state.last!.close }) : null;
  return { model, d, h: h ?? null, baseline, forward };
}
export type BacktestResult = ReturnType<typeof simulateBacktest>;
