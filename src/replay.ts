import type { CandleEvent, RunnerEmissions } from "@invinite-org/chartlang-adapter-kit";
import type { DailyCandle } from "./daily-ohlc.ts";
import { barFrom, historyFrom, readStudy, STUDY_TITLES, type StudyReadings } from "./study.ts";
import { canonicalJson, fail } from "./daily-data.ts";
import type { CasePayload } from "./scanner-case.ts";
import { ruleOverlay } from "./signal-catalog.ts";
import { ensureClean, isFinal, normalizeScreenStep, screenClose, screenHistory, screenRow, type ScreenContext, type ScreenEvent, type ScreenRow } from "./signal-evaluation.ts";

const DEMO_DAYS = ["2025-04-20", "2025-04-21", "2025-04-22", "2025-04-23"];
const DEMO_WARMUP_BARS = 50; // The longest lookback in the trend/momentum study.
export type ReplayConfig = { startDay: string; level: number; source: "demo" | "import"; symbol?: string };
export const DEMO_REPLAY: ReplayConfig = { startDay: DEMO_DAYS[0], level: 128, source: "demo" };

// Replay fills an empty viewport before it scrolls. A half-slot gutter on
// each edge keeps the outer candles and their signal markers in view.
export function replayTimeWindow(committedBars: number, slots: number) {
  const right = Math.max(committedBars, slots) - 0.5;
  return { xMin: right - slots, xMax: right };
}

export type ReplaySnapshot = {
  rows: readonly DailyCandle[];
  readings: StudyReadings;
  alerts: readonly { key: string; day: string; bar: number; message: string }[];
  ended: boolean;
};

type Consume = (event: CandleEvent, validate: (emissions: RunnerEmissions) => void) => Promise<void>;

// Both replay modes share the same single-flight/abort/failure lifecycle.
function replaySequence<T extends { ended: boolean }>(signal: AbortSignal, prepare: (previous?: T) => Promise<T | undefined>) {
  let committed: T | undefined;
  let busy = false;
  let failed = false;
  async function advance(initial: boolean) {
    if (busy || failed || signal.aborted || committed?.ended || (initial ? committed : !committed)) return;
    busy = true;
    try {
      const next = await prepare(committed);
      if (signal.aborted) return;
      if (!next) throw new Error("Replay did not receive a completed study update.");
      return (committed = next);
    } catch (error) {
      if (signal.aborted) return;
      failed = true;
      throw error;
    } finally { busy = false; }
  }
  return { start: () => advance(true), step: () => advance(false) };
}

// A fresh mount owns the worker, renderer and replay run. Reset aborts that
// mount and starts a new one; no emissions can carry across runs.
export function createReplay(rows: readonly DailyCandle[], signal: AbortSignal, consume: Consume, config = DEMO_REPLAY) {
  return replaySequence<ReplaySnapshot>(signal, async (previous) => {
      const initial = !previous;
      const offset = previous?.rows.length ?? 0;
      const seed = initial ? rows.findIndex(({ day }) => day === config.startDay) : -1;
      if (initial) {
        if (!Number.isFinite(config.level) || config.level <= 0) throw new Error("Replay requires a positive price level.");
        if (config.source === "demo" && (seed < 0 || !DEMO_DAYS.every((day, i) => rows[seed + i]?.day === day))) {
          throw new Error("Replay requires the demo sequence from April 20–23, 2025.");
        }
        if (seed < 0 || seed === rows.length - 1) throw new Error("Start on an available session with a later bar to reveal.");
        if (config.source === "demo" && seed + 1 < DEMO_WARMUP_BARS) {
          throw new Error(`Replay requires ${DEMO_WARMUP_BARS} warm-up bars through the starting session.`);
        }
      }
      const added = rows.slice(offset, initial ? seed + 1 : offset + 1);
      const event: CandleEvent = initial ? historyFrom(added) : { kind: "close", bar: barFrom(added[0]) };
      let next: ReplaySnapshot | undefined;
      await consume(event, (emissions) => {
        if (signal.aborted) return;
        if (emissions.diagnostics.length) throw new Error("Chartlang returned diagnostics during replay.");
        const readings = readStudy(emissions, added, offset);
        if (previous) {
          for (const title of STUDY_TITLES) readings[title] = previous.readings[title].concat(readings[title]);
        }
        const alerts = new Map(previous?.alerts.map((alert) => [alert.key, alert]));
        if (event.kind === "close") {
          for (const alert of emissions.alerts) {
            if (alert.time !== event.bar.time || alert.bar !== offset) continue;
            const key = `${alert.slotId}:${alert.time}`;
            if (!alerts.has(key)) alerts.set(key, { key, day: added[0].day, bar: alert.bar, message: alert.message });
          }
        }
        next = {
          rows: [...(previous?.rows ?? []), ...added],
          readings,
          alerts: [...alerts.values()],
          ended: offset + added.length === rows.length,
        };
      });
      return next;
  });
}

