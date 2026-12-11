import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchMassiveDaily, fetchMassiveUniverse, massiveSessionReconciler, massiveSource, rankMassiveUniverse } from "../scripts/massive-feed.mjs";
import { fixtureSnapshot } from "./scanner-fixture.ts";

const sample = { symbol: "AAPL", from: "2026-04-22", through: "2026-04-22", key: "test-key", signal: new AbortController().signal };
const result = { status: "OK", ticker: "AAPL", adjusted: true, resultsCount: 1,
  results: [{ t: Date.parse("2026-04-22T04:00:00Z"), o: 102, h: 104, l: 101, c: 103, v: 100 }] };

test("Massive maps split-adjusted NY daily bars and sends the key only in the header", async () => {
  const bars = await fetchMassiveDaily({ ...sample, fetchImpl: async (target: URL, init: RequestInit) => {
    assert.equal(target.origin, "https://api.massive.com");
    assert.equal(target.pathname, "/v2/aggs/ticker/AAPL/range/1/day/2026-04-22/2026-04-22");
    assert.equal(target.searchParams.get("adjusted"), "true");
    assert.ok(!target.href.includes(sample.key));
    assert.equal(new Headers(init.headers).get("Authorization"), `Bearer ${sample.key}`);
    assert.equal(init.redirect, "error");
    return Response.json(result);
  } });
  assert.deepEqual(bars, [{ day: "2026-04-22", open: 102, high: 104, low: 101, close: 103, volume: 100 }]);
});

test("Massive refuses wrong ticker and partial responses and preserves rate-limit status", async () => {
  for (const patch of [{ ticker: "MSFT" }, { adjusted: false }, { resultsCount: 2 }, { next_url: "https://example.test/" }]) {
    await assert.rejects(fetchMassiveDaily({ ...sample, fetchImpl: async () => Response.json({ ...result, ...patch }) }), /massive-invalid-aggregate-response/);
  }
  await assert.rejects(fetchMassiveDaily({ ...sample, fetchImpl: async () => new Response(null, { status: 429 }) }), /massive-http-429/);
});

test("Massive joins dated caps to listed USD common stocks and does not sum classes", () => {
  const day = sample.through;
  const listing = (ticker: string, cik: string, patch = {}) => ({ ticker, cik, active: true, market: "stocks", locale: "us", currency_name: "usd", type: "CS", primary_exchange: "XNAS", ...patch });
  const cap = (ticker: string, cik: string, market_cap: number, date = day) => ({ ticker, cik, market_cap, date });
  const a = "0000000001", b = "0000000002", c = "0000000003", d = "0000000004", e = "0000000005";
  const input = [listing("B", b), listing("ABC.B", a), listing("ABC.A", a), listing("C", c, { type: "ADRC" }),
    listing("D", d, { primary_exchange: "OOTC" }), listing("E", e)];
  const ratios = [cap("ABC.B", a, 60), cap("ABC.A", a, 80), cap("B", b, 90), cap("C", c, 700), cap("D", d, 900),
    cap("E", e, 1000, "2026-04-21"), cap("E", d, 1000)];
  const ranked = rankMassiveUniverse(input, ratios, new Set(["XNAS"]), day, "2026-04-23T12:00:00Z");
  assert.equal(ranked.eligibleIssuers, 3);
  assert.equal(ranked.rankedIssuers, 2);
  assert.deepEqual(ranked.universe.members.map(row => [row.symbol, row.issuerCapUsd]), [["B", 90], ["ABC.A", 80]]);
});

test("Massive rejects a cross-origin pagination cursor before another credentialed call", async () => {
  let requests = 0;
  const fetchImpl = async () => {
    requests += 1;
    return Response.json({ status: "OK", results: [], next_url: "https://example.test/stocks/financials/v1/ratios?cursor=abc" });
  };
  await assert.rejects(fetchMassiveUniverse({ session: sample.through, key: sample.key, signal: sample.signal, fetchImpl }), /massive-invalid-universe-cursor/);
  assert.equal(requests, 1);
});

const recent = ["2026-12-04", "2026-12-07", "2026-12-08"];
const shifted = [
  { day: "2026-12-04", open: 100, high: 102, low: 98, close: 101, volume: 100 },
  { day: "2026-12-06", open: 103, high: 106, low: 102, close: 105, volume: 200 },
  { day: "2026-12-07", open: 108, high: 112, low: 107, close: 110, volume: 250 },
];
const grouped = (ticker: string, range: typeof shifted[number]) => ({ T: ticker, o: range.open, h: range.high, l: range.low, c: range.close, v: range.volume });
const monday = grouped("AAPL", shifted[1]);
const tuesday = grouped("AAPL", shifted[2]);
const groupedResponse = (rows: (Omit<ReturnType<typeof grouped>, "v"> & { v?: number })[]) => Response.json({ status: "OK", adjusted: true, resultsCount: rows.length, results: rows });

