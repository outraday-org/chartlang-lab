import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchMassiveDaily, fetchMassiveUniverse, massiveSource, rankMassiveUniverse } from "../scripts/massive-feed.mjs";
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