export type CaseReplaySnapshot = {
  rows: readonly ScreenRow[]; plots: Readonly<Record<string, (number | null)[]>>;
  signal: ScreenEvent | null; signalIndex: number | null; ended: boolean;
};

export function createCaseReplay(payload: CasePayload, context: ScreenContext, signal: AbortSignal, consume: Consume) {
  const { config, signal: expected, data, forwardData, simulation } = payload;
  const sessions = [...data.sessions, ...(forwardData?.sessions ?? [])];
  const rows = [...data.bars, ...(forwardData?.bars ?? [])].map((row, i) => {
    if (!isFinal(row)) fail("case-replay-missing-confirmed-bar");
    return screenRow(row, sessions[i]);
  });
  const dIndex = rows.findIndex(row => row.day === expected.day);
  if (dIndex <= 0 || rows.at(-1)?.day !== (simulation.h ?? expected.day)) fail("invalid-case-replay-cutoff");
  const forwardEvents = new Map(simulation.forward?.events.map(event => [event.day, event]));
  return replaySequence<CaseReplaySnapshot>(signal, async (previous) => {
    const offset = previous?.rows.length ?? 0;
    const added = previous ? rows.slice(offset, offset + 1) : rows.slice(0, dIndex);
    const event = previous ? screenClose(added[0]) : screenHistory(added);
    let next: CaseReplaySnapshot | undefined;
    await consume(event, emissions => {
      if (signal.aborted) return;
      ensureClean(emissions);
      let hit = previous?.signal ?? null;
      if (previous) {
        const day = added[0].day;
        const activeContext = forwardData && day > expected.day ? { ...context, datasetId: forwardData.datasetId } : context;
        const step = normalizeScreenStep(activeContext, rows, offset, emissions);
        const stored = day === expected.day ? expected : forwardEvents.get(day);
        if (canonicalJson(step.events) !== canonicalJson(stored ? [stored] : [])) fail("case-replay-signal-mismatch");
        if (day === expected.day) hit = step.events[0];
      }
      const times = new Map(added.map((row, i) => [Date.parse(row.day), i]));
      const plots: Record<string, (number | null)[]> = {};
      for (const title of ruleOverlay(config)) {
        const values = Array<number | null>(added.length).fill(null);
        const seen = new Set<number>();
        for (const plot of emissions.plots.filter(plot => plot.title === title)) {
          const slot = times.get(plot.time);
          if (plot.xShift !== undefined && plot.xShift !== 0 || slot === undefined || plot.bar !== slot + offset || seen.has(slot)) fail("case-replay-plot-mismatch");
          seen.add(slot);
          values[slot] = plot.value !== null && Number.isFinite(plot.value) ? plot.value : null;
        }
        if (seen.size !== added.length) fail("case-replay-missing-overlay");
        plots[title] = (previous?.plots[title] ?? []).concat(values);
      }
      if (hit && offset === dIndex) {
        const rsi = config.template.family === 4;
        if (plots[rsi ? "RSI 14" : "Rule level"][dIndex] !== (rsi ? hit.evidence.value : hit.evidence.level)) fail("case-replay-overlay-mismatch");
      }
      next = { rows: [...(previous?.rows ?? []), ...added], plots, signal: hit, signalIndex: hit ? dIndex : null,
        ended: offset + added.length === rows.length };
    });
    return next;
  });
}
