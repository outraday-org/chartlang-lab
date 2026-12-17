import { canonicalJson, fail, identifier, instant } from "../src/daily-data.ts";
import { isDayKey } from "../src/candle-fixture.ts";
import { isVerifiedFixtureCase, validateCase } from "../src/scanner-case.ts";
import { requirePrivateEntitlement } from "./daily-input.mjs";
import { digest } from "./local-records.mjs";
import { readScan } from "./scan-daily.mjs";
import { storedBacktestOptions } from "../src/backtest.ts";
import { evaluateBacktest } from "./backtest-case.mjs";

export const DISCLOSURES = Object.freeze(["still", "video", "market-values", "raw-bars", "interactive", "code"]);
const text = value => typeof value === "string" && value.trim().length > 0 && value.length <= 512;
const supported = list => Array.isArray(list) && list.length > 0 && list.every(x => DISCLOSURES.includes(x));

export function evaluateDisplayRights(payload, use, { approvals = [], confirmed = false, now = Date.now() } = {}) {
  if (!use || !["private", "public"].includes(use.audience) || !supported(use.disclosures) ||
    ![use.channel, use.territory, use.purpose].every(text)) fail("export-use-required");
  if (use.audience === "public" && (payload.scanStatus !== "complete" || payload.simulation.baseline.status !== "complete" ||
    payload.simulation.forward && payload.simulation.forward.status !== "complete")) fail("partial-case-not-public");
  if (payload.source.kind === "synthetic") {
    if (!isVerifiedFixtureCase(payload)) fail("unverified-synthetic-provenance");
    return { kind: "verified-fixture", references: [] };
  }
  return evaluateScopedDisplayRights(payload, use, { approvals, confirmed, now });
}

/** Shared licence gate for cases AND causal structure receipts; no backtest invented. */
export function evaluateScopedDisplayRights(payload, use, { approvals = [], confirmed = false, now = Date.now() } = {}) {
  if (!use || !["private", "public"].includes(use.audience) || !supported(use.disclosures) ||
    ![use.channel, use.territory, use.purpose].every(text)) fail("export-use-required");
  if (payload.source.kind !== "real" || !confirmed) fail("operator-display-confirmation-required");
  if (!Array.isArray(approvals) || !approvals.length || approvals.length > 50) fail("real-display-approval-required");
  const slices = [{ revision: payload.source.revision, datasetId: payload.datasetId, sessions: payload.data.sessions }];
  if (payload.forwardData) slices.push(payload.forwardData);
  const matched = new Set();
  for (const { revision, datasetId, sessions } of slices) for (const disclosure of use.disclosures) {
    const approval = approvals.find(a => {
      if (!a || a.schema !== 1 || a.go !== true || a.provider !== payload.source.provider || a.dataset !== payload.source.dataset ||
        a.revision !== revision || a.datasetId !== datasetId || a.listingId !== payload.listing.id || a.ticker !== payload.listing.symbol ||
        !isDayKey(a.from) || !isDayKey(a.through) || a.from > sessions[0].day || a.through < sessions.at(-1).day ||
        a.adjustment !== payload.basis.policy || a.channel !== use.channel || a.territory !== use.territory || a.purpose !== use.purpose ||
        a.audience !== use.audience || a.attribution !== payload.source.attribution || !text(a.basis) || !text(a.reference) ||
        !supported(a.disclosures) || !a.disclosures.includes(disclosure)) return false;
      try { return Date.parse(instant(a.validFrom)) <= now && now < Date.parse(instant(a.validUntil)); }
      catch { return false; }
    });
    if (!approval) fail("real-display-scope-not-approved");
    matched.add(digest({ reference: approval.reference, revision, datasetId, channel: use.channel, audience: use.audience }));
  }
  return { kind: "licensed-scope", references: [...matched].sort() };
}

export async function authorizeCase(record, use, { privateRights, forwardRights, ...options } = {}) {
  const { payload } = await validateCase(record);
  if (payload.source.kind === "real") {
    requirePrivateEntitlement(payload.source, privateRights, options.now);
    if (payload.forwardData) requirePrivateEntitlement({ ...payload.source, revision: identifier(payload.forwardData.revision) }, forwardRights, options.now);
  }
  const decision = evaluateDisplayRights(payload, use, options);
  if (payload.source.kind === "real") {
    const { payload: ledger } = await readScan(payload.scanId);
    const hit = ledger.hits.find(h => h.event.id === payload.signal.id);
    if (!hit || ledger.status !== payload.scanStatus || ledger.asOf !== payload.asOf || ledger.datasetId !== payload.datasetId ||
      canonicalJson(ledger.coverage) !== canonicalJson(payload.coverage) || canonicalJson(hit.event) !== canonicalJson(payload.signal)) fail("export-ledger-binding-mismatch");
  }
  const preview = await evaluateBacktest({ config: payload.config, datasetId: payload.datasetId, listingId: payload.listing.id,
    sessions: [...payload.data.sessions, ...(payload.forwardData?.sessions ?? [])], bars: [...payload.data.bars, ...(payload.forwardData?.bars ?? [])],
    d: payload.signal.day, ...storedBacktestOptions(payload.simulation.model), h: payload.simulation.h ?? undefined, forwardDatasetId: payload.forwardData?.datasetId });
  if (canonicalJson(preview) !== canonicalJson(payload.simulation)) fail("export-backtest-parity-mismatch");
  return decision;
}
