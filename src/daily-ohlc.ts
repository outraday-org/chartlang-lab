import { normalizeDailyCloses, SYNTHETIC_DAILY_CLOSES, type DailyClose } from "./candle-fixture.ts";

export type DailyCandle = DailyClose & Readonly<{ open: number; high: number; low: number; volume: number }>;
export const MAX_IMPORT_BYTES = 1_000_000;

export function validOhlc(open: unknown, high: unknown, low: unknown, close: unknown): boolean {
  return typeof open === "number" && typeof high === "number" && typeof low === "number" && typeof close === "number" &&
    [open, high, low, close].every(price => Number.isFinite(price) && price > 0) &&
    low <= Math.min(open, close) && high >= Math.max(open, close);
}

/** EODHD-shaped JSON or Lab day keys. Price fields stay on the same supplied basis. */
export function normalizeDailyCandles(input: unknown): DailyCandle[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > 2000) {
    throw new Error("Expected 1–2,000 daily candle rows.");
  }
  const candles = input.map((row: unknown, index) => {
    const line = index + 1;
    if (typeof row !== "object" || row === null || !("open" in row) || !("high" in row) || !("low" in row) || !("close" in row)) {
      throw new Error(`Missing OHLC values at row ${line}.`);
    }
    const { open, high, low, close } = row;
    const day = "day" in row ? row.day : "date" in row ? row.date : undefined;
    const volume = "volume" in row ? row.volume : 0;
    if (!validOhlc(open, high, low, close)) {
      throw new Error(`Invalid OHLC values at row ${line}.`);
    }
    if (typeof volume !== "number" || !Number.isFinite(volume) || volume < 0) throw new Error(`Invalid volume at row ${line}.`);
    return { day, open: open as number, high: high as number, low: low as number, close: close as number, volume };
  });
  const days = normalizeDailyCloses(candles);
  return candles.map((row, index) => ({ ...row, day: days[index].day }));
}

// The demo's existing closing prices stay unchanged. These opens and wicks are invented.
export const SYNTHETIC_DAILY_CANDLES: readonly DailyCandle[] = SYNTHETIC_DAILY_CLOSES.map(({ day, close }, index) => {
  const previous = SYNTHETIC_DAILY_CLOSES[index - 1]?.close ?? close;
  const open = Number((previous + ((index % 7) - 3) * .11).toFixed(2));
  return { day, open, high: Number((Math.max(open, close) + .25 + (index % 9) * .05).toFixed(2)),
    low: Number((Math.min(open, close) - .23 - (index % 5) * .08).toFixed(2)), close, volume: 0 };
});
