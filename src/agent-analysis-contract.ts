import { fail, type DailySnapshot } from "./daily-data.ts";
import { backtestModel } from "./backtest.ts";
import { CATALOG, configDigest, requiredBars, resolveConfig, ruleOverlay, type ScreenConfig } from "./signal-catalog.ts";
import { isFinal, screenRow, screenScanRows, screenWarmupRows } from "./signal-evaluation.ts";

export const AGENT_CONTRACT = "lab-analysis/1";
export const AGENT_LIMITS = Object.freeze({ requestBytes: 16_384, resultBytes: 1_048_576, contextBars: 32, plots: 16 });
const hex = /^[a-f0-9]{64}$/;
export type AgentRequest = { contract: string; command: "capabilities" | "analyze" | "simulate" | "capture" | "zones";
  pin?: unknown; datasetId?: string; listingId?: string; templateId?: string; configHash?: string;
  timeframe?: string; rvol?: boolean; contextBars?: number; caseId?: string; profile?: string };

export function checkedAgentRequest(raw: unknown): AgentRequest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("agent-invalid-request");
  const value = raw as Record<string, unknown>;
  if (value.contract !== AGENT_CONTRACT) fail("agent-contract-version");
  const commands = ["capabilities", "analyze", "simulate", "capture", "zones"];
  if (typeof value.command !== "string" || !commands.includes(value.command)) fail("agent-unsupported-command");
  const keys = value.command === "capabilities" ? ["contract", "command"] : value.command === "zones" ? ["contract", "command", "pin", "datasetId", "listingId", "timeframe"] : ["contract", "command", "pin", "datasetId", "listingId", "templateId", "configHash", "timeframe", "rvol", "contextBars",
    ...(value.command === "capture" ? ["caseId", "profile"] : [])];
  if (Object.keys(value).some(key => !keys.includes(key))) fail("agent-unsupported-field");
  if (value.command !== "capabilities") {
    if (!value.pin || typeof value.datasetId !== "string" || !hex.test(value.datasetId) ||
      (value.command !== "zones" && (typeof value.configHash !== "string" || !hex.test(value.configHash))) || typeof value.listingId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(value.listingId)) fail("agent-identity-required");
    if (value.timeframe !== "1d") fail("agent-unsupported-timeframe");
    if (value.command !== "zones" && (typeof value.templateId !== "string" || !CATALOG.some(row => row.id === value.templateId))) fail("agent-unsupported-template");
    if (value.rvol !== undefined && typeof value.rvol !== "boolean") fail("agent-invalid-modifier");
    if (value.contextBars !== undefined && (!Number.isInteger(value.contextBars) || Number(value.contextBars) < 1 || Number(value.contextBars) > AGENT_LIMITS.contextBars)) fail("agent-context-limit");
    if (value.command === "capture" && (typeof value.caseId !== "string" || !hex.test(value.caseId) || typeof value.profile !== "string")) fail("agent-case-required");
  }
  return value as AgentRequest;
}

export function parseAgentRequest(text: string) {
  if (new TextEncoder().encode(text).length > AGENT_LIMITS.requestBytes) fail("agent-request-limit");
  let value: unknown;
  try { value = JSON.parse(text); } catch { fail("agent-invalid-json"); }
  return checkedAgentRequest(value);
}

export async function agentTemplates() {
  return Promise.all(CATALOG.map(async template => {
    const config = resolveConfig(template.id);
    const rvolConfig = resolveConfig(template.id, true);
    return { ...template, configHash: await configDigest(config), artifact: config.artifact,
      variants: await Promise.all([config, rvolConfig].map(async variant => ({ rvol: variant.rvol,
        configHash: await configDigest(variant), minBars: template.family === 5 ? screenScanRows(variant) : requiredBars(variant) }))),
      minBars: template.family === 5 ? screenScanRows(config) : requiredBars(config), warmup: screenWarmupRows(config),
      fields: ruleOverlay(config), model: backtestModel(config) };
  }));
}

// Projection only: no indicator formula is authored here. Contiguity mirrors the
// scanner's scheduled-session suffix; a gap never becomes a zero or no-hit.
export function agentWindow(snapshot: DailySnapshot, listingId: string, config: ScreenConfig) {
  const listing = snapshot.selection.ranked.find(row => row.listingId === listingId);
  if (!listing) fail("agent-listing-not-selected");
  const series = snapshot.series.find(row => row.listingId === listingId);
  const slots = new Map(series?.bars.map(row => [row.day, row]));
  const sessions = snapshot.calendar.sessions.filter(row => row.day >= snapshot.request.from && row.day <= snapshot.request.session);
  const missingSessions = sessions.filter(row => !slots.get(row.day) || slots.get(row.day)?.state !== "final").map(row => row.day);
  const rows = [];
  for (let index = sessions.length - 1; index >= 0; index -= 1) {
    const session = sessions[index];
    const bar = slots.get(session.day);
    if (!bar || !isFinal(bar)) break;
    rows.push(screenRow(bar, session));
  }
  rows.reverse();
  const minimum = config.template.family === 5 ? screenScanRows(config) : requiredBars(config);
  return { listing, rows, minimum, missingSessions, contiguousBars: rows.length,
    readiness: rows.length >= minimum ? "ready" : missingSessions.length ? "partial-input" : "warmup-unavailable" };
}
