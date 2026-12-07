import type { CandleEvent, RunnerEmissions } from "@invinite-org/chartlang-adapter-kit";
import type { DailyClose } from "./candle-fixture.ts";
import { barFrom, historyFrom, readStudy, STUDY_TITLES, type StudyReadings } from "./study.ts";

const DEMO_DAYS = ["2025-04-20", "2025-04-21", "2025-04-22", "2025-04-23"];
const WARMUP_BARS = 50; // The longest lookback in the trend/momentum study.

export type ReplaySnapshot = {
  rows: readonly DailyClose[];
  readings: StudyReadings;
  alerts: readonly { key: string; day: string; message: string }[];
  ended: boolean;
};

type Consume = (event: CandleEvent, validate: (emissions: RunnerEmissions) => void) => Promise<void>;

// A fresh mount owns the worker, renderer and replay run. Reset aborts that
// mount and starts a new one; no emissions can carry across runs.
export function createReplay(rows: readonly DailyClose[], signal: AbortSignal, consume: Consume) {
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
      const seed = initial ? rows.findIndex(({ day }) => day === DEMO_DAYS[0]) : -1;
      if (initial && (seed < 0 || !DEMO_DAYS.every((day, i) => rows[seed + i]?.day === day))) {
        throw new Error("Replay requires the demo sequence from April 20–23, 2025.");
      }
      if (initial && seed + 1 < WARMUP_BARS) {
        throw new Error(`Replay requires ${WARMUP_BARS} warm-up bars through April 20, 2025.`);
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
            if (!alerts.has(key)) alerts.set(key, { key, day: added[0].day, message: alert.message });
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
