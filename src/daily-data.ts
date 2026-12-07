import { isDayKey } from "./candle-fixture.ts";
import { validOhlc } from "./daily-ohlc.ts";

export const MAX_SESSIONS = 1_000;
export const MAX_LISTINGS = 25_000;
export const TOP_ISSUERS = 500;
export const byteOrder = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const ny = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

export function exchangeDay(instant: string | number): string {
  const parts = ny.formatToParts(new Date(instant));
  return ["year", "month", "day"].map(key => parts.find(part => part.type === key)?.value).join("-");
}

export class DailyDataError extends Error {}
export function fail(reason: string): never { throw new DailyDataError(reason); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("invalid-record");
  return value as Record<string, unknown>;
}
function array(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) fail("invalid-array-size");
  return value;
}
export function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(value) ||
    value === "constructor" || value === "prototype") fail("invalid-identifier");
  return value;
}
function day(value: unknown): string {
  return isDayKey(value) ? value : fail("invalid-session-date");
}
export function instant(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value) ||
    !Number.isFinite(Date.parse(value))) fail("invalid-utc-instant");
  const canonical = new Date(value).toISOString();
  if (canonical !== (value.length === 20 ? `${value.slice(0, -1)}.000Z` : value)) fail("invalid-utc-instant");
  return canonical;
}

export type Session = { day: string; openAt: string; closeAt: string };
export type Calendar = { revision: string; authority: string; timeZone: "America/New_York"; from: string; through: string; availableAt: string; sessions: Session[] };
export function normalizeCalendar(value: unknown): Calendar {
  const c = object(value);
  const from = day(c.from);
  const through = day(c.through);
  if (c.timeZone !== "America/New_York" || from > through ||
    Date.parse(through) - Date.parse(from) > MAX_SESSIONS * 2 * 86_400_000) fail("invalid-calendar-coverage");
  let previous = "";
  const sessions = array(c.sessions, MAX_SESSIONS).map(raw => {
    const s = object(raw);
    const key = day(s.day);
    const closeAt = instant(s.closeAt);
    const openAt = instant(s.openAt);
    if (key <= previous || key < from || key > through || openAt >= closeAt || exchangeDay(openAt) !== key || exchangeDay(closeAt) !== key) fail("invalid-calendar-session");
    previous = key;
    return { day: key, openAt, closeAt };
  });
  if (!sessions.length) fail("empty-calendar");
  return { revision: identifier(c.revision), authority: identifier(c.authority), timeZone: "America/New_York", from, through,
    availableAt: instant(c.availableAt), sessions };
}

const kinds = ["common", "etf", "fund", "preferred", "adr", "otc", "other", "unknown"] as const;
type SecurityKind = typeof kinds[number];
type Listing = { issuerId: string; listingId: string; symbol: string; exchange: string; kind: SecurityKind;
  usListed: boolean | null; primary: boolean | null; issuerCapUsd: number | null; availableAt: string };
export type RankedListing = Listing & { rank: number };
export type UniverseIssue = { reason: "stale-universe" | "late-universe" | "unknown-eligibility" | "ambiguous-primary" | "underfilled-universe"; issuerId?: string };
function listings(value: unknown): Listing[] {
  const unique = new Set<string>();
  return array(value, MAX_LISTINGS).map(raw => {
    const row = object(raw);
    const listingId = identifier(row.listingId);
    if (unique.has(listingId)) fail("duplicate-listing-id");
    unique.add(listingId);
    if (!kinds.includes(row.kind as SecurityKind)) fail("invalid-security-kind");
    const flag = (v: unknown) => v === null || typeof v === "boolean" ? v : fail("invalid-membership-flag");
    const cap = row.issuerCapUsd;
    if (cap !== null && (typeof cap !== "number" || !Number.isFinite(cap) || cap <= 0)) fail("invalid-issuer-cap");
    return { issuerId: identifier(row.issuerId), listingId, symbol: identifier(row.symbol), exchange: identifier(row.exchange),
      kind: row.kind as SecurityKind, primary: flag(row.primary), usListed: flag(row.usListed), issuerCapUsd: cap as number | null,
      availableAt: instant(row.availableAt) };
  }).sort((a, b) => byteOrder(a.listingId, b.listingId));
}

