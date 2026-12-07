import type { CandleEvent, RunnerEmissions } from "@invinite-org/chartlang-adapter-kit";
import type { DailyClose } from "./candle-fixture.ts";

export const STUDY_TITLES = ["Close", "Fast EMA", "EMA 50", "RSI 14"] as const;
export type StudyTitle = (typeof STUDY_TITLES)[number];
export type StudyReadings = Record<StudyTitle, (number | null)[]>;
export const FAST_LENGTHS = [10, 20, 30] as const;
export type FastLength = (typeof FAST_LENGTHS)[number];
export const DEFAULT_FAST_LENGTH: FastLength = 20;

// Only the Chartlang bar wire requires OHLCV. No synthesized field is rendered or measured.
export function barFrom({ day, close }: DailyClose) {
  return { time: Date.parse(`${day}T00:00:00.000Z`), open: close, high: close, low: close, close, volume: 0 };
}

export function historyFrom(rows: readonly DailyClose[]): CandleEvent {
  return { kind: "history", bars: rows.map(barFrom) };
}

export function readStudy(emissions: RunnerEmissions, rows: readonly DailyClose[], offset = 0): StudyReadings {
  const readings: StudyReadings = { Close: [], "Fast EMA": [], "EMA 50": [], "RSI 14": [] };
  const days = new Map(rows.map(({ day }, index) => [Date.parse(`${day}T00:00:00.000Z`), index]));
  for (const plot of emissions.plots) {
    if (plot.xShift !== undefined && plot.xShift !== 0) {
      throw new Error("Shifted plots cannot use this Lab chart’s shared day axis.");
    }
    const title = STUDY_TITLES.find((candidate) => candidate === plot.title);
    if (title === undefined) continue;
    const index = days.get(plot.time);
    if (index === undefined || index + offset !== plot.bar) throw new Error("Study output did not match the daily series.");
    readings[title][index] = plot.value;
  }
  for (const title of STUDY_TITLES) {
    if (readings[title].length !== rows.length || rows.some((_, index) => !(index in readings[title]))) {
      throw new Error(`Chartlang did not return every observation for ${title}.`);
    }
  }
  return readings;
}
