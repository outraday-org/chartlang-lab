// Chart structure a person would draw by hand: swing pivots, horizontal zones
// that price turned at several times, trendlines through rising lows or falling
// highs, and channels around them. Editorial shortlist only: no entries, no
// exits, no performance claim. Rules are fixed here, before any chart is seen.

import { atr14, type SetupBar } from "./chart-setups.ts";

export type Side = "support" | "resistance";
export type StructureKind = "zone" | "trendline" | "channel";
/** What the last close did at the structure. */
export type StructureEvent = "test" | "break";

export type Pivot = { i: number; day: string; price: number; side: "high" | "low"; scale: number };
export type Touch = { i: number; day: string; price: number };
export type LinePoint = { i: number; day: string; price: number };

export type Structure = {
  kind: StructureKind;
  side: Side;
  event: StructureEvent;
  /** Price of the structure at the last bar (zone edge or line value). */
  level: number;
  touches: Touch[];
  /** Bars from the first touch to the last bar. */
  span: number;
  close: number;
  /** Close minus level, in ATR(14). Negative = below. */
  distanceAtr: number;
  score: number;
  zone?: { top: number; bottom: number };
  line?: { a: LinePoint; b: LinePoint };
  /** Price offset of the channel's opposite rail from `line`. */
  channelOffset?: number;
  /** Move into the structure from the 60-session extreme on the other side. */
  swing: number;
  /** Times a close went through a zone since its first touch. 0 = it held every time. */
  crossings?: number;
};

export const STRUCTURE_LOOKBACK = 252;
const SCALES = [3, 5, 10, 20];
const MIN_TOUCHES = 3;
const MIN_SPAN = 40;
/** Two pivots closer than this count as one touch. */
const TOUCH_GAP = 8;

/** Swing pivots: the bar's high (low) beats `k` bars on each side. Scale = largest such k. */
export function findPivots(bars: readonly SetupBar[], from = 0): Pivot[] {
  const pivots: Pivot[] = [];
  const last = bars.length - 1;
  for (let i = Math.max(from, SCALES[0]); i <= last - SCALES[0]; i += 1) {
    for (const side of ["high", "low"] as const) {
      const value = (bar: SetupBar) => (side === "high" ? bar.high : bar.low);
      const beats = (other: SetupBar, left: boolean) => side === "high"
        ? (left ? value(bars[i]) > value(other) : value(bars[i]) >= value(other))
        : (left ? value(bars[i]) < value(other) : value(bars[i]) <= value(other));
      let scale = 0;
      for (const k of SCALES) {
        if (i - k < 0 || i + k > last) break;
        let ok = true;
        for (let j = 1; j <= k && ok; j += 1) ok = beats(bars[i - j], true) && beats(bars[i + j], false);
        if (!ok) break;
        scale = k;
      }
      if (scale) pivots.push({ i, day: bars[i].day, price: value(bars[i]), side, scale });
    }
  }
  return pivots;
}

// One touch per turn: neighbouring pivots inside TOUCH_GAP merge into the more extreme one.
function distinctTouches(points: readonly Pivot[], side: Side): Touch[] {
  const sorted = [...points].sort((a, b) => a.i - b.i);
  const out: Pivot[] = [];
  for (const p of sorted) {
    const prev = out.at(-1);
    if (prev && p.i - prev.i < TOUCH_GAP) {
      const better = side === "support" ? p.price < prev.price : p.price > prev.price;
      if (better) out[out.length - 1] = p;
    } else out.push(p);
  }
  return out.map(({ i, day, price }) => ({ i, day, price }));
}

type Context = { bars: readonly SetupBar[]; last: number; atr: number; close: number; previous: number; start: number };