export type Basis = { currency: "USD"; prices: "split-only"; volume: "split-adjusted-shares" | "as-traded-shares";
  dividends: "excluded"; adjustedAsOf: string; corporateActions: "supported"; policy: string };
function basis(value: unknown, cutoff: string): Basis {
  const row = object(value);
  const adjustedAsOf = instant(row.adjustedAsOf);
  if (row.currency !== "USD" || row.prices !== "split-only" || row.dividends !== "excluded" ||
    (row.volume !== "split-adjusted-shares" && row.volume !== "as-traded-shares") ||
    row.corporateActions !== "supported" || adjustedAsOf > cutoff) fail("unsupported-price-basis");
  return { currency: "USD", prices: "split-only", volume: row.volume, dividends: "excluded", adjustedAsOf,
    corporateActions: "supported", policy: identifier(row.policy) };
}

type Provenance = { provider: string; dataset: string; revision: string; kind: "synthetic" | "real"; attribution: string };
export type DailyManifest = { schema: 1; source: Provenance; calendar: Calendar; basis: Basis; request: { session: string; cutoff: string; from: string; mode: "historical" | "live" };
  universe: { revision: string; effectiveSession: string; availableAt: string; members: Listing[] } };
export type DailyBar = { day: string; open: number; high: number; low: number; close: number; volume: number | null;
  state: "final" | "provisional"; availableAt: string; revision: string };
export type BarSlot = DailyBar | { day: string; state: "missing" };
export type DailySeries = { listingId: string; revision: string | null; bars: BarSlot[] };
export type DailySnapshot = DailyManifest & { selection: { scope: "top-500" | "fixture"; expected: number; ranked: RankedListing[]; issues: UniverseIssue[] };
  series: DailySeries[]; status: "complete" | "partial" };

export function normalizeManifest(raw: unknown) : DailyManifest {
  const m = object(raw);
  if (m.schema !== 1) fail("unsupported-input-schema");
  const s = object(m.source);
  if (s.kind !== "synthetic" && s.kind !== "real") fail("unknown-provenance");
  if (typeof s.attribution !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N} .(),–'-]{0,119}$/u.test(s.attribution)) fail("invalid-attribution");
  const source = { provider: identifier(s.provider), dataset: identifier(s.dataset), revision: identifier(s.revision), kind: s.kind, attribution: s.attribution } as const;
  const c = normalizeCalendar(m.calendar);
  const r = object(m.request);
  const session = day(r.session);
  const from = day(r.from);
  const cutoff = instant(r.cutoff);
  const date = c.sessions.find(s => s.day === session);
  if (!date) fail("not-a-session");
  if (date.closeAt > cutoff || c.availableAt > cutoff) fail("session-not-available-at-cutoff");
  if (from > session || !c.sessions.some(s => s.day === from)) fail("invalid-history-span");
  if (r.mode !== "historical" && r.mode !== "live") fail("invalid-input-mode");
  if (r.mode === "live" && exchangeDay(cutoff) !== session) fail("live-cutoff-not-on-requested-session");
  const u = object(m.universe);
  const effectiveSession = day(u.effectiveSession);
  if (!c.sessions.some(s => s.day === effectiveSession)) fail("universe-date-not-a-session");
  return { schema: 1, source, calendar: c, basis: basis(m.basis, cutoff), request: { session, from, cutoff, mode: r.mode },
    universe: { revision: identifier(u.revision), effectiveSession, availableAt: instant(u.availableAt), members: listings(u.members) } };
}

