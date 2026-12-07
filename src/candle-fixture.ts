export type DailyClose = Readonly<{ day: string; close: number }>;

export class DailyCloseSeriesError extends Error {
  readonly kind: "empty" | "invalid";

  constructor(kind: "empty" | "invalid", message: string) {
    super(message);
    this.name = "DailyCloseSeriesError";
    this.kind = kind;
  }
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export function isDayKey(day: unknown): day is string {
  if (typeof day !== "string" || !DAY_KEY.test(day)) return false;
  const epoch = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(epoch) && new Date(epoch).toISOString().slice(0, 10) === day;
}

/** Validate an ascending series without sorting it or accepting local/instant timestamps. */
export function normalizeDailyCloses(input: unknown): DailyClose[] {
  if (!Array.isArray(input)) {
    throw new DailyCloseSeriesError("invalid", "Expected a daily close series.");
  }
  if (input.length === 0) {
    throw new DailyCloseSeriesError("empty", "No daily closes to display.");
  }

  const normalized: DailyClose[] = [];
  let previousDay = "";
  for (const [index, raw] of input.entries()) {
    const row: unknown = raw;
    if (typeof row !== "object" || row === null || !("day" in row) || !("close" in row)) {
      throw new DailyCloseSeriesError("invalid", `Invalid daily close at row ${index + 1}.`);
    }
    const { day, close } = row;
    if (typeof day !== "string" || !DAY_KEY.test(day)) {
      throw new DailyCloseSeriesError("invalid", `Expected a UTC YYYY-MM-DD day at row ${index + 1}.`);
    }
    if (!isDayKey(day)) {
      throw new DailyCloseSeriesError("invalid", `Invalid calendar day at row ${index + 1}.`);
    }
    if (day <= previousDay) {
      throw new DailyCloseSeriesError("invalid", `Days must be unique and ascending (row ${index + 1}).`);
    }
    if (typeof close !== "number" || !Number.isFinite(close)) {
      throw new DailyCloseSeriesError("invalid", `Expected a finite close at row ${index + 1}.`);
    }
    normalized.push({ day, close });
    previousDay = day;
  }
  return normalized;
}

// One value per UTC calendar day, including weekends. This is a simulation, not
// exchange data: the long rise and late pullback let trend and momentum disagree.
const CLOSES = [
  100.0, 100.5, 100.1, 100.8, 101.2, 101.0, 100.6, 100.9, 101.6, 102.1,
  101.7, 101.4, 101.9, 102.8, 103.4, 103.0, 102.5, 102.9, 103.6, 104.0,
  103.6, 104.1, 104.6, 104.1, 103.8, 104.3, 104.9, 105.4, 105.0, 104.7,
  105.3, 106.0, 105.6, 105.1, 105.7, 106.3, 106.7, 106.4, 107.0, 107.4,
  106.8, 107.2, 107.9, 108.1, 107.7, 108.3, 108.9, 108.7, 108.4, 109.2,
  109.7, 110.1, 109.8, 109.4, 110.2, 110.6, 111.0, 110.7, 111.4, 112.1,
  111.7, 112.2, 112.9, 112.6, 112.4, 113.0, 113.8, 114.2, 113.7, 114.3,
  115.1, 114.8, 115.3, 116.1, 116.4, 116.0, 116.7, 117.4, 117.1, 116.7,
  117.5, 118.2, 118.6, 118.1, 118.9, 119.5, 119.1, 119.8, 120.5, 121.1,
  120.8, 121.6, 122.2, 121.8, 122.7, 123.1, 122.8, 123.7, 124.3, 123.9,
  124.8, 125.4, 125.8, 125.2, 126.0, 126.6, 127.5, 127.2, 128.1, 128.8,
  128.4, 127.2, 126.5, 125.1, 124.6, 123.3, 122.6, 123.0, 122.2, 122.9,
  123.8, 123.4, 124.2, 125.1, 124.7, 125.3, 126.0, 126.8, 126.5, 127.1,
  127.8, 128.4, 128.0, 128.9, 129.5, 129.1, 129.7, 130.4, 130.0, 130.8,
];
const FIRST_DAY_EPOCH = Date.UTC(2025, 0, 1);

export const SYNTHETIC_DAILY_CLOSES: readonly DailyClose[] = CLOSES.map((close, index) => ({
  day: new Date(FIRST_DAY_EPOCH + index * DAY_MS).toISOString().slice(0, 10),
  close,
}));