function eventAt(ctx: Context, side: Side, levelNow: number, levelBefore: number): StructureEvent | null {
  const { close, previous, atr } = ctx;
  if (side === "support") {
    if (previous >= levelBefore && close < levelNow) return "break";
    const gap = (ctx.bars[ctx.last].low - levelNow) / atr;
    if (close >= levelNow - atr / 4 && gap <= 0.75 && close - levelNow <= 1.0 * atr) return "test";
  } else {
    if (previous <= levelBefore && close > levelNow) return "break";
    const gap = (levelNow - ctx.bars[ctx.last].high) / atr;
    if (close <= levelNow + atr / 4 && gap <= 0.75 && levelNow - close <= 1.0 * atr) return "test";
  }
  return null;
}

function swingInto(ctx: Context, side: Side): number {
  const recent = ctx.bars.slice(ctx.last - 60, ctx.last + 1);
  return side === "support"
    ? 1 - ctx.close / Math.max(...recent.map(bar => bar.high))
    : ctx.close / Math.min(...recent.map(bar => bar.low)) - 1;
}

// Horizontal zones: pivots of either side clustered within one ATR.
function findZones(ctx: Context, pivots: readonly Pivot[]): Structure[] {
  const { atr, last, close, bars } = ctx;
  const usable = pivots.filter(p => p.scale >= 5 && p.i <= last - 3).sort((a, b) => a.price - b.price);
  const zones: Structure[] = [];
  let k = 0;
  while (k < usable.length) {
    let end = k;
    while (end + 1 < usable.length && usable[end + 1].price - usable[k].price <= atr) end += 1;
    const group = usable.slice(k, end + 1);
    k = end + 1;
    const bottomRaw = Math.min(...group.map(p => p.price));
    const topRaw = Math.max(...group.map(p => p.price));
    const pad = Math.max(0, (atr / 2 - (topRaw - bottomRaw)) / 2);
    const bottom = bottomRaw - pad;
    const top = topRaw + pad;
    // The side is the one price came from: most of the last 20 closes sit above
    // a support zone or below a resistance zone. Chop around the zone has no side.
    const approach = bars.slice(last - 20, last).map(bar => bar.close);
    const above = approach.filter(c => c > top).length;
    const below = approach.filter(c => c < bottom).length;
    const side: Side | null = above >= 14 ? "support" : below >= 14 ? "resistance" : null;
    if (!side) continue;
    // A support zone is made of swing lows, a resistance zone of swing highs.
    const touches = distinctTouches(group.filter(p => p.side === (side === "support" ? "low" : "high")), side);
    if (touches.length < MIN_TOUCHES) continue;
    const span = last - touches[0].i;
    if (touches.at(-1)!.i - touches[0].i < MIN_SPAN) continue;
    // A zone that price sliced through again and again, or lived inside, is noise, not a level.
    let crossings = 0;
    let inside = 0;
    let wasAbove = bars[touches[0].i].close > (top + bottom) / 2;
    for (let i = touches[0].i + 1; i < last; i += 1) {
      const c = bars[i].close;
      if (c >= bottom && c <= top) inside += 1;
      if (wasAbove && c < bottom) { crossings += 1; wasAbove = false; } else if (!wasAbove && c > top) { crossings += 1; wasAbove = true; }
    }
    if (crossings > 2 || inside / (last - touches[0].i) > 0.2) continue;
    const edge = side === "support" ? bottom : top;
    const event = eventAt(ctx, side, edge, edge);
    if (!event) continue;
    // A first close through the zone breaks it; within it, it is a test.
    if (event === "break" && (side === "support" ? close > bottom - atr * 0.05 : close < top + atr * 0.05)) continue;
    const score = touches.length * 2 + Math.min(3, span / 80) - crossings * 0.75 + (event === "break" ? 1 : 0);
    zones.push({
      kind: "zone", side, event, level: edge, touches, span, close, distanceAtr: (close - edge) / atr,
      score, zone: { top, bottom }, swing: swingInto(ctx, side), crossings,
    });
  }
  return zones;
}