export function selectUniverse({ calendar, request, universe, source }: DailyManifest): DailySnapshot["selection"] {
  const scope = source.kind === "synthetic" ? "fixture" : "top-500";
  const issues: UniverseIssue[] = [];
  const eligible: Listing[] = [];
  const target = calendar.sessions.findIndex(s => s.day === request.session);
  const byIssuer = new Map<string, Listing[]>();
  for (const row of universe.members) {
    const group = byIssuer.get(row.issuerId);
    if (group) group.push(row);
    else byIssuer.set(row.issuerId, [row]);
  }
  if (universe.effectiveSession !== request.session && universe.effectiveSession !== calendar.sessions[target - 1]?.day) issues.push({ reason: "stale-universe" });
  if (universe.availableAt > request.cutoff) issues.push({ reason: "late-universe" });
  if (!issues.length) for (const [issuerId, group] of [...byIssuer].sort(([a], [b]) => byteOrder(a, b))) {
    const potential = group.filter(r => r.availableAt > request.cutoff || (r.kind === "common" || r.kind === "unknown") && r.usListed !== false);
    if (!potential.length) continue;
    if (potential.some(r => r.availableAt > request.cutoff || r.usListed === null || r.primary === null || r.kind === "unknown")) {
      issues.push({ issuerId, reason: "unknown-eligibility" });
      continue;
    }
    const primary = potential.filter(r => r.primary);
    if (primary.length !== 1) {
      issues.push({ issuerId, reason: "ambiguous-primary" });
      continue;
    }
    const caps = new Set(potential.flatMap(r => r.issuerCapUsd === null ? [] : [r.issuerCapUsd]));
    if (primary[0].issuerCapUsd === null || caps.size !== 1) issues.push({ issuerId, reason: "unknown-eligibility" });
    else eligible.push(primary[0]);
  }
  const expected = scope === "fixture" ? byIssuer.size : TOP_ISSUERS;
  eligible.sort((a, b) => (b.issuerCapUsd! - a.issuerCapUsd!) || byteOrder(a.issuerId, b.issuerId));
  const ranked = eligible.slice(0, expected).map((listing, index) => ({ ...listing, rank: index + 1 }));
  if (!expected || ranked.length < expected) issues.push({ reason: "underfilled-universe" });
  return { scope, expected, ranked, issues };
}

export function historySessions(manifest: DailyManifest): Session[] {
  return manifest.calendar.sessions.filter(s => s.day >= manifest.request.from && s.day <= manifest.request.session);
}

export function normalizeSeries(raw: unknown, listingId: string, manifest: DailyManifest): DailySeries {
  const sessions = historySessions(manifest);
  if (raw === null) return { listingId, revision: null, bars: sessions.map(({ day }) => ({ day, state: "missing" })) };
  const input = object(raw);
  const inputBasis = basis(input.basis, manifest.request.cutoff);
  if (input.listingId !== listingId || canonicalJson(inputBasis) !== canonicalJson(manifest.basis)) fail("series-basis-or-listing-mismatch");
  const revision = identifier(input.revision);
  const calendar = new Map(manifest.calendar.sessions.map(s => [s.day, s.closeAt]));
  const bars = new Map<string, DailyBar>();
  let previous = "";
  for (const value of array(input.bars, MAX_SESSIONS)) {
    const { day: key, open, high, low, close, volume, state, availableAt: published, revision: rev } = object(value);
    const session = day(key);
    const closeAt = calendar.get(session);
    const availableAt = instant(published);
    if (!closeAt || session <= previous) fail("invalid-series-session-order");
    previous = session;
    if (!validOhlc(open, high, low, close)) fail("invalid-series-ohlc");
    if (volume !== null && (typeof volume !== "number" || !Number.isFinite(volume) || volume < 0)) fail("invalid-series-volume");
    if (state !== "final" && state !== "provisional") fail("invalid-bar-state");
    if (state === "final" && availableAt < closeAt) fail("final-before-session-close");
    const barRevision = identifier(rev);
    if (session < manifest.request.from || session > manifest.request.session || availableAt > manifest.request.cutoff) continue;
    bars.set(session, { day: session, open, high, low, close, volume, state, availableAt, revision: barRevision } as DailyBar);
  }
  return { listingId, revision: bars.size ? revision : null, bars: sessions.map(({ day }) => bars.get(day) ?? { day, state: "missing" }) };
}

export function freezeDailySnapshot(manifest: DailyManifest, read: (listingId: string) => unknown): DailySnapshot {
  const selection = selectUniverse(manifest);
  const series = selection.ranked.map(({ listingId }) => normalizeSeries(read(listingId), listingId, manifest));
  return assembleSnapshot(manifest, selection, series);
}

export function assembleSnapshot(manifest: DailyManifest, selection: DailySnapshot["selection"], series: DailySeries[]): DailySnapshot {
  const status = selection.issues.length || series.some(s => s.bars.some(b => b.state !== "final")) ? "partial" : "complete";
  return { ...manifest, selection, series, status };
}

/** Deterministic JSON for validated data; rejects coercions such as undefined → null. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const row = object(value);
  return `{${Object.keys(row).sort(byteOrder).map(key => `${JSON.stringify(key)}:${canonicalJson(row[key])}`).join(",")}}`;
}
