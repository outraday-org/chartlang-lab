import { strict as assert } from "node:assert";
import { test } from "node:test";
import { normalizeDailyCandles, SYNTHETIC_DAILY_CANDLES } from "./daily-ohlc.ts";
import { historyFrom } from "./study.ts";

const sample = { date: "2025-03-07", open: 100, high: 110, low: 95, close: 105, adjusted_close: 80, volume: 420 };

test("the EOD import preserves the full original OHLC and does not use adjusted close or fill gaps", () => {
  const rows = normalizeDailyCandles([sample, { ...sample, date: "2025-03-10", close: 101 }]);
  const event = historyFrom(rows);
  assert.equal(event.kind, "history");
  assert.deepEqual(event.bars[0], { time: Date.UTC(2025, 2, 7), open: 100, high: 110, low: 95, close: 105, volume: 420 });
  assert.equal(event.bars[1].time, Date.UTC(2025, 2, 10));
  assert.equal(event.bars.length, 2);
});

test("rejects malformed, unordered, duplicate, or inconsistent candles", () => {
  assert.throws(() => normalizeDailyCandles([]), /1–2,000/);
  for (const invalid of [{ ...sample, high: 102 }, { ...sample, low: 104 }, { ...sample, open: NaN }, { ...sample, volume: -1 }, { ...sample, date: "2025-02-31" }]) {
    assert.throws(() => normalizeDailyCandles([invalid]));
  }
  assert.throws(() => normalizeDailyCandles([sample, sample]), /unique and ascending/);
  assert.throws(() => normalizeDailyCandles([sample, { ...sample, date: "2025-03-06" }]), /unique and ascending/);
});

test("the synthetic candles have wicks and both directions", () => {
  const rows = normalizeDailyCandles(SYNTHETIC_DAILY_CANDLES);
  assert.ok(rows.every(row => row.high > Math.max(row.open, row.close) && row.low < Math.min(row.open, row.close)));
  assert.ok(rows.some(row => row.close > row.open));
  assert.ok(rows.some(row => row.close < row.open));
});