// Lines through two pivots of one side that price respected ever since.
function findLines(ctx: Context, pivots: readonly Pivot[]): Structure[] {
  const { atr, last, bars, close } = ctx;
  const found: Structure[] = [];
  for (const side of ["support", "resistance"] as const) {
    const own = pivots.filter(p => p.side === (side === "support" ? "low" : "high") && p.scale >= 5 && p.i <= last - 5);
    const minor = pivots.filter(p => p.side === (side === "support" ? "low" : "high"));
    let best: Structure | null = null;
    for (let x = 0; x < own.length; x += 1) {
      for (let y = x + 1; y < own.length; y += 1) {
        const a = own[x];
        const b = own[y];
        if (b.i - a.i < 15) continue;
        const slope = (b.price - a.price) / (b.i - a.i);
        // Rising support, falling resistance; flat lines are zones.
        if (side === "support" ? slope <= 0 : slope >= 0) continue;
        if (Math.abs(slope) * 60 < atr) continue;
        const at = (i: number) => a.price + slope * (i - a.i);
        if (last - a.i < MIN_SPAN) continue;
        let respected = true;
        let wicks = 0;
        for (let i = a.i; i < last && respected; i += 1) {
          const c = bars[i].close;
          if (side === "support" ? c < at(i) - atr / 4 : c > at(i) + atr / 4) respected = false;
          if (side === "support" ? bars[i].low < at(i) - atr * 0.6 : bars[i].high > at(i) + atr * 0.6) wicks += 1;
        }
        if (!respected || wicks > 2) continue;
        const touches = distinctTouches(minor.filter(p => p.i >= a.i && Math.abs(p.price - at(p.i)) <= atr * 0.4), side);
        if (touches.length < MIN_TOUCHES) continue;
        const levelNow = at(last);
        const event = eventAt(ctx, side, levelNow, at(last - 1));
        if (!event) continue;
        const span = last - a.i;
        const score = touches.length * 2 + Math.min(3, span / 80) - wicks * 0.5 + (event === "break" ? 1 : 0);
        if (best && best.score >= score) continue;
        let structure: Structure = {
          kind: "trendline", side, event, level: levelNow, touches, span, close, distanceAtr: (close - levelNow) / atr, score,
          line: { a: { i: a.i, day: a.day, price: a.price }, b: { i: b.i, day: b.day, price: b.price } }, swing: swingInto(ctx, side),
        };
        // Channel: a parallel through the farthest opposite extreme, touched at least twice.
        let offset = 0;
        for (let i = a.i; i < last; i += 1) {
          const d = side === "support" ? bars[i].high - at(i) : bars[i].low - at(i);
          if (side === "support" ? d > offset : d < offset) offset = d;
        }
        const opposite = pivots.filter(p => p.side === (side === "support" ? "high" : "low") && p.i >= a.i
          && Math.abs(p.price - (at(p.i) + offset)) <= atr * 0.5);
        const rail = distinctTouches(opposite, side === "support" ? "resistance" : "support");
        if (rail.length >= 2 && Math.abs(offset) >= 2 * atr) {
          structure = { ...structure, kind: "channel", channelOffset: offset, score: score + rail.length };
        }
        best = structure;
      }
    }
    if (best) found.push(best);
  }
  return found;
}

/** Every structure the last close is testing or breaking, strongest first. */
export function findStructures(bars: readonly SetupBar[]): Structure[] {
  const last = bars.length - 1;
  if (last < STRUCTURE_LOOKBACK + 10) return [];
  const atr = atr14(bars);
  if (!(atr > 0)) return [];
  const start = last - STRUCTURE_LOOKBACK;
  const ctx: Context = { bars, last, atr, close: bars[last].close, previous: bars[last - 1].close, start };
  const pivots = findPivots(bars, start);
  return [...findZones(ctx, pivots), ...findLines(ctx, pivots)].sort((x, y) => y.score - x.score);
}
