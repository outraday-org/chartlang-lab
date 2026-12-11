import { setTimeout as wait } from "node:timers/promises";
import { byteOrder, exchangeDay, fail, identifier, normalizeCalendar, normalizeManifest, selectUniverse, TOP_ISSUERS } from "../src/daily-data.ts";
import { isDayKey } from "../src/candle-fixture.ts";
import { MODEL_V1 } from "../src/backtest.ts";
import { CATALOG, resolveConfig } from "../src/signal-catalog.ts";
import { screenWarmupRows } from "../src/signal-evaluation.ts";

export const massiveProvenance = Object.freeze({ provider: "massive", dataset: "us-stocks-daily-adjusted",
  revision: "adapter-v1", kind: "real", attribution: "Massive" });
const historyLength = MODEL_V1.evaluationSessions + Math.max(...CATALOG.map(template => screenWarmupRows(resolveConfig(template.id))));
const massiveOrigin = "https://api.massive.com";
const aggregateBytes = 512 * 1024;

async function massiveJson(url, { key, signal, fetchImpl = fetch, maxBytes = aggregateBytes }) {
  let response;
  try {
    response = await fetchImpl(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), redirect: "error",
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } });
  } catch { fail("massive-transport-error"); }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    fail(`massive-http-${response.status}`);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) { await reader.cancel(); fail("massive-response-limit"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { fail("massive-invalid-json"); }
}

export async function fetchMassiveDaily({ symbol, from, through, key, signal, fetchImpl }) {
  const url = new URL(`/v2/aggs/ticker/${encodeURIComponent(symbol)}/range/1/day/${from}/${through}`, massiveOrigin);
  url.search = "adjusted=true&sort=asc&limit=5000";
  const body = await massiveJson(url, { key, signal, fetchImpl });
  if (!body || body.status !== "OK" || body.ticker !== symbol || body.adjusted !== true || body.next_url || !Number.isInteger(body.resultsCount) ||
    (body.resultsCount > 0 && !Array.isArray(body.results)) || (body.results ?? []).length !== body.resultsCount) fail("massive-invalid-aggregate-response");
  return (body.results ?? []).map(row => {
    if (!Number.isSafeInteger(row?.t)) fail("massive-invalid-bar-timestamp");
    return { day: exchangeDay(row.t), open: row.o, high: row.h, low: row.l, close: row.c, volume: row.v ?? null };
  });
}

const groupedBytes = 5 * 1024 * 1024;
const previousDate = day => new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);

async function groupedBars(day, options) {
  const url = new URL(`/v2/aggs/grouped/locale/us/market/stocks/${day}`, massiveOrigin);
  url.search = "adjusted=true";
  const body = await massiveJson(url, { ...options, maxBytes: groupedBytes });
  if (body?.status !== "OK" || body.adjusted !== true || body.next_url || !Number.isInteger(body.resultsCount) ||
    (body.resultsCount > 0 && !Array.isArray(body.results)) || (body.results ?? []).length !== body.resultsCount) fail("massive-invalid-grouped-response");
  const bars = new Map();
  for (const row of body.results ?? []) {
    const symbol = identifier(row?.T);
    if (bars.has(symbol)) fail("massive-ambiguous-grouped-ticker");
    bars.set(symbol, row);
  }
  return bars;
}

const matchesGrouped = (bar, witness) => witness && bar.open === witness.o && bar.high === witness.h &&
  bar.low === witness.l && bar.close === witness.c && Number.isFinite(bar.volume) && bar.volume === witness.v;

// Each shifted row costs one dated grouped read, so a longer run fails closed.
const maxShiftedSessions = 10;

