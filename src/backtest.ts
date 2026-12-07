import { fail, type BarSlot, type Session } from "./daily-data.ts";
import { validOhlc } from "./daily-ohlc.ts";
import { checkedConfig, type Direction, type ScreenConfig } from "./signal-catalog.ts";
import { isFinal, screenWarmupRows, type ScreenEvent, type ScreenStep } from "./signal-evaluation.ts";

export const MODEL_V1 = Object.freeze({ version: 1, startCash: 10_000, slippage: .0005, fee: .0005, shortBorrow: .03,
  borrowDayCount: "actual/365", maxHeldSessions: 10, evaluationSessions: 252, exposure: "integer-shares-unlevered",
  basis: "USD-split-only-price-return", benchmark: "frictionless-buy-and-hold", rounding: "display-only" });

type Position = { side: "long" | "short"; quantity: number; entryDay: string; entryPrice: number; entryFee: number; held: number; borrow: number };
type Pending = { action: "entry" | "exit"; day: string; reason: "signal" | "opposite" | "time-limit"; signalId: string | null };
type Execution = { day: string; openAt: string; price: number; quantity: number; fee: number };
type Order = Pending & ({ status: "pending" } | { status: "filled"; fill: Execution } | { status: "dropped"; why: string });
type EquityRow = { day: string; cash: number; restricted: number; equity: number; realized: number; unrealized: number; borrow: number;
  held: number; position: Position | null; pending: Pending | null };
type State = { cash: number; position: Position | null; pending: Pending | null; restricted: number; realized: number; borrow: number;
  last: { day: string; close: number } | null; trades: number; equity: number };

export function backtestWindow(config: ScreenConfig, sessions: readonly Session[], d: string, h?: string) {
  const end = sessions.findIndex(s => s.day === d);
  const start = end + 1 - MODEL_V1.evaluationSessions;
  const forward = h === undefined ? end : sessions.findIndex(s => s.day === h);
  const warmup = screenWarmupRows(config);
  if (end < 0 || start < warmup) fail("backtest-insufficient-history");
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

function sliceRun({ state, sessions, slots, signals, direction, benchmarkStart }: {
  state: State; sessions: readonly Session[]; slots: Map<string, BarSlot>; signals: Map<string, ScreenStep>; direction: Direction; benchmarkStart?: number;
}) {
  const { slippage, fee, maxHeldSessions } = MODEL_V1;
  const side = direction === "up" ? "long" : "short";
  const startEquity = state.equity;
  const startPosition = state.position ? { ...state.position } : null;
  const startTrades = state.trades;
  let firstPrice = benchmarkStart, peak = startEquity, maxDrawdown = 0;
  const rows: EquityRow[] = [], orders: Order[] = [], events: ScreenEvent[] = [];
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
      const charge = state.position.quantity * state.last.close * MODEL_V1.shortBorrow * days / 365;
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
        const budget = state.cash;
        const perShare = Math.max(open, price * (1 + fee));
        let quantity = Math.floor(Math.max(0, budget) / perShare);
        if (!Number.isSafeInteger(quantity) || !Number.isFinite(price)) fail("backtest-numeric-domain");
        if (quantity > 0 && quantity * price * (1 + fee) > budget) quantity--;
        if (quantity <= 0) orders.push({ ...pending, status: "dropped", why: budget <= 0 ? "equity-exhausted" : "zero-shares" });
        else {
          const notional = quantity * price;
          const cost = notional * fee;
          state.cash -= cost + (side === "long" ? notional : 0);
          state.restricted = side === "short" ? notional : 0;
          state.position = { side, quantity, entryDay: day, entryPrice: price, entryFee: cost, held: 0, borrow: 0 };
          orders.push({ ...pending, status: "filled", fill: { day, openAt, price, quantity, fee: cost } });
        }
      } else {
        const p = state.position;
        if (!p) fail("exit-without-position");
        const notional = p.quantity * price;
        const cost = notional * fee;
        state.cash += (side === "long" ? notional : state.restricted - notional) - cost;
        state.realized += (side === "long" ? price - p.entryPrice : p.entryPrice - price) * p.quantity - p.entryFee - cost - p.borrow;
        state.restricted = 0;
        state.position = null;
        state.trades++;
        orders.push({ ...pending, status: "filled", fill: { day, openAt, price, quantity: p.quantity, fee: cost } });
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
      const opposite = [...distinct.values()].find(e => e.direction !== direction);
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

export function simulateBacktest({ config: raw, sessions, bars, steps, d, h }: {
  config: ScreenConfig; sessions: readonly Session[]; bars: readonly BarSlot[]; steps: readonly ScreenStep[]; d: string; h?: string;
}) {
  const config = checkedConfig(raw);
  const window = backtestWindow(config, sessions, d, h);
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
  const args = { state, slots, signals, direction: config.template.direction };
  const baseline = sliceRun({ ...args, sessions: window.baseline });
  const forward = window.forward.length && baseline.status === "complete" ? sliceRun({ ...args, sessions: window.forward, benchmarkStart: state.last!.close }) : null;
  return { model: MODEL_V1, d, h: h ?? null, baseline, forward };
}
export type BacktestResult = ReturnType<typeof simulateBacktest>;
