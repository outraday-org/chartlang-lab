import type { ExecutionBar, FixtureMetadata, StrategyMetadata } from "../../src/replay/execution-model.ts";

/**
 * SYNTHETIC FIXTURE — NOT REAL MARKET DATA.
 *
 * Hand-crafted daily OHLC sequence designed to demonstrate the divergence
 * between an idealized close-fill backtest and a causal next-open execution
 * model with overnight gaps, bps fees/slippage, and an unexecuted final-bar
 * signal.
 */
export const SYNTHETIC_REALITY_CHECK_FIXTURE: FixtureMetadata = Object.freeze({
  id: "synthetic-gap-and-cost-v1",
  name: "SYNTHETIC-GAP-LAB (42 sessions)",
  synthetic: true,
  note: "SYNTHETIC FIXTURE — Invented daily OHLC bars for deterministic execution-model demonstration. Not real market prices or trading advice.",
});

export const REALITY_CHECK_STRATEGY: StrategyMetadata = Object.freeze({
  name: "EMA(5/12) Confirmed-Close Crossover (Long-Only)",
  description: "Evaluates EMA(5) vs EMA(12) strictly on each confirmed bar close using only committed history. Enters long on bullish crossover and exits on bearish crossunder.",
});

// 42 weekday sessions starting 2026-01-05.
// Deliberately includes:
// - Adverse overnight gap-up after the first buy signal
// - Adverse overnight gap-down after the first exit signal
// - Second completed round-trip with fees & slippage drag
// - Final-bar bullish crossover with no following candle (remains unexecuted)
export const SYNTHETIC_REALITY_CHECK_BARS: readonly ExecutionBar[] = Object.freeze([
  { day: "2026-01-05", open: 102.0, high: 102.8, low: 100.8, close: 101.2, volume: 120_000 },
  { day: "2026-01-06", open: 101.1, high: 101.6, low: 99.9, close: 100.4, volume: 118_000 },
  { day: "2026-01-07", open: 100.3, high: 100.9, low: 99.2, close: 99.6, volume: 115_000 },
  { day: "2026-01-08", open: 99.5, high: 100.1, low: 98.4, close: 98.9, volume: 122_000 },
  { day: "2026-01-09", open: 98.8, high: 99.4, low: 97.6, close: 98.1, volume: 125_000 },
  { day: "2026-01-12", open: 98.0, high: 98.7, low: 96.9, close: 97.4, volume: 130_000 },
  { day: "2026-01-13", open: 97.3, high: 98.0, low: 96.2, close: 96.8, volume: 128_000 },
  { day: "2026-01-14", open: 96.7, high: 97.4, low: 95.8, close: 96.3, volume: 126_000 },
  { day: "2026-01-15", open: 96.2, high: 96.9, low: 95.4, close: 95.9, volume: 121_000 },
  { day: "2026-01-16", open: 95.9, high: 96.6, low: 95.1, close: 95.6, volume: 119_000 },
  { day: "2026-01-19", open: 95.6, high: 96.4, low: 95.0, close: 95.5, volume: 114_000 },
  { day: "2026-01-20", open: 95.5, high: 96.5, low: 95.1, close: 95.8, volume: 117_000 },
  { day: "2026-01-21", open: 95.9, high: 97.2, low: 95.6, close: 96.9, volume: 132_000 },
  { day: "2026-01-22", open: 97.0, high: 99.6, low: 96.8, close: 99.2, volume: 155_000 },
  // Overnight gap up after bullish cross confirmation:
  { day: "2026-01-23", open: 103.8, high: 105.0, low: 103.1, close: 104.2, volume: 210_000 },
  { day: "2026-01-26", open: 104.4, high: 106.4, low: 104.0, close: 106.0, volume: 185_000 },
  { day: "2026-01-27", open: 106.1, high: 108.2, low: 105.7, close: 107.6, volume: 174_000 },
  { day: "2026-01-28", open: 107.5, high: 108.5, low: 106.2, close: 106.8, volume: 162_000 },
  { day: "2026-01-29", open: 106.5, high: 107.1, low: 104.1, close: 104.6, volume: 168_000 },
  { day: "2026-01-30", open: 104.3, high: 104.9, low: 101.4, close: 101.8, volume: 192_000 },
  { day: "2026-02-02", open: 101.5, high: 102.0, low: 98.5, close: 99.0, volume: 205_000 },
  // Overnight gap down after bearish crossunder confirmation:
  { day: "2026-02-03", open: 94.8, high: 96.0, low: 94.1, close: 95.2, volume: 240_000 },
  { day: "2026-02-04", open: 95.1, high: 95.8, low: 93.8, close: 94.4, volume: 175_000 },
  { day: "2026-02-05", open: 94.3, high: 95.1, low: 93.2, close: 93.9, volume: 160_000 },
  { day: "2026-02-06", open: 94.0, high: 95.2, low: 93.6, close: 94.8, volume: 148_000 },
  { day: "2026-02-09", open: 95.0, high: 97.1, low: 94.7, close: 96.8, volume: 152_000 },
  { day: "2026-02-10", open: 97.0, high: 99.8, low: 96.7, close: 99.5, volume: 178_000 },
  // Second bullish cycle with a moderate gap-up open:
  { day: "2026-02-11", open: 101.9, high: 103.1, low: 101.2, close: 102.6, volume: 190_000 },
  { day: "2026-02-12", open: 102.8, high: 105.4, low: 102.4, close: 105.0, volume: 184_000 },
  { day: "2026-02-13", open: 105.2, high: 107.6, low: 104.8, close: 107.2, volume: 176_000 },
  { day: "2026-02-16", open: 107.1, high: 108.0, low: 105.2, close: 105.8, volume: 165_000 },
  { day: "2026-02-17", open: 105.5, high: 106.0, low: 102.3, close: 102.7, volume: 182_000 },
  { day: "2026-02-18", open: 102.4, high: 103.0, low: 99.4, close: 99.8, volume: 198_000 },
  // Second exit gap down:
  { day: "2026-02-19", open: 97.6, high: 98.8, low: 97.0, close: 97.9, volume: 215_000 },
  { day: "2026-02-20", open: 97.8, high: 98.4, low: 96.4, close: 96.9, volume: 162_000 },
  { day: "2026-02-23", open: 96.8, high: 97.5, low: 95.8, close: 96.2, volume: 150_000 },
  { day: "2026-02-24", open: 96.1, high: 96.9, low: 95.4, close: 96.0, volume: 145_000 },
  { day: "2026-02-25", open: 96.0, high: 97.0, low: 95.6, close: 96.6, volume: 142_000 },
  { day: "2026-02-26", open: 96.7, high: 97.8, low: 96.3, close: 97.4, volume: 149_000 },
  { day: "2026-02-27", open: 97.5, high: 98.5, low: 97.1, close: 98.2, volume: 153_000 },
  { day: "2026-03-02", open: 98.3, high: 99.2, low: 97.9, close: 98.8, volume: 158_000 },
  // Final bar spikes to trigger a bullish crossover right at the close — no next candle exists!
  { day: "2026-03-03", open: 99.0, high: 103.6, low: 98.9, close: 103.2, volume: 230_000 },
]);
