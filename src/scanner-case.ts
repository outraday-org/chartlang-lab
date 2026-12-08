import { backtestWindow, simulateBacktest, storedBacktestOptions, type BacktestResult } from "./backtest.ts";
import { canonicalJson, fail, identifier, instant, normalizeSeries, type BarSlot, type DailySnapshot, type Session } from "./daily-data.ts";
import { isDayKey } from "./candle-fixture.ts";
import type { ScanLedger } from "./daily-scan.ts";
import { scannerFixture } from "./scanner-fixture.ts";
import { checkedConfig, configDigest, hashText, validEvidenceValues, type ScreenConfig } from "./signal-catalog.ts";
import { normalizeManifest } from "./daily-data.ts";
import type { ScreenEvent } from "./signal-evaluation.ts";

export type Envelope<T> = { id: string; payload: T };
export type CasePayload = { schema: 1; scanId: string; datasetId: string; asOf: string; calendarRevision: string; universeRevision: string;
  config: ScreenConfig; signal: ScreenEvent; scope: ScanLedger["scope"]; scanStatus: ScanLedger["status"]; coverage: ScanLedger["coverage"];
  listing: { id: string; symbol: string; exchange: string }; source: DailySnapshot["source"]; basis: DailySnapshot["basis"];
  selection: { mode: "current" | "historical"; reason: string; decidedAt: string; ref: string | null };
  rights: "verified-fixture" | "private-use-only"; rightsRef: string | null;
  data: { sessions: Session[]; bars: BarSlot[] }; forwardData: null | { datasetId: string; revision: string; sessions: Session[]; bars: BarSlot[] };
  simulation: BacktestResult };

export function recordId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) fail("invalid-record-id");
  return value;
}
export function editorialReason(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 240 || /[\u0000-\u001f<>]/.test(value)) fail("invalid-editorial-reason");
  return value.trim();
}
export function bindScanHit(ledger: ScanLedger, datasetId: string, snapshot: DailySnapshot, signalId: string) {
  if (ledger.schema !== 1 || ledger.datasetId !== datasetId || ledger.session !== snapshot.request.session ||
    ledger.asOf !== snapshot.request.cutoff || ledger.calendarRevision !== snapshot.calendar.revision ||
    ledger.universeRevision !== snapshot.universe.revision || ledger.scope !== snapshot.selection.scope ||
    canonicalJson(ledger.source) !== canonicalJson(snapshot.source) || canonicalJson(ledger.basis) !== canonicalJson(snapshot.basis)) fail("case-ledger-dataset-mismatch");
  const hit = ledger.hits.find(h => h.event.id === signalId);
  if (!hit || !hit.event.hit || hit.event.day !== ledger.session || hit.event.datasetId !== datasetId) fail("case-hit-not-found");
  const config = checkedConfig(ledger.configs.find(c => c.key === hit.key));
  const listing = snapshot.selection.ranked.find(l => l.listingId === hit.event.listingId);
  const series = snapshot.series.find(s => s.listingId === hit.event.listingId);
  if (!listing || !series || listing.symbol !== hit.symbol || listing.rank !== hit.rank) fail("case-listing-mismatch");
  return { hit, config, listing, bars: series.bars };
}

export function boundCaseWindow(config: ScreenConfig, sessions: readonly Session[], bars: readonly BarSlot[], d: string, h?: string) {
  const window = backtestWindow(config, sessions, d, h);
  const map = new Map(bars.map(b => [b.day, b]));
  const select = (days: Session[]) => ({ sessions: days, bars: days.map(({ day }) => map.get(day) ?? { day, state: "missing" } as const) });
  return { data: select([...window.warmup, ...window.baseline]), forward: select(window.forward) };
}