test("Massive verifies a conflict against date-keyed adjusted witnesses and shares the three bounded reads", async () => {
  const requests: string[] = [];
  const reconcile = massiveSessionReconciler(recent, { key: sample.key, signal: sample.signal, fetchImpl: async (target: URL, init: RequestInit) => {
    assert.equal(target.origin, "https://api.massive.com");
    assert.equal(target.search, "?adjusted=true");
    assert.equal(new Headers(init.headers).get("Authorization"), `Bearer ${sample.key}`);
    const day = target.pathname.split("/").at(-1);
    assert.ok(day);
    requests.push(day);
    if (day === "2026-12-06") return groupedResponse([]);
    return groupedResponse(day === "2026-12-07" ? [monday, { ...monday, T: "MSFT" }] : [tuesday, { ...tuesday, T: "MSFT" }]);
  } });
  const clean = shifted.map((row, i) => ({ ...row, day: recent[i] }));
  assert.equal(await reconcile("AAPL", clean), clean);
  assert.equal(requests.length, 0);
  assert.deepEqual(await Promise.all([reconcile("AAPL", shifted), reconcile("MSFT", shifted)]), [clean, clean]);
  assert.deepEqual(requests.sort(), ["2026-12-06", "2026-12-07", "2026-12-08"]);
  assert.equal(shifted[1].day, "2026-12-06");
});

test("Massive verifies every row of a shifted run that has grown past two sessions", async () => {
  const days = [...recent, "2026-12-09"];
  const run = [...shifted, { day: "2026-12-08", open: 111, high: 115, low: 109, close: 113, volume: 300 }];
  const wednesday = grouped("AAPL", run[3]);
  const byDay: Record<string, ReturnType<typeof grouped>[]> = { "2026-12-06": [], "2026-12-07": [monday], "2026-12-08": [tuesday], "2026-12-09": [wednesday] };
  const options = { key: sample.key, signal: sample.signal, fetchImpl: async (target: URL) => groupedResponse(byDay[target.pathname.split("/").at(-1) ?? ""]) };
  assert.deepEqual(await massiveSessionReconciler(days, options)("AAPL", run), run.map((row, i) => ({ ...row, day: days[i] })));
  byDay["2026-12-08"] = [{ ...tuesday, c: 1 }];
  await assert.rejects(massiveSessionReconciler(days, options)("AAPL", run), /massive-unverified-range-session/);
});

test("Massive refuses unmatched, ambiguous, or nonempty closed-day witnesses; it never drops the range row", async () => {
  const options = [
    { sunday: [monday], mon: [monday], tue: [tuesday], error: /massive-off-calendar-grouped-session/ },
    { sunday: [], mon: [monday], tue: [{ ...tuesday, v: 999 }], error: /massive-unverified-range-session/ },
    { sunday: [], mon: [monday], tue: [monday], error: /massive-unverified-range-session/ },
    { sunday: [], mon: [monday, monday], tue: [tuesday], error: /massive-ambiguous-grouped-ticker/ },
    { sunday: [], mon: [monday], tue: [], error: /massive-unverified-range-session/ },
  ];
  for (const { sunday, mon, tue, error } of options) {
    const reconcile = massiveSessionReconciler(recent, { key: sample.key, signal: sample.signal, fetchImpl: async (target: URL) => {
      const day = target.pathname.split("/").at(-1);
      return groupedResponse(day === "2026-12-06" ? sunday : day === "2026-12-07" ? mon : tue);
    } });
    await assert.rejects(reconcile("AAPL", shifted), error);
  }
  const withoutVolume = massiveSessionReconciler(recent, { key: sample.key, signal: sample.signal, fetchImpl: async (target: URL) => {
    const day = target.pathname.split("/").at(-1);
    return groupedResponse(day === "2026-12-06" ? [] : day === "2026-12-07" ? [monday] : [{ ...tuesday, v: undefined }]);
  } });
  await assert.rejects(withoutVolume("AAPL", [...shifted.slice(0, -1), { ...shifted[2], volume: null }]), /massive-unverified-range-session/);
  const noNetwork = massiveSessionReconciler(recent, { key: sample.key, signal: sample.signal, fetchImpl: async () => {
    assert.fail("An unrelated off-calendar row must not trigger fetches");
  } });
  await assert.rejects(noNetwork("AAPL", [{ ...shifted[0], day: "2026-11-29" }, ...shifted.slice(1)]), /massive-unexpected-range-session/);
});

test("Massive won't contact the provider for a same-day or underfilled universe", async () => {
  const { calendar, universe } = fixtureSnapshot();
  let requests = 0;
  const fetchImpl = async () => { requests += 1; return Response.json(result); };
  const today = Date.parse("2026-04-22T22:00:00Z");
  const same = massiveSource({ schema: 1, session: "2026-04-22", calendar, universe }, { key: sample.key, now: () => today, fetchImpl });
  await assert.rejects(same.manifest({ signal: sample.signal }), /massive-use-latest-prior-ny-session/);
  const next = massiveSource({ schema: 1, session: "2026-04-22", calendar, universe },
    { key: sample.key, now: () => today + 86_400_000, fetchImpl });
  await assert.rejects(next.manifest({ signal: sample.signal }), /massive-top500-universe-incomplete/);
  assert.equal(requests, 0);
});
