import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { canonicalJson, fail, instant } from "../src/daily-data.ts";
import { assertCaseSignal, bindScanHit, boundCaseWindow, checkEnvelope, editorialReason, validateCase } from "../src/scanner-case.ts";
import { storedBacktestOptions, storedExitPolicy } from "../src/backtest.ts";
import { evaluateBacktest } from "./backtest-case.mjs";
import { cacheRoot, readDailyInput, requirePrivateEntitlement, verifiedFixture } from "./daily-input.mjs";
import { boundedJson, digest, publicError, readRecord, storeRecord } from "./local-records.mjs";
import { readScan } from "./scan-daily.mjs";

export const casesRoot = join(cacheRoot, "cases");
const selectionsRoot = join(cacheRoot, "selections");
const envelope = payload => ({ id: digest(payload), payload });

export async function createCurrentCase({ scan, dataset, signalId, reason, decidedAt = new Date().toISOString(), rights, compiled, exitPolicy, gapTrade }) {
  const { id: scanId, payload: ledger } = await checkEnvelope(scan);
  const { id: datasetId, payload: snapshot } = await checkEnvelope(dataset);
  const synthetic = snapshot.source.kind === "synthetic";
  if (synthetic) { if (!verifiedFixture(snapshot)) fail("unverified-synthetic-provenance"); }
  else requirePrivateEntitlement(snapshot.source, rights);
  const { hit, config, listing, bars } = bindScanHit(ledger, datasetId, snapshot, signalId);
  await assertCaseSignal(config, datasetId, listing.listingId, hit.event);
  const at = instant(decidedAt);
  if (at < ledger.asOf) fail("case-selection-before-scan");
  const d = ledger.session;
  const { data } = boundCaseWindow(config, snapshot.calendar.sessions, bars, d);
  const simulation = await evaluateBacktest({ config, datasetId, listingId: listing.listingId, sessions: data.sessions, bars: data.bars, d, compiled, exitPolicy, gapTrade,
    gapEntry: config.template.family === 3 ? "inside-signal-range" : undefined });
  if (simulation.baseline.status !== "complete") fail("case-history-incomplete");
  const payload = { schema: 1, scanId, datasetId, asOf: ledger.asOf, universeRevision: ledger.universeRevision, calendarRevision: ledger.calendarRevision,
    config, signal: hit.event, scope: ledger.scope, scanStatus: ledger.status, coverage: ledger.coverage,
    listing: { id: listing.listingId, symbol: listing.symbol, exchange: listing.exchange }, source: snapshot.source, basis: snapshot.basis,
    selection: { mode: "current", reason: editorialReason(reason), decidedAt: at, ref: null },
    rights: synthetic ? "verified-fixture" : "private-use-only", rightsRef: synthetic ? null : digest({ revision: rights.revision, reference: rights.reference }),
    data, forwardData: null, simulation };
  return validateCase(envelope(payload));
}

export async function planForward(current, { through, calendar, decidedAt = new Date().toISOString() }) {
  const { id, payload: p } = await validateCase(current);
  if (p.selection.mode !== "current" || p.calendarRevision !== calendar.revision) fail("forward-selection-baseline-mismatch");
  const d = p.signal.day;
  const horizon = calendar.sessions.findIndex(s => s.day === through);
  const cutoff = calendar.sessions.findIndex(s => s.day === d);
  if (cutoff < 0 || horizon <= cutoff) fail("invalid-forward-cutoff");
  const sessions = calendar.sessions.slice(cutoff + 1, horizon + 1);
  const at = instant(decidedAt);
  if (at < p.selection.decidedAt) fail("invalid-forward-selection-time");
  if (p.source.kind === "real" && at >= sessions[0].openAt) fail("forward-selection-too-late-use-d-only");
  return envelope({ schema: 1, baseCaseId: id, scanId: p.scanId, signalId: p.signal.id, reason: p.selection.reason, d, h: through, plannedAt: at, sessions });
}