export function isVerifiedFixtureCase(payload: CasePayload) {
  if (payload.source.kind !== "synthetic" || payload.rights !== "verified-fixture") return false;
  try {
    const base = scannerFixture(payload.signal.day);
    const member = base.manifest.universe.members.find(m => m.listingId === payload.listing.id);
    if (!member || member.symbol !== payload.listing.symbol || member.exchange !== payload.listing.exchange ||
      payload.asOf !== base.manifest.request.cutoff || payload.calendarRevision !== base.manifest.calendar.revision ||
      payload.universeRevision !== base.manifest.universe.revision || canonicalJson(payload.source) !== canonicalJson(base.manifest.source) ||
      canonicalJson(payload.basis) !== canonicalJson(base.manifest.basis)) return false;
    const h = payload.simulation.h ?? undefined;
    const slice = h ? scannerFixture(h) : base;
    const bars = slice.series.find(s => s.listingId === payload.listing.id)!.bars;
    const expected = boundCaseWindow(payload.config, base.manifest.calendar.sessions, bars, payload.signal.day, h);
    if (canonicalJson(payload.data) !== canonicalJson(expected.data)) return false;
    if (!h) return payload.forwardData === null;
    return !!payload.forwardData && payload.forwardData.revision === slice.manifest.source.revision &&
      canonicalJson({ bars: payload.forwardData.bars, sessions: payload.forwardData.sessions }) === canonicalJson(expected.forward);
  } catch { return false; }
}

export async function assertCaseSignal(config: ScreenConfig, datasetId: string, listingId: string, signal: ScreenEvent) {
  const hash = await configDigest(config);
  if (!signal.hit || !isDayKey(signal.day) || signal.direction !== config.template.direction ||
    signal.configHash !== hash || signal.version !== config.template.version || signal.templateId !== config.template.id ||
    signal.datasetId !== datasetId || signal.listingId !== listingId ||
    signal.id !== [datasetId, listingId, signal.day, hash, signal.direction].join(":")) fail("case-signal-mismatch");
}

export async function checkEnvelope<T>(input: unknown): Promise<Envelope<T>> {
  const envelope = input as Envelope<T>;
  if (!envelope || !envelope.payload || !envelope.id) fail("invalid-envelope");
  if (recordId(envelope.id) !== await hashText(canonicalJson(envelope.payload))) fail("record-digest-mismatch");
  return envelope;
}

function onlyKeys(value: object, keys: string) {
  if (Object.keys(value).sort().join(" ") !== keys.split(" ").sort().join(" ")) fail("unexpected-case-fields");
}

