import test from "node:test";
import assert from "node:assert/strict";
import { AGENT_CONTRACT, AGENT_LIMITS, agentTemplates, agentWindow, checkedAgentRequest, parseAgentRequest } from "./agent-analysis-contract.ts";
import { CATALOG, configDigest, resolveConfig } from "./signal-catalog.ts";
import { fixtureSnapshot } from "./scanner-fixture.ts";

const base = { contract: AGENT_CONTRACT, command: "analyze", pin: {}, datasetId: "a".repeat(64), listingId: "LAB-SIM-A", templateId: "channel-20-up", configHash: "b".repeat(64), timeframe: "1d" };
test("machine roster derives every registered template, warmup, fields and config digest", async () => {
  const rows = await agentTemplates();
  assert.deepEqual(rows.map(row => row.id), CATALOG.map(row => row.id));
  for (const row of rows) assert.equal(row.configHash, await configDigest(resolveConfig(row.id)));
  assert.equal(rows.find(row => row.id === "rsi-14-sma-14-up")?.minBars, 352);
});
test("strict contract rejects arbitrary execution, unknown timeframes, template drift and bounds", () => {
  assert.equal(checkedAgentRequest(base).listingId, "LAB-SIM-A");
  for (const [patch, reason] of [
    [{ command: "shell" }, "unsupported-command"], [{ source: "order.buy()" }, "unsupported-field"],
    [{ timeframe: "1h" }, "unsupported-timeframe"], [{ templateId: "order-ema-cross" }, "unsupported-template"],
    [{ listingId: "../private" }, "identity-required"], [{ contextBars: AGENT_LIMITS.contextBars + 1 }, "context-limit"],
    [{ rvol: "yes" }, "invalid-modifier"], [{ contract: "lab-analysis/0" }, "contract-version"],
  ]) assert.throws(() => checkedAgentRequest({ ...base, ...patch }), new RegExp(reason));
  assert.throws(() => parseAgentRequest("{"), /invalid-json/);
  assert.throws(() => parseAgentRequest(" ".repeat(AGENT_LIMITS.requestBytes + 1)), /request-limit/);
});
test("missing scheduled bars and short history never become a no-hit", () => {
  const snapshot = fixtureSnapshot("2026-04-22");
  const config = resolveConfig("channel-20-up");
  const listingId = snapshot.selection.ranked[0].listingId;
  assert.equal(agentWindow(snapshot, listingId, config).readiness, "ready");
  const missing = structuredClone(snapshot);
  const series = missing.series.find(row => row.listingId === listingId)!;
  series.bars[series.bars.length - 2] = { day: series.bars.at(-2)!.day, state: "missing" };
  const partial = agentWindow(missing, listingId, config);
  assert.equal(partial.readiness, "partial-input");
  assert.equal(partial.contiguousBars, 1);
  assert.equal(partial.missingSessions.length, 1);
  const short = structuredClone(snapshot);
  short.request.from = short.calendar.sessions.at(-3)!.day;
  assert.equal(agentWindow(short, listingId, config).readiness, "warmup-unavailable");
  assert.throws(() => agentWindow(snapshot, "unselected", config), /listing-not-selected/);
});
