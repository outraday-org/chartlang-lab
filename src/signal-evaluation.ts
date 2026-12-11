import type { CandleEvent, RunnerEmissions } from "@invinite-org/chartlang-adapter-kit";
import type { HostCompiledScript } from "@invinite-org/chartlang-host-worker";
import type { BarSlot, DailyBar, Session } from "./daily-data.ts";
import { fail } from "./daily-data.ts";
import { barFrom } from "./study.ts";
import { BACKTEST_SESSIONS, RSI_SMA_WARMUP, checkedConfig, configDigest, hashText, requiredBars, validEvidenceValues, type Direction, type ScreenConfig } from "./signal-catalog.ts";

type FinalBar = DailyBar & { state: "final" };
export type ScreenRow = FinalBar & { closeAt: string };
export type ScreenContext = { datasetId: string; listingId: string; config: ScreenConfig; configHash: string };
export type Evidence = { value: number; level: number; previous: number; previousLevel: number; gap: number | null; rvol: number | null };
export type ScreenEvent = { id: string; datasetId: string; listingId: string; day: string; templateId: string; version: number;
  configHash: string; direction: Direction; hit: boolean; evidence: Evidence };
export type ScreenStep = { day: string; eligibility: "eligible" | "lookback" | "volume-unavailable"; events: ScreenEvent[] };

export const isFinal = (row: BarSlot): row is FinalBar => row.state === "final";
export function screenRow(row: FinalBar, session: Session): ScreenRow {
  if (row.day !== session.day) fail("screen-calendar-mismatch");
  return { ...row, closeAt: session.closeAt };
}

// The runtime requires a numeric volume. Eligibility and emitted evidence
// use the original nullable values; zero here is only a transport placeholder.
function screenBar(row: ScreenRow) {
  return { ...barFrom({ ...row, volume: row.volume ?? 0 }), closeTime: Date.parse(row.closeAt) };
}
export function screenHistory(rows: readonly ScreenRow[]): CandleEvent {
  return { kind: "history", bars: rows.map(screenBar) };
}
export function screenClose(row: ScreenRow): CandleEvent { return { kind: "close", bar: screenBar(row) }; }
export function screenWarmupRows(config: ScreenConfig) {
  return config.template.family === 5 ? RSI_SMA_WARMUP : Math.max(config.template.coverage, 21) - 1;
}
// Wilder RSI has recursive state: seed on the same first date as the D-only replay.
export function screenScanRows(config: ScreenConfig) {
  return config.template.family === 5 ? BACKTEST_SESSIONS + screenWarmupRows(config) : Math.max(requiredBars(config), 21);
}

export function ensureClean(emissions: RunnerEmissions) {
  if (emissions.diagnostics.length || emissions.orders?.length) fail("screen-engine-diagnostic");
}

export function normalizeScreenStep(context: ScreenContext, rows: readonly ScreenRow[], i: number, emissions: RunnerEmissions): ScreenStep {
  ensureClean(emissions);
  const { config, datasetId, listingId, configHash } = context;
  const { day } = rows[i];
  const events: ScreenEvent[] = [];
  if (i + 1 < config.template.coverage) {
    if (emissions.alerts.length) fail("screen-emission-without-lookback");
    return { day, eligibility: "lookback", events };
  }
  const prior = rows.slice(Math.max(0, i - 20), i);
  const volumeKnown = rows[i].volume !== null && prior.length === 20 && prior.every(row => row.volume !== null) && prior.some(row => row.volume! > 0);
  const eligibility = config.rvol && i < 20 ? "lookback" : config.rvol && !volumeKnown ? "volume-unavailable" : "eligible";
  const time = Date.parse(day);
  if (emissions.alerts.length > 1) fail("duplicate-screen-emission");
  for (const { time: at, meta } of emissions.alerts) {
    const { direction, value, level, previous, previousLevel, gap, rvol, passes } = meta;
    if (at !== time || direction !== "up" && direction !== "down" || typeof passes !== "boolean" ||
      !validEvidenceValues(config, [value, level, previous, previousLevel]) ||
      (config.template.family === 3 ? typeof gap !== "number" || !Number.isFinite(gap) : gap !== null) ||
      (rvol !== null && (typeof rvol !== "number" || !Number.isFinite(rvol) || rvol < 0)) || volumeKnown && rvol === null) fail("invalid-screen-emission");
    const evidence = { value, level, previous, previousLevel, gap, rvol: volumeKnown ? rvol : null } as Evidence;
    events.push({ id: [datasetId, listingId, day, configHash, direction].join(":"), datasetId, listingId, day,
      templateId: config.template.id, version: config.template.version, configHash, direction,
      hit: eligibility === "eligible" && direction === config.template.direction && passes, evidence });
  }
  return { day, eligibility, events };
}

export async function makeScreenContext(config: ScreenConfig, datasetId: string, listingId: string): Promise<ScreenContext> {
  const checked = checkedConfig(config);
  return { config: checked, configHash: await configDigest(checked), datasetId, listingId };
}

export type ScreenBundles = HostCompiledScript & { rsi?: HostCompiledScript; rsiSma?: HostCompiledScript };
export const screenBundle = (config: ScreenConfig, bundles: ScreenBundles) => config.template.family === 5
  ? bundles.rsiSma ?? fail("rsi-sma-screen-bundle-missing") : config.template.family === 4 ? bundles.rsi ?? fail("rsi-screen-bundle-missing") : bundles;

export async function verifyScreenArtifact(config: ScreenConfig, compiled: HostCompiledScript) {
  if (await hashText(compiled.moduleSource) !== checkedConfig(config).artifact.moduleHash) fail("screen-artifact-drift");
}

export type ScreenHost = { load(compiled: HostCompiledScript): Promise<void>; push(event: CandleEvent): Promise<unknown>;
  drain(): Promise<RunnerEmissions>; dispose(): void };

export async function runScreen({ context, compiled, rows, evaluateFrom, host, datasetAfter }: {
  context: ScreenContext; compiled: ScreenBundles; rows: readonly ScreenRow[]; evaluateFrom: number; host: ScreenHost;
  datasetAfter?: { day: string; id: string };
}) {
  try {
    if (!Number.isInteger(evaluateFrom) || evaluateFrom < 0 || evaluateFrom >= rows.length || rows.some((row, i) => row.state !== "final" || i > 0 && row.day <= rows[i - 1].day)) fail("invalid-screen-window");
    const bundle = screenBundle(context.config, compiled);
    await verifyScreenArtifact(context.config, bundle);
    await host.load(bundle);
    if (evaluateFrom) {
      await host.push(screenHistory(rows.slice(0, evaluateFrom)));
      ensureClean(await host.drain());
    }
    const steps: ScreenStep[] = [];
    for (let i = evaluateFrom; i < rows.length; i++) {
      await host.push(screenClose(rows[i]));
      const stepContext = datasetAfter && rows[i].day > datasetAfter.day ? { ...context, datasetId: datasetAfter.id } : context;
      steps.push(normalizeScreenStep(stepContext, rows, i, await host.drain()));
    }
    return steps;
  } finally { host.dispose(); }
}