export async function validateCase(input: unknown): Promise<Envelope<CasePayload>> {
  const envelope = await checkEnvelope<CasePayload>(input);
  const p = envelope.payload;
  if (p.schema !== 1 || typeof p !== "object" || !p.source || !p.basis || !p.selection || !p.signal || !p.simulation || !p.data ||
    !["complete", "partial"].includes(p.scanStatus) || !["fixture", "top-500"].includes(p.scope)) fail("invalid-case");
  onlyKeys(p, "schema scanId datasetId asOf calendarRevision universeRevision config signal scope scanStatus coverage listing source basis selection rights rightsRef data forwardData simulation");
  onlyKeys(p.selection, "mode reason decidedAt ref");
  onlyKeys(p.data, "sessions bars");
  const config = checkedConfig(p.config);
  recordId(p.scanId); recordId(p.datasetId);
  identifier(p.calendarRevision); identifier(p.universeRevision);
  const listingId = identifier(p.listing?.id);
  onlyKeys(p.listing, "id symbol exchange");
  identifier(p.listing.symbol); identifier(p.listing.exchange);
  await assertCaseSignal(config, p.datasetId, listingId, p.signal);
  const d = p.signal.day, h = p.simulation.h ?? undefined;
  if (p.simulation.d !== d || !Array.isArray(p.data.bars) || p.data.bars.at(-1)?.day !== d ||
    !Array.isArray(p.data.sessions) || p.data.sessions.at(-1)?.day !== d) fail("case-baseline-cutoff-mismatch");
  if (p.selection.mode === "current") {
    if (h !== undefined || p.forwardData !== null) fail("case-future-data-in-current");
    if (p.selection.ref !== null) fail("invalid-selection-reference");
  } else if (p.selection.mode === "historical") {
    if (!isDayKey(h) || h <= d || !p.forwardData || p.forwardData.bars.at(-1)?.day !== h || p.forwardData.sessions.at(-1)?.day !== h) fail("invalid-forward-cutoff");
    onlyKeys(p.forwardData, "datasetId revision sessions bars");
    recordId(p.selection.ref); recordId(p.forwardData.datasetId); identifier(p.forwardData.revision);
  } else fail("invalid-case-mode");
  editorialReason(p.selection.reason); instant(p.selection.decidedAt);
  const sessions = [...p.data.sessions, ...(p.forwardData?.sessions ?? [])];
  const bars = [...p.data.bars, ...(p.forwardData?.bars ?? [])];
  const window = backtestWindow(config, sessions, d, h);
  if (sessions.length !== bars.length || window.warmup.length + window.baseline.length + window.forward.length !== sessions.length ||
    bars.some((bar, i) => bar.day !== sessions[i].day)) fail("case-history-bounds-mismatch");
  const manifest = normalizeManifest({ schema: 1, source: p.source, basis: p.basis, request: { session: d, from: sessions[0].day, mode: "historical", cutoff: p.asOf },
    calendar: { revision: p.calendarRevision, authority: "frozen-case", timeZone: "America/New_York", from: sessions[0].day, through: sessions.at(-1)!.day,
      availableAt: p.asOf, sessions }, universe: { revision: p.universeRevision, availableAt: p.asOf, effectiveSession: d, members: [] } });
  if (canonicalJson(manifest.source) !== canonicalJson(p.source) || canonicalJson(manifest.basis) !== canonicalJson(p.basis) ||
    canonicalJson(manifest.calendar.sessions) !== canonicalJson(sessions)) fail("case-provenance-mismatch");
  const normalized = normalizeSeries({ listingId, basis: manifest.basis, revision: "frozen", bars: p.data.bars.filter(b => b.state !== "missing") }, listingId, manifest);
  if (canonicalJson(normalized.bars) !== canonicalJson(p.data.bars)) fail("case-bar-provenance-mismatch");
  if (p.forwardData) {
    const last = p.forwardData.sessions.at(-1)!;
    const cutoff = p.forwardData.bars.reduce((at, b) => b.state === "missing" || b.availableAt <= at ? at : instant(b.availableAt), last.closeAt);
    const forwardManifest = normalizeManifest({ ...manifest, request: { ...manifest.request, session: last.day, from: p.forwardData.sessions[0].day, cutoff } });
    const future = normalizeSeries({ listingId, basis: manifest.basis, revision: p.forwardData.revision, bars: p.forwardData.bars.filter(b => b.state !== "missing") }, listingId, forwardManifest);
    if (canonicalJson(future.bars) !== canonicalJson(p.forwardData.bars)) fail("case-bar-provenance-mismatch");
  }
  const event = p.simulation.baseline?.events?.find(e => e.id === p.signal.id);
  if (!event || canonicalJson(event) !== canonicalJson(p.signal)) fail("case-backtest-signal-mismatch");
  // Reconcile frozen accounting against the bounded bars and event ledger.
  const byDay = new Map<string, ScreenEvent[]>();
  const days = new Set(sessions.map(s => s.day));
  for (const e of [...p.simulation.baseline.events, ...(p.simulation.forward?.events ?? [])]) {
    const datasetId = e.day <= d ? p.datasetId : p.forwardData?.datasetId;
    if (!days.has(e.day) || byDay.has(e.day) || e.datasetId !== datasetId || e.listingId !== listingId ||
      e.configHash !== p.signal.configHash || e.templateId !== config.template.id || e.version !== config.template.version ||
      (e.direction !== "up" && e.direction !== "down") || e.id !== [datasetId, listingId, e.day, e.configHash, e.direction].join(":") ||
      typeof e.hit !== "boolean" || !e.evidence || !validEvidenceValues(config, [e.evidence.value, e.evidence.level, e.evidence.previous, e.evidence.previousLevel]) ||
      (config.template.family === 3 ? !Number.isFinite(e.evidence.gap) : e.evidence.gap !== null) ||
      (e.evidence.rvol !== null && (!Number.isFinite(e.evidence.rvol) || e.evidence.rvol < 0))) fail("invalid-case-event-ledger");
    byDay.set(e.day, [e]);
  }
  const steps = bars.slice(window.warmup.length).map(b => ({ day: b.day, eligibility: "eligible" as const, events: byDay.get(b.day) ?? [] }));
  if (canonicalJson(simulateBacktest({ config, bars, sessions, steps, d, h, ...storedBacktestOptions(p.simulation.model) })) !== canonicalJson(p.simulation)) fail("case-backtest-mismatch");
  if (p.source.kind === "synthetic") {
    if (p.scope !== "fixture" || p.rightsRef !== null || !isVerifiedFixtureCase(p)) fail("unverified-synthetic-provenance");
  } else {
    if (p.source.kind !== "real" || p.rights !== "private-use-only" || p.scope !== "top-500") fail("invalid-case-rights-class");
    recordId(p.rightsRef);
  }
  return envelope;
}