export function massiveSessionReconciler(days, options) {
  const allowed = new Set(days);
  const witnesses = new Map();
  const witness = (day) => {
    if (!witnesses.has(day)) witnesses.set(day, groupedBars(day, options));
    return witnesses.get(day);
  };
  return async (symbol, bars) => {
    if (bars.every(bar => allowed.has(bar.day))) return bars;
    // Observed since the Dec 7 session: every range timestamp from there on maps
    // to the previous NY date, starting on a closed day. Never infer a session
    // from that offset alone: the independent dated grouped route must uniquely
    // identify every complete OHLCV row.
    const start = bars.findIndex(bar => !allowed.has(bar.day));
    const prefix = bars.slice(0, start);
    const suffix = bars.slice(start);
    const expected = days.slice(-suffix.length);
    if (suffix.length < 2 || suffix.length > maxShiftedSessions || expected.length !== suffix.length ||
      suffix.some((bar, i) => bar.day !== previousDate(expected[i])) ||
      prefix.some(bar => bar.day >= expected[0])) fail("massive-unexpected-range-session");
    const [closed, ...dated] = await Promise.all([witness(suffix[0].day), ...expected.map(witness)]);
    if (closed.size !== 0) fail("massive-off-calendar-grouped-session");
    const match = dated.map(rows => rows.get(symbol));
    if (suffix.some((bar, i) => match.some((row, j) => Boolean(matchesGrouped(bar, row)) !== (i === j)))) fail("massive-unverified-range-session");
    return [...prefix, ...suffix.map((bar, i) => ({ ...bar, day: expected[i] }))];
  };
}

const listingPath = "/v3/reference/tickers";
const ratiosPath = "/stocks/financials/v1/ratios";

async function massivePages(path, params, options) {
  let url = new URL(path, massiveOrigin);
  url.search = new URLSearchParams({ ...params, limit: "1000" }).toString();
  const rows = [];
  const cursors = new Set();
  for (let page = 0; page < 25; page += 1) {
    if (page) await wait(250, undefined, { signal: options.signal });
    const body = await massiveJson(url, { ...options, maxBytes: 2 * 1024 * 1024 });
    if (body?.status !== "OK" || !Array.isArray(body.results) || body.results.length > 1000) fail("massive-invalid-universe-page");
    rows.push(...body.results);
    if (!body.next_url) return rows;
    try { url = new URL(body.next_url); } catch { fail("massive-invalid-universe-cursor"); }
    if (url.origin !== massiveOrigin || url.pathname !== path || url.username || url.password || url.hash) fail("massive-invalid-universe-cursor");
    url.searchParams.delete("apiKey");
    const cursor = url.searchParams.get("cursor");
    if (!cursor || cursors.has(cursor)) fail("massive-invalid-universe-cursor");
    cursors.add(cursor);
  }
  fail("massive-universe-page-limit");
}

export function rankMassiveUniverse(listings, ratios, exchangeMics, session, availableAt) {
  const bySymbol = new Map();
  const eligibleIssuers = new Set();
  for (const row of listings) {
    if (row?.active !== true || row.type !== "CS" || row.market !== "stocks" || row.locale !== "us" || row.currency_name !== "usd" ||
      typeof row.cik !== "string" || !/^\d{10}$/.test(row.cik) || !exchangeMics.has(row.primary_exchange)) continue;
    const symbol = identifier(row.ticker);
    if (bySymbol.has(symbol)) fail("massive-universe-duplicate-listing");
    bySymbol.set(symbol, row);
    eligibleIssuers.add(row.cik);
  }
  const byIssuer = new Map();
  for (const row of ratios) {
    if (row?.date !== session || !Number.isFinite(row.market_cap) || row.market_cap <= 0) continue;
    const listing = bySymbol.get(row.ticker);
    if (!listing || listing.cik !== row.cik) continue;
    const current = byIssuer.get(listing.cik);
    if (current && (current.issuerCapUsd > row.market_cap || current.issuerCapUsd === row.market_cap && byteOrder(current.symbol, row.ticker) <= 0)) continue;
    // Ratios use listing prices, so the same CIK can have different estimates.
    // Designate the largest reported class, never sum estimates across classes.
    byIssuer.set(listing.cik, { issuerId: listing.cik, listingId: row.ticker, symbol: row.ticker,
      exchange: listing.primary_exchange, kind: "common", usListed: true, primary: true, issuerCapUsd: row.market_cap, availableAt });
  }
  const members = [...byIssuer.values()].sort((a, b) => b.issuerCapUsd - a.issuerCapUsd || byteOrder(a.issuerId, b.issuerId));
  return { universe: { revision: `massive-cap-v1-${session}`, effectiveSession: session, availableAt, members },
    eligibleIssuers: eligibleIssuers.size, rankedIssuers: members.length };
}

