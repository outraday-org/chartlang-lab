import type { CandleEvent, RunnerEmissions } from "@invinite-org/chartlang-adapter-kit";
import type { DailyCandle } from "./daily-ohlc.ts";
import { barFrom, historyFrom, readStudy, STUDY_TITLES, type StudyReadings } from "./study.ts";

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

// A fresh mount owns the worker, renderer and replay run. Reset aborts that
// mount and starts a new one; no emissions can carry across runs.
export function createReplay(rows: readonly DailyCandle[], signal: AbortSignal, consume: Consume, config = DEMO_REPLAY) {
  let committed: ReplaySnapshot | undefined;
  let busy = false;
  let failed = false;

  async function advance(initial: boolean): Promise<ReplaySnapshot | undefined> {
    if (busy || failed || signal.aborted || committed?.ended) return;
    if (initial ? committed : !committed) return;
    busy = true;
    try {
      const previous = committed;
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
