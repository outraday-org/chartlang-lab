import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DailyCloseSeriesError,
  normalizeDailyCloses,
  SYNTHETIC_DAILY_CLOSES,
} from "./candle-fixture.ts";

const DAY_MS = 86_400_000;

function assertSeriesError(input: unknown, kind: DailyCloseSeriesError["kind"]) {
  assert.throws(
    () => normalizeDailyCloses(input),
    (error: unknown) => error instanceof DailyCloseSeriesError && error.kind === kind,
  );
}

test("the synthetic fixture has 140 daily closes, with pre-roll before its late pullback", () => {
  const rows = normalizeDailyCloses(SYNTHETIC_DAILY_CLOSES);
  assert.deepEqual(rows, SYNTHETIC_DAILY_CLOSES);
  assert.equal(rows.length, 140);
  assert.deepEqual(rows[0], { day: "2025-01-01", close: 100 });
  assert.deepEqual(rows[109], { day: "2025-04-20", close: 128.8 });
  assert.deepEqual(rows[118], { day: "2025-04-29", close: 122.2 });
  assert.deepEqual(rows.at(-1), { day: "2025-05-20", close: 130.8 });
  assert.deepEqual(
    rows.map(({ day }) => Date.parse(`${day}T00:00:00.000Z`)),
    Array.from({ length: 140 }, (_, index) => Date.UTC(2025, 0, 1) + index * DAY_MS),
  );
});

test("normalization preserves UTC days, drops non-close data and does not fill gaps", () => {
  const input = [
    { day: "2024-02-29", close: 100, volume: 1000 },
    { day: "2024-03-10", close: 101 },
    { day: "2024-03-11", close: 102 },
  ];
  assert.deepEqual(normalizeDailyCloses(input), [
    { day: "2024-02-29", close: 100 },
    { day: "2024-03-10", close: 101 },
    { day: "2024-03-11", close: 102 },
  ]);
});

test("empty input has a distinct error from malformed input", () => {
  assertSeriesError([], "empty");
  for (const input of [null, {}, "2024-02-29", [null], [{}], [{ day: "2024-02-29" }]]) {
    assertSeriesError(input, "invalid");
  }
});

test("rejects ambiguous timestamps, impossible dates, duplicates, and descending days", () => {
  for (const day of [
    "2025-2-03",
    "2025-02-03\n",
    "2025-02-03T00:00:00-05:00",
    "2025-02-29",
    "2024-04-31",
    "2024-13-01",
    "2024-01-00",
    20240229,
  ]) {
    assertSeriesError([{ day, close: 100 }], "invalid");
  }
  const earlier = { day: "2024-02-29", close: 100 };
  const later = { day: "2024-03-01", close: 101 };
  assertSeriesError([earlier, { ...earlier, close: 102 }], "invalid");
  assertSeriesError([later, earlier], "invalid");
});

test("rejects non-finite or non-number closes instead of coercing or inventing values", () => {
  for (const close of [NaN, Infinity, -Infinity, "100", null, undefined]) {
    assertSeriesError([{ day: "2024-02-29", close }], "invalid");
  }
});
