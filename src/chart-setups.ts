// Daily chart setups around levels a person would draw by hand. This is an
// editorial shortlist, not a signal: no entries, no exits, no performance claim.
// The key high/low window matches examples/templates/key-levels-v1.chart.ts.

export type SetupBar = { day: string; open: number; high: number; low: number; close: number; volume: number | null };

export type SetupKind = "low-test" | "high-test" | "breakout" | "breakdown" | "range-breakout" | "range-breakdown";

export type Setup = {
  kind: SetupKind;
  side: "low" | "high";
  level: number;
  levelDay: string;
  /** Sessions between the level and the scanned close. */
  age: number;
  close: number;
  /** Close minus level, in ATR(14). */
  distanceAtr: number;
  /** Move into the level: from the 120-session extreme on the other side. */
  swing: number;
  rvol: number | null;
};

export const LEVEL_FROM = 252;
export const LEVEL_SKIP = 40;
const pivotSpan = 10;
export const SETUP_REQUIRED_BARS = LEVEL_FROM + pivotSpan + 1;
const swingWindow = 120;
const minSwing = 0.15;
const rangeWindow = 60;
const maxRangeWidth = 0.15;

/** Wilder ATR(14) at the last bar. */
export function atr14(bars: readonly SetupBar[]): number {
  let value = 0;
  for (let i = 1; i < bars.length; i += 1) {
    const prior = bars[i - 1].close;
    const range = Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - prior), Math.abs(bars[i].low - prior));
    if (i <= 14) value += range / 14;
    else value = (value * 13 + range) / 14;
  }
  return value;
}

function keyIndex(bars: readonly SetupBar[], side: "low" | "high"): number {
  const last = bars.length - 1;
  let best = last - LEVEL_FROM;
  for (let i = best + 1; i <= last - LEVEL_SKIP; i += 1) {
    if (side === "low" ? bars[i].low < bars[best].low : bars[i].high > bars[best].high) best = i;
  }
  return best;
}

// A turning point, not just the edge of the window in a one-way trend.
function isPivot(bars: readonly SetupBar[], at: number, side: "low" | "high"): boolean {
  return bars.slice(Math.max(0, at - pivotSpan), at + pivotSpan + 1)
    .every(bar => side === "low" ? bar.low >= bars[at].low : bar.high <= bars[at].high);
}

export function findSetups(bars: readonly SetupBar[]): Setup[] {
  const last = bars.length - 1;
  if (bars.length < SETUP_REQUIRED_BARS) return [];
  const today = bars[last];
  const previous = bars[last - 1];
  const atr = atr14(bars);
  if (!(atr > 0)) return [];
  const volumes = bars.slice(last - 20, last).map(bar => bar.volume);
  const averageVolume = volumes.every(v => v !== null && v > 0) ? volumes.reduce((sum: number, v) => sum + (v ?? 0), 0) / 20 : null;
  const rvol = averageVolume && today.volume !== null ? today.volume / averageVolume : null;
  const recent = bars.slice(last - swingWindow, last + 1);
  const fall = 1 - today.close / Math.max(...recent.map(bar => bar.high));
  const rally = today.close / Math.min(...recent.map(bar => bar.low)) - 1;
  const setups: Setup[] = [];
  const add = (kind: SetupKind, side: "low" | "high", level: number, at: number, swing: number) => setups.push({
    kind, side, level, levelDay: bars[at].day, age: last - at, close: today.close,
    distanceAtr: (today.close - level) / atr, swing, rvol,
  });

  for (const side of ["low", "high"] as const) {
    const at = keyIndex(bars, side);
    if (!isPivot(bars, at, side)) continue;
    const level = side === "low" ? bars[at].low : bars[at].high;
    const since = bars.slice(LEVEL_SKIP * -1, -1);
    const beyond = (close: number) => side === "low" ? close < level : close > level;
    // A level that already gave way recently is not fresh.
    if (since.some(bar => beyond(bar.close))) continue;
    const swing = side === "low" ? fall : rally;
    if (beyond(today.close) && !beyond(previous.close)) {
      add(side === "low" ? "breakdown" : "breakout", side, level, at, swing);
      continue;
    }
    const gapAtr = (side === "low" ? today.low - level : level - today.high) / atr;
    const holds = side === "low" ? today.close >= level - atr / 4 : today.close <= level + atr / 4;
    if (swing >= minSwing && gapAtr <= 0.75 && gapAtr >= -0.75 && holds) add(side === "low" ? "low-test" : "high-test", side, level, at, swing);
  }

  const range = bars.slice(last - rangeWindow, last);
  const top = Math.max(...range.map(bar => bar.high));
  const bottom = Math.min(...range.map(bar => bar.low));
  if (top / bottom - 1 <= maxRangeWidth) {
    const edge = (side: "low" | "high") => last - rangeWindow + range.findIndex(bar => side === "high" ? bar.high === top : bar.low === bottom);
    if (today.close > top) add("range-breakout", "high", top, edge("high"), top / bottom - 1);
    if (today.close < bottom) add("range-breakdown", "low", bottom, edge("low"), top / bottom - 1);
  }
  return setups;
}