export async function fetchMassiveUniverse({ session, key, signal, fetchImpl, now = Date.now }) {
  if (!isDayKey(session)) fail("invalid-session-date");
  const options = { key, signal, fetchImpl };
  const ratios = await massivePages(ratiosPath, { "market_cap.gt": "0", sort: "market_cap.desc,ticker.asc" }, options);
  if (!ratios.some(row => row?.date === session)) fail("massive-market-cap-date-unavailable");
  await wait(250, undefined, { signal });
  const listings = await massivePages(listingPath, { market: "stocks", locale: "us", active: "true", type: "CS", date: session }, options);
  await wait(250, undefined, { signal });
  const exchanges = await massiveJson(new URL("/v3/reference/exchanges?asset_class=stocks&locale=us", massiveOrigin), options);
  if (exchanges?.status !== "OK" || !Array.isArray(exchanges.results)) fail("massive-invalid-exchange-reference");
  const mics = new Set(exchanges.results.filter(row => row?.type === "exchange" && typeof row.mic === "string").map(row => row.mic));
  if (!mics.size) fail("massive-invalid-exchange-reference");
  const result = rankMassiveUniverse(listings, ratios, mics, session, new Date(now()).toISOString());
  if (result.rankedIssuers < TOP_ISSUERS) fail("massive-top500-universe-incomplete");
  return result;
}

// The calendar is independent. A supplied point-in-time universe can override
// the provider ranking; either way, never backdate the observation.
export function massiveSource(input, { key, now = Date.now, fetchImpl } = {}) {
  if (!key || !/^[A-Za-z0-9_-]+$/.test(key)) fail("massive-api-key-required");
  let series;
  return {
    async manifest({ signal }) {
      const started = new Date(now()).toISOString();
      const before = exchangeDay(started);
      if (!input || input.schema !== 1 || typeof input.session !== "string") fail("massive-session-input-required");
      const calendar = normalizeCalendar(input.calendar);
      const prior = calendar.sessions.filter(row => row.day < before);
      if (input.session !== prior.at(-1)?.day || calendar.through < before) fail("massive-use-latest-prior-ny-session");
      const from = prior.at(-historyLength)?.day;
      if (!from) fail("massive-insufficient-calendar-history");
      const universe = input.universe ?? (await fetchMassiveUniverse({ session: input.session, key, signal, fetchImpl, now })).universe;
      const makeManifest = (cutoff) => normalizeManifest({ schema: 1, source: massiveProvenance, calendar, universe,
        request: { mode: "historical", session: input.session, from, cutoff },
        basis: { currency: "USD", prices: "split-only", volume: "split-adjusted-shares", dividends: "excluded",
          adjustedAsOf: cutoff, corporateActions: "supported", policy: "massive-adjusted-v1" } });
      const selection = selectUniverse(makeManifest(new Date(now()).toISOString()));
      if (selection.issues.length || selection.ranked.length !== selection.expected) fail("massive-top500-universe-incomplete");
      const barrier = new AbortController();
      const requestSignal = AbortSignal.any([signal, barrier.signal]);
      const reconcile = massiveSessionReconciler(prior.map(row => row.day), { key, signal: requestSignal, fetchImpl });
      let offset = 0;
      let nextRequestAt = 0;
      const responses = new Map();
      try {
        await Promise.all(Array.from({ length: 4 }, async () => {
          while (!requestSignal.aborted && offset < selection.ranked.length) {
            const listing = selection.ranked[offset];
            offset += 1;
            const tick = performance.now();
            const slot = Math.max(tick, nextRequestAt);
            nextRequestAt = slot + 250;
            if (slot > tick) await wait(slot - tick, undefined, { signal: requestSignal });
            const bars = await fetchMassiveDaily({ symbol: listing.symbol, from, through: input.session, key, signal: requestSignal, fetchImpl });
            responses.set(listing.listingId, await reconcile(listing.symbol, bars));
          }
        }));
      } catch (error) { barrier.abort(); throw error; }
      signal.throwIfAborted();
      const cutoff = new Date(now()).toISOString();
      const manifest = makeManifest(cutoff);
      series = new Map(Array.from(responses, ([listingId, bars]) => [listingId, { listingId,
        revision: massiveProvenance.revision, basis: manifest.basis,
        bars: bars.map(bar => ({ ...bar, availableAt: cutoff, revision: massiveProvenance.revision, state: "final" })) }]));
      return manifest;
    },
    async bulk(listings) {
      if (!series || listings.some(listing => !series.has(listing.listingId))) fail("massive-universe-changed-during-fetch");
      return new Map(listings.map(listing => [listing.listingId, series.get(listing.listingId)]));
    }
  };
}
