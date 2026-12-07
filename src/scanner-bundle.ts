import { canonicalJson, fail, identifier, instant, TOP_ISSUERS } from "./daily-data.ts";
import type { ScanLedger } from "./daily-scan.ts";
import { isDayKey } from "./candle-fixture.ts";
import { assertCaseSignal, checkEnvelope, recordId, validateCase, type CasePayload, type Envelope } from "./scanner-case.ts";
import { fixtureSnapshot } from "./scanner-fixture.ts";
import { checkedConfig, hashText } from "./signal-catalog.ts";

export const MAX_SCANNER_IMPORT = 8_000_000;
export type ScannerBundle = { scan: Envelope<ScanLedger> | null; cases: Envelope<CasePayload>[] };
const outcomes = ["hit", "no-hit", "missing-d", "provisional-d", "lookback", "volume-unavailable", "engine-failure"];

export async function validateScan(raw: unknown) {
  const scan = await checkEnvelope<ScanLedger>(raw);
  const p = scan.payload;
  if (p.schema !== 1 || p.rankPolicy !== "universe-config-listing-v1" || !isDayKey(p.session) || !isDayKey(p.universeEffective) ||
    !["complete", "partial", "failed"].includes(p.status) || !["fixture", "top-500"].includes(p.scope) ||
    !Array.isArray(p.configs) || !p.configs.length || p.configs.length > 20 || !Array.isArray(p.listings) || p.listings.length > TOP_ISSUERS ||
    !Array.isArray(p.hits) || p.hits.length > p.listings.length * p.configs.length || !p.source || !p.basis || !p.coverage?.sessions) fail("invalid-scan-ledger");
  recordId(p.datasetId); instant(p.asOf); identifier(p.calendarRevision); identifier(p.universeRevision);
  if (typeof p.source.attribution !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N} .(),–'-]{0,119}$/u.test(p.source.attribution) || p.basis.currency !== "USD" || p.basis.prices !== "split-only" ||
    !(p.source.kind === "synthetic" && p.scope === "fixture" || p.source.kind === "real" && p.scope === "top-500")) fail("invalid-scan-provenance");
  const configs = new Map(p.configs.map(raw => { const config = checkedConfig(raw); return [config.key, config]; }));
  if (configs.size !== p.configs.length) fail("duplicate-scan-config");
  const byListing = new Map(p.listings.map((row, i) => {
    if (row.rank !== i + 1 || !["final", "provisional", "missing"].includes(row.sessionStatus) || !Array.isArray(row.outcomes) ||
      row.outcomes.length !== configs.size || new Set(row.outcomes.map(o => o.key)).size !== configs.size ||
      row.outcomes.some(o => !configs.has(o.key) || !outcomes.includes(o.state))) fail("invalid-scan-coverage");
    identifier(row.symbol);
    return [identifier(row.listingId), row];
  }));
  if (byListing.size !== p.listings.length) fail("duplicate-scan-listing");
  const c = p.coverage.sessions;
  if (c.selected !== p.listings.length || !Number.isInteger(c.expected) || c.expected < c.selected || c.expected > TOP_ISSUERS ||
    c.confirmed !== p.listings.filter(l => l.sessionStatus === "final").length || c.missing !== p.listings.filter(l => l.sessionStatus === "missing").length ||
    c.provisional !== p.listings.filter(l => l.sessionStatus === "provisional").length || c.unresolved !== c.expected - c.selected ||
    !Array.isArray(p.coverage.configs) || p.coverage.configs.length !== configs.size) fail("invalid-scan-coverage");
  const keys = new Map(p.coverage.configs.map(x => [x.key, x]));
  const reasons = ["missing-d", "provisional-d", "lookback", "volume-unavailable", "engine-failure"] as const;
  if (keys.size !== configs.size) fail("invalid-scan-coverage");
  for (const key of configs.keys()) {
    const counted = p.listings.map(row => row.outcomes.find(o => o.key === key)!.state);
    const coverage = keys.get(key);
    if (!coverage?.reasons || coverage.expected !== c.expected || coverage.hits !== counted.filter(s => s === "hit").length ||
      coverage.evaluated !== counted.filter(s => s === "hit" || s === "no-hit").length || coverage.reasons["unresolved-universe"] !== c.unresolved ||
      reasons.some(r => coverage.reasons[r] !== counted.filter(s => s === r).length)) fail("invalid-scan-coverage");
  }
  const ids = new Set<string>();
  const hits = new Set<string>();
  for (const hit of p.hits) {
    const config = configs.get(hit.key);
    const listing = byListing.get(hit.event?.listingId);
    const tag = `${hit.key}:${listing?.listingId}`;
    if (!config || !listing || listing.rank !== hit.rank || listing.symbol !== hit.symbol || hit.event.day !== p.session ||
      !listing.outcomes.some(o => o.key === hit.key && o.state === "hit") || hits.has(tag) || ids.has(hit.event.id) ||
      ![hit.event.evidence?.level, hit.event.evidence?.value].every(v => Number.isFinite(v) && v > 0)) fail("invalid-scan-hit");
    await assertCaseSignal(config, p.datasetId, listing.listingId, hit.event);
    ids.add(hit.event.id); hits.add(tag);
  }
  if (hits.size !== p.listings.reduce((n, row) => n + row.outcomes.filter(o => o.state === "hit").length, 0) ||
    (p.status === "complete" && (c.expected !== c.confirmed || p.listings.some(l => l.outcomes.some(o => o.state !== "hit" && o.state !== "no-hit"))))) fail("invalid-scan-totals");
  if (p.source.kind === "synthetic") {
    const fixture = fixtureSnapshot(p.session);
    if (await hashText(canonicalJson(fixture)) !== p.datasetId || canonicalJson(fixture.source) !== canonicalJson(p.source) ||
      canonicalJson(fixture.basis) !== canonicalJson(p.basis) || p.asOf !== fixture.request.cutoff || c.expected !== fixture.selection.expected ||
      canonicalJson(p.listings.map(row => [row.rank, row.listingId, row.symbol])) !==
      canonicalJson(fixture.selection.ranked.map(row => [row.rank, row.listingId, row.symbol]))) fail("unverified-synthetic-provenance");
  }
  return scan;
}

export async function readScannerBundle(input: unknown): Promise<ScannerBundle> {
  const raw = input as { schema?: number; scan?: unknown; cases?: unknown[]; payload?: Partial<CasePayload> } | null;
  if (raw?.schema === 1 && raw.scan && Array.isArray(raw.cases) && raw.cases.length <= 20) {
    const [scan, cases] = await Promise.all([validateScan(raw.scan), Promise.all(raw.cases.map(validateCase))]);
    for (const { payload: p } of cases) {
      const hit = scan.payload.hits.find(h => h.event.id === p.signal.id);
      if (!hit || p.scanId !== scan.id || p.datasetId !== scan.payload.datasetId || p.scanStatus !== scan.payload.status ||
        canonicalJson(hit.event) !== canonicalJson(p.signal)) fail("case-ledger-mismatch");
    }
    return { scan, cases };
  }
  if (raw?.payload?.simulation) return { scan: null, cases: [await validateCase(raw)] };
  return { scan: await validateScan(raw), cases: [] };
}