export async function extendSelectedCase(current, plan, { loadForwardDataset, rights, forwardRights, compiled }) {
  const { id, payload: p } = await validateCase(current);
  const selection = await checkEnvelope(plan);
  const s = selection.payload;
  if (p.selection.mode !== "current" || s.schema !== 1 || s.baseCaseId !== id || s.scanId !== p.scanId || s.signalId !== p.signal.id ||
    s.reason !== p.selection.reason || s.d !== p.signal.day || s.h <= s.d || s.sessions?.at(-1)?.day !== s.h ||
    instant(s.plannedAt) < p.selection.decidedAt || loadForwardDataset === undefined) fail("forward-selection-baseline-mismatch");
  if (p.source.kind === "real") {
    if (s.plannedAt >= s.sessions[0].openAt) fail("forward-selection-too-late-use-d-only");
    requirePrivateEntitlement(p.source, rights);
  }
  // Called only after both frozen records are validated. The baseline above has no post-D bars.
  const { id: datasetId, payload: snapshot } = await checkEnvelope(await loadForwardDataset());
  if (snapshot.request.session !== s.h || snapshot.source.kind !== p.source.kind || snapshot.source.provider !== p.source.provider ||
    snapshot.source.dataset !== p.source.dataset || snapshot.source.attribution !== p.source.attribution ||
    canonicalJson(snapshot.basis) !== canonicalJson(p.basis) || snapshot.calendar.revision !== p.calendarRevision ||
    canonicalJson(snapshot.calendar.sessions.filter(x => x.day > s.d && x.day <= s.h)) !== canonicalJson(s.sessions)) fail("forward-dataset-mismatch");
  if (p.source.kind === "synthetic") { if (!verifiedFixture(snapshot)) fail("unverified-synthetic-provenance"); }
  else requirePrivateEntitlement(snapshot.source, forwardRights);
  const same = snapshot.selection.ranked.find(l => l.listingId === p.listing.id);
  if (!same || same.symbol !== p.listing.symbol || same.exchange !== p.listing.exchange) fail("forward-dataset-listing-mismatch");
  const slots = snapshot.series.find(r => r.listingId === p.listing.id)?.bars ?? [];
  const periods = [...p.data.sessions, ...s.sessions];
  const { forward } = boundCaseWindow(p.config, periods, slots, s.d, s.h);
  const simulation = await evaluateBacktest({ config: p.config, datasetId: p.datasetId, listingId: p.listing.id, sessions: periods,
    bars: [...p.data.bars, ...forward.bars], d: s.d, h: s.h, forwardDatasetId: datasetId, compiled, ...storedBacktestOptions(p.simulation.model) });
  if (simulation.forward?.status !== "complete") fail("forward-history-incomplete");
  if (canonicalJson(simulation.baseline) !== canonicalJson(p.simulation.baseline)) fail("forward-changed-frozen-baseline");
  const payload = { ...p, selection: { ...p.selection, mode: "historical", decidedAt: s.plannedAt, ref: selection.id },
    forwardData: { datasetId, revision: snapshot.source.revision, ...forward }, simulation };
  return validateCase(envelope(payload));
}

async function main(args) {
  let opts;
  try { opts = parseArgs({ args, options: Object.fromEntries(["scan", "signal", "reason", "mode", "through", "selection", "forward-dataset", "rights", "forward-rights", "exit-policy", "gap-trade"].map(key => [key, { type: "string" }])) }).values; }
  catch { fail("case-invalid-arguments"); }
  const localRights = path => path ? boundedJson(resolve(path), 16_384) : undefined;
  const rights = await localRights(opts.rights);
  if (opts.selection) {
    if (!opts["forward-dataset"] || opts.scan || opts.signal || opts.reason || opts.mode || opts.through || opts["exit-policy"] || opts["gap-trade"]) fail("forward-release-arguments");
    const plan = await readRecord(selectionsRoot, opts.selection);
    const current = await readRecord(casesRoot, plan.payload.baseCaseId);
    const forwardRights = await localRights(opts["forward-rights"]);
    const record = await extendSelectedCase(current, plan, { forwardRights, rights, loadForwardDataset: () => readDailyInput(opts["forward-dataset"]) });
    await storeRecord(casesRoot, record.payload);
    console.log(JSON.stringify({ caseId: record.id, mode: "historical", d: record.payload.signal.day, h: record.payload.simulation.h }));
    return;
  }
  if (!opts.scan || !opts.signal || !opts.reason || !["current", "historical"].includes(opts.mode) ||
    (opts.mode === "historical") !== Boolean(opts.through) || opts["forward-dataset"] || opts["forward-rights"]) fail("case-explicit-selection-required");
  const scan = await readScan(opts.scan);
  const dataset = await readDailyInput(scan.payload.datasetId);
  if (opts["exit-policy"] === "compare") {
    if (opts.mode !== "current") fail("compare-requires-current-case");
    const decidedAt = new Date().toISOString();
    const records = [];
    for (const exitPolicy of ["opposite-or-time", "atr-1r", "atr-2r"]) {
      records.push(await createCurrentCase({ scan, dataset, signalId: opts.signal, reason: opts.reason, rights, exitPolicy, gapTrade: opts["gap-trade"], decidedAt }));
    }
    const results = [];
    for (const record of records) {
      await storeRecord(casesRoot, record.payload);
      const { baseline, model } = record.payload.simulation;
      results.push({ caseId: record.id, policy: storedExitPolicy(model), gapTrade: storedBacktestOptions(model).gapTrade ?? "follow", gapEntry: storedBacktestOptions(model).gapEntry, endEquity: baseline.endEquity, netUsd: baseline.endEquity - baseline.startEquity,
        return: baseline.return, maxDrawdown: baseline.maxDrawdown, closedTrades: baseline.closedTrades });
    }
    console.log(JSON.stringify({ session: records[0].payload.signal.day, selection: "same-window-in-sample-comparison", results }));
    return;
  }
  const record = await createCurrentCase({ scan, dataset, signalId: opts.signal, reason: opts.reason, rights, exitPolicy: opts["exit-policy"], gapTrade: opts["gap-trade"] });
  const plan = opts.mode === "historical" ? await planForward(record, { through: opts.through, calendar: dataset.payload.calendar }) : null;
  await storeRecord(casesRoot, record.payload);
  if (plan) await storeRecord(selectionsRoot, plan.payload);
  console.log(JSON.stringify({ caseId: record.id, mode: plan ? "historical-selection" : "current", ...(plan ? { selectionId: plan.id, h: plan.payload.h } : {}), d: record.payload.signal.day, status: record.payload.scanStatus }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(publicError(error)); process.exitCode = 1; });
}
