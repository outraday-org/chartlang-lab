import { exchangeDay, freezeDailySnapshot, normalizeManifest, type DailyBar } from "./daily-data.ts";

export const FIXTURE_DAY = "2026-04-22";
const FROM = "2024-01-02", THROUGH = "2026-05-08";
// Explicit teaching-calendar coverage. This is not a licensed or live exchange calendar.
const closed = new Set(`2024-01-15 2024-02-19 2024-03-29 2024-05-27 2024-06-19 2024-07-04 2024-09-02 2024-11-28 2024-12-25
2025-01-01 2025-01-09 2025-01-20 2025-02-17 2025-04-18 2025-05-26 2025-06-19 2025-07-04 2025-09-01 2025-11-27 2025-12-25
2026-01-01 2026-01-19 2026-02-16 2026-04-03`.split(/\s+/));
const early = new Set("2024-07-03 2024-11-29 2024-12-24 2025-07-03 2025-11-28 2025-12-24".split(" "));
const hourInNY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" });
const sessions = [];
for (let time = Date.parse(FROM); time <= Date.parse(THROUGH); time += 86_400_000) {
  const date = new Date(time);
  const day = date.toISOString().slice(0, 10);
  if (date.getUTCDay() === 0 || date.getUTCDay() === 6 || closed.has(day)) continue;
  const localHour = early.has(day) ? 13 : 16;
  const closeAt = [localHour + 4, localHour + 5].map(hour => `${day}T${hour}:00:00.000Z`)
    .find(utc => exchangeDay(utc) === day && Number(hourInNY.format(new Date(utc))) === localHour)!;
  const openAt = `${day}T${9 + Number(closeAt.slice(11, 13)) - localHour}:30:00.000Z`;
  sessions.push({ day, openAt, closeAt });
}

export function scannerFixture(session = FIXTURE_DAY) {
  const end = sessions.findIndex(s => s.day === session);
  const golden = sessions.findIndex(s => s.day === FIXTURE_DAY);
  if (end < 0) throw new Error("not-a-session");
  const cutoff = new Date(Date.parse(sessions[end].closeAt) + 60 * 60_000).toISOString();
  const at = "2024-01-01T00:00:00.000Z";
  const manifest = normalizeManifest({ schema: 1,
    source: { provider: "chartlang-lab", dataset: "lab-equity-sim", revision: "v1", kind: "synthetic", attribution: "Chartlang Lab synthetic fixture" },
    calendar: { revision: "lab-calendar-v1", authority: "lab-simulation", from: FROM, through: THROUGH, timeZone: "America/New_York", availableAt: at, sessions },
    request: { session, cutoff, from: sessions[0].day, mode: "historical" },
    basis: { currency: "USD", prices: "split-only", volume: "split-adjusted-shares", dividends: "excluded", adjustedAsOf: at,
      corporateActions: "supported", policy: "fictional-no-corporate-actions" },
    universe: { revision: "lab-universe-v1", effectiveSession: session, availableAt: at,
      members: ["A", "B"].map((suffix, index) => ({ issuerId: `lab-issuer-${suffix}`, listingId: `lab-listing-${suffix}`, symbol: `LAB-SIM-${suffix}`,
        exchange: "LAB-SIM", kind: "common", usListed: true, primary: true, issuerCapUsd: (2 - index) * 1e9, availableAt: at })) } });
  const series = manifest.universe.members.map(({ listingId }, index) => ({ listingId, basis: manifest.basis, revision: "v1",
    bars: sessions.slice(0, end + 1).map(({ day, closeAt }, i): DailyBar => {
      let ohlc = index === 0 ? { open: 99, high: 100, low: 98, close: 99, volume: 1_000_000 }
        : { open: 48, high: 49, low: 47, close: 48, volume: 700_000 };
      if (index === 0 && i === golden) ohlc = { open: 99.5, high: 104, low: 99, close: 103, volume: 1_800_000 };
      if (index === 0 && i > golden) ohlc = { open: 103, high: 104, low: 102, close: 103, volume: 1_000_000 };
      return { day, ...ohlc, state: "final", availableAt: new Date(Date.parse(closeAt) + 30 * 60_000).toISOString(), revision: "v1" };
    }) }));
  return { manifest, series };
}

export function fixtureSnapshot(session = FIXTURE_DAY) {
  const { manifest, series } = scannerFixture(session);
  return freezeDailySnapshot(manifest, id => series.find(s => s.listingId === id) ?? null);
}
