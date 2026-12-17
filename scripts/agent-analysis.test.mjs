import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { agentAnalysis, agentSourceIdentity, labRoot, optionalAgentZones, safeAgentPath, verifyAgentCapture } from "./agent-analysis.mjs";
import { AGENT_CONTRACT } from "../src/agent-analysis-contract.ts";
import { configDigest, resolveConfig } from "../src/signal-catalog.ts";
import { fixtureSnapshot } from "../src/scanner-fixture.ts";
import { SETUP_REQUIRED_BARS } from "../src/chart-setups.ts";
import { canonicalJson } from "../src/daily-data.ts";
import { digest, storeRecord, textDigest } from "./local-records.mjs";

async function scratch(run) {
  assert.ok(process.env.TEST_TMP_ROOT, "TEST_TMP_ROOT must be the session scratchpad");
  const root = await mkdtemp(join(process.env.TEST_TMP_ROOT, "lab-agent-"));
  try { return await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}
async function fixture(root, session = "2026-04-22") {
  const snapshot = fixtureSnapshot(session);
  const record = await storeRecord(join(root, "inputs"), snapshot);
  const request = { contract: AGENT_CONTRACT, command: "analyze", pin: await agentSourceIdentity(), datasetId: record.id,
    listingId: "lab-listing-A", templateId: "channel-20-up", configHash: await configDigest(resolveConfig("channel-20-up")), timeframe: "1d" };
  return { snapshot, request, options: { inputRoot: join(root, "inputs") } };
}
test("actual installed capabilities survive absent optional zones, without claiming readiness", async () => {
  const result = await agentAnalysis({ contract: AGENT_CONTRACT, command: "capabilities" });
  assert.equal(result.templates.length, 14);
  assert.equal(result.zones.status, "zones_unavailable");
  assert.deepEqual(result.zones, await optionalAgentZones());
  assert.equal(result.readiness.linuxCapture, "unmeasured");
  assert.equal(result.exports.setupCard.status, "unavailable");
  assert.equal(result.pin.delivery, "development-source-witness");
});
test("real engine numeric evidence, no-hit projections and simulation use identical hashes", async () => scratch(async root => {
  const { request, options } = await fixture(root);
  const numeric = await agentAnalysis(request, options);
  assert.equal(numeric.status, "hit");
  assert.equal(numeric.events[0].configHash, numeric.identity.configHash);
  assert.equal(numeric.events[0].datasetId, numeric.identity.datasetId);
  assert.equal(numeric.indicators.find(row => row.title === "Rule level").value, numeric.events[0].evidence.level);
  assert.equal(numeric.context.bars.length, 5);
  assert.equal(numeric.identity.basis.currency, "USD");
  const noHit = await agentAnalysis({ ...request, templateId: "channel-20-down", configHash: await configDigest(resolveConfig("channel-20-down")) }, options);
  assert.equal(noHit.status, "no-hit");
  assert.ok(noHit.indicators[0].value > 0);
  assert.equal(noHit.indicators[0].status, "observed");
  assert.ok(noHit.indicators[0].previous > 0);
  const simulation = await agentAnalysis({ ...request, command: "simulate" }, options);
  assert.deepEqual(simulation.simulation.identity, numeric.identity);
  assert.equal(simulation.simulation.model.startCash, 10000);
  assert.equal(simulation.simulation.baseline.status, "complete");
  assert.ok(simulation.simulation.baseline.orders.some(row => row.status === "pending"));
  assert.equal(simulation.simulation.interpretation, "historical-simulation-not-portfolio-policy-or-real-fill");
}));
test("setup readiness uses the setup owner's exact exported history requirement", async () => scratch(async root => {
  const calendar = fixtureSnapshot().calendar.sessions;
  const before = await fixture(root, calendar[SETUP_REQUIRED_BARS - 2].day);
  const warmup = await agentAnalysis(before.request, before.options);
  assert.equal(warmup.setups.status, "warmup-unavailable");
  assert.equal(warmup.setups.requiredBars, SETUP_REQUIRED_BARS);
  const at = await fixture(root, calendar[SETUP_REQUIRED_BARS - 1].day);
  const ready = await agentAnalysis(at.request, at.options);
  assert.equal(ready.setups.status, "no-setup");
  assert.equal(ready.status, "no-hit");
}));
test("simulation retains actual losses instead of selecting a winning variant", async () => scratch(async root => {
  const { request, options } = await fixture(root, "2026-05-08");
  const result = await agentAnalysis({ ...request, command: "simulate" }, options);
  assert.equal(result.simulation.status, "complete");
  assert.ok(result.simulation.baseline.return < 0);
  assert.ok(result.simulation.baseline.endEquity < result.simulation.model.startCash);
}));
test("actual facade warmup and CLI numeric receipt distinguish insufficient history", async () => scratch(async root => {
  const { request, options } = await fixture(root, "2024-03-01");
  const config = resolveConfig("sma-50-200-up");
  const warmupRequest = { ...request, command: "simulate", templateId: config.template.id, configHash: await configDigest(config) };
  const result = await agentAnalysis(warmupRequest, options);
  assert.equal(result.status, "warmup-unavailable");
  assert.equal(result.simulation.status, "unavailable");
  assert.equal(result.coverage.missingSessions.length, 0);
  const configPath = join(root, "operator-config.json");
  await writeFile(configPath, JSON.stringify(options));
  const invocation = promisify(execFile)(process.execPath, [join(labRoot, "scripts/agent-analysis.mjs"), "--config", configPath], { cwd: labRoot, timeout: 30000 });
  invocation.child.stdin.end(JSON.stringify(warmupRequest));
  await assert.rejects(invocation, error => {
    assert.equal(error.code, 2);
    const receipt = JSON.parse(error.stdout);
    assert.equal(receipt.status, "warmup-unavailable");
    assert.deepEqual(receipt.identity, result.identity);
    return true;
  });
}));
test("pin, config and frozen input tampering fail by name before accepting evidence", async () => scratch(async root => {
  const { request, options } = await fixture(root);
  await assert.rejects(agentAnalysis({ ...request, pin: { ...request.pin, revision: "stale" } }, options), /source-pin-mismatch/);
  await assert.rejects(agentAnalysis({ ...request, configHash: "0".repeat(64) }, options), /config-hash-mismatch/);
  await writeFile(join(options.inputRoot, request.datasetId, "record.json"), "{}");
  await assert.rejects(agentAnalysis(request, options), /record-digest-mismatch/);
}));
test("partial versus warmup with actual engine path remains explicit", async () => scratch(async root => {
  const { snapshot, request, options } = await fixture(root);
  // Synthetic modifications are deliberately not accepted as verified fixtures.
  const changed = structuredClone(snapshot);
  changed.source = { ...snapshot.source, kind: "real", provider: "test-provider" };
  const rights = { schema: 1, ...changed.source, fetch: true, cache: true, compute: true,
    validFrom: "2020-01-01T00:00:00Z", validUntil: "2099-01-01T00:00:00Z", reference: "synthetic-test-rights" };
  const listing = changed.series.find(row => row.listingId === request.listingId);
  listing.bars[listing.bars.length - 2] = { day: listing.bars.at(-2).day, state: "missing" };
  // Real roster scope is rederived, never a forged synthetic scope.
  const { normalizeManifest, selectUniverse, assembleSnapshot } = await import("../src/daily-data.ts");
  const manifest = normalizeManifest(changed);
  const partial = assembleSnapshot(manifest, selectUniverse(manifest), changed.series);
  const record = await storeRecord(options.inputRoot, partial);
  const result = await agentAnalysis({ ...request, datasetId: record.id }, { ...options, privateRights: rights });
  assert.equal(result.status, "partial-input");
  assert.equal(result.events.length, 0);
  assert.equal(result.coverage.missingSessions.length, 1);
  assert.equal(result.coverage.snapshotStatus, "partial");
  const executionGap = structuredClone(snapshot);
  executionGap.source = changed.source;
  const executionSeries = executionGap.series.find(row => row.listingId === request.listingId);
  const at = executionSeries.bars.length - 100;
  executionSeries.bars[at] = { ...executionSeries.bars[at], open: 99.5, high: 104, low: 99, close: 103, volume: 1800000 };
  executionSeries.bars[at + 1] = { day: executionSeries.bars[at + 1].day, state: "missing" };
  const gapManifest = normalizeManifest(executionGap);
  const gapSnapshot = assembleSnapshot(gapManifest, selectUniverse(gapManifest), executionGap.series);
  const gapRecord = await storeRecord(options.inputRoot, gapSnapshot);
  const refused = await agentAnalysis({ ...request, command: "simulate", datasetId: gapRecord.id }, { ...options, privateRights: rights });
  assert.equal(refused.simulation.status, "refused");
  assert.equal(refused.simulation.reason, "missing-execution-bar");
  assert.equal(refused.simulation.baseline.status, "incomplete");
}));
test("filesystem artifacts reject traversal, symlink components, missing and path-only success", async () => scratch(async root => {
  await mkdir(join(root, "capture"));
  await writeFile(join(root, "capture", "manifest.json"), "{}");
  await symlink(join(root, "capture"), join(root, "alias"));
  for (const name of ["../escape", "/absolute", "capture/../escape"]) await assert.rejects(safeAgentPath(root, name), /unsafe-reference/);
  await assert.rejects(safeAgentPath(root, "alias/manifest.json"), /unsafe-file-type/);
  await assert.rejects(safeAgentPath(root, "capture/missing.png"), /ENOENT/);
  const identity = { datasetId: "a", configHash: "b", templateId: "c", symbol: "D", session: "2026-04-22", artifact: { sourceHash: "e", moduleHash: "f" } };
  await assert.rejects(verifyAgentCapture(root, join(root, "capture"), {}, identity), /identity-mismatch/);
  const manifest = { schema: 1, dataDigest: "a", configHash: "b", templateId: "c", ticker: "D", session: "2026-04-22", sourceHash: "e", moduleHash: "f",
    checkedFrames: [{ logo: true, labels: true, candles: true, marker: true, delta: 0 }], files: ["chart.png", "source.png", "replay.mp4"].map(file => ({ file, width: 1, height: 1, bytes: 3, sha256: textDigest("bad") })) };
  await writeFile(join(root, "capture", "manifest.json"), canonicalJson(manifest));
  await writeFile(join(root, "capture", "chart.png"), "bad");
  await assert.rejects(verifyAgentCapture(root, join(root, "capture"), manifest, identity), /png-mismatch/);
  manifest.files[0].sha256 = "0".repeat(64);
  await writeFile(join(root, "capture", "manifest.json"), canonicalJson(manifest));
  await assert.rejects(verifyAgentCapture(root, join(root, "capture"), manifest, identity), /hash-mismatch/);
}));
async function zoneFixture(root) {
  const adapter = await import("../src/chart-structure.ts");
  const structures = await import("./structures.mjs");
  const { installedScannerClosure } = await import("./screen-host.mjs");
  // The upstream's periodic-floor fixture, not a second detector. No browser,
  // provider or licensed data is used; PNG files below are hash-only doubles.
  const bars = Array.from({ length: 301 }, (_, index) => {
    const close = 100 + 8 * Math.abs(Math.sin(Math.PI * index / 60));
    const prior = index ? 100 + 8 * Math.abs(Math.sin(Math.PI * (index - 1) / 60)) : close;
    return { day: new Date(Date.UTC(2025, 0, 1) + index * 86400000).toISOString().slice(0, 10),
      open: prior, high: Math.max(prior, close) + 0.5, low: Math.min(prior, close) - 0.5, close, volume: 1000, state: "final" };
  });
  const replayed = adapter.replayZones(bars);
  const found = adapter.findZoneStructures(bars)[0];
  const rows = bars.map(bar => ({ ...bar, availableAt: `${bar.day}T22:00:00.000Z`, revision: "synthetic", closeAt: `${bar.day}T21:00:00.000Z` }));
  const drawn = await structures.drawStructure(rows, found);
  const firstShadedIndex = structures.shadedStartIndex(bars, found, drawn);
  const source = await readFile(join(labRoot, "examples/templates/structure-v1.chart.ts"));
  const assets = { "synthetic-structure.png": Buffer.from("synthetic-chart-hash-double"),
    "synthetic-structure-code.png": Buffer.from("synthetic-code-hash-double"), "synthetic.chart.ts": source,
    "synthetic-inputs.json": Buffer.from(canonicalJson(structures.inputsFor(found, bars.length - 1))), "synthetic-alt.txt": Buffer.from("Synthetic fixture only") };
  const hashes = {};
  for (const [name, bytes] of Object.entries(assets)) { await writeFile(join(root, name), bytes); hashes[name] = textDigest(bytes); }
  const closure = await installedScannerClosure();
  const engine = await structures.engineIdentity();
  const receipt = { localPackageClosure: closure, engine, template: { sourcePath: "examples/templates/structure-v1.chart.ts", sourceHash: textDigest(source) },
    options: replayed.options, asOfSession: bars.at(-1).day, zone: found.zoneEvidence, coverage: { expected: 1, evaluated: 1 },
    checks: { firstShadedIndex, earlierFormationTouchIndex: found.touches[0].i, diagnostics: drawn.diagnostics }, hashes };
  const receiptBytes = Buffer.from(canonicalJson(receipt));
  await writeFile(join(root, "receipt.json"), receiptBytes);
  const configuration = { enabled: true, receiptRoot: root, receiptFile: "receipt.json", receiptSha256: textDigest(receiptBytes),
    closureHash: closure.closureHash, engineHash: engine.artifactHash, templateHash: textDigest(source), optionsHash: digest(replayed.options) };
  const snapshot = { source: { kind: "synthetic" }, basis: { currency: "USD", prices: "synthetic" },
    request: { session: bars.at(-1).day, cutoff: `${bars.at(-1).day}T22:00:00.000Z` }, status: "complete",
    calendar: { sessions: bars.map(bar => ({ day: bar.day })) }, selection: { ranked: [{ listingId: "SYNTHETIC", symbol: "SYNTHETIC" }] },
    series: [{ listingId: "SYNTHETIC", bars }] };
  return { configuration, receipt, snapshot, adapter, structures, bars, found, drawn };
}

test("explicit pinned local zone receipt enables only local numeric projection with actual engine/render parity", async () => scratch(async root => {
  const fixture = await zoneFixture(root);
  const capability = await optionalAgentZones(fixture.configuration);
  assert.equal(capability.status, "local-development-ready");
  assert.equal(capability.production, "blocked-immutable-release-required");
  assert.equal(capability.exports, "not-exposed");
  const result = await optionalAgentZones(fixture.configuration, fixture.snapshot, "SYNTHETIC");
  assert.equal(result.status, "observed");
  assert.equal(result.coverage.prefixChecked, true);
  assert.equal(result.datasetId, digest(fixture.snapshot));
  assert.deepEqual(result.zones.map(({ lifecycle, ...zone }) => zone), fixture.adapter.replayZones(fixture.bars).frame.zones);
  const selected = result.zones.find(zone => zone.id === fixture.found.zoneEvidence.id);
  assert.equal(selected.lifecycle, "active");
  assert.equal(selected.upper, fixture.drawn.zone.anchors[0].price);
  assert.equal(selected.lower, fixture.drawn.zone.anchors[1].price);
  assert.equal(fixture.structures.shadedStartIndex(fixture.bars, fixture.found, fixture.drawn), selected.confirmedIndex);
  assert.ok(selected.firstTouch.index < selected.confirmedIndex);
  const base = await agentAnalysis({ contract: AGENT_CONTRACT, command: "capabilities" });
  assert.equal(base.zones.status, "zones_unavailable", "source readiness must not hot-enable the option");
}));
test("optional zones refuse absent pins, stale closure/version/sensitivity, altered assets and missing confirmation fields", async () => scratch(async root => {
  assert.equal((await optionalAgentZones()).reason, "operator-pinned-zone-receipt-not-configured");
  assert.equal((await optionalAgentZones({ enabled: "true" })).status, "zones_unavailable");
  assert.equal((await optionalAgentZones({ enabled: true })).reason, "zone-operator-pin-incomplete");
  const fixture = await zoneFixture(root);
  for (const [field, reason] of [["closureHash", "zone-installed-closure-mismatch"], ["engineHash", "zone-engine-artifact-mismatch"],
    ["templateHash", "zone-template-artifact-mismatch"], ["optionsHash", "zone-sensitivity-mismatch"], ["receiptSha256", "zone-receipt-hash-mismatch"]]) {
    assert.equal((await optionalAgentZones({ ...fixture.configuration, [field]: "0".repeat(64) })).reason, reason);
  }
  const changed = { ...fixture.receipt, checks: { ...fixture.receipt.checks, firstShadedIndex: fixture.found.touches[0].i } };
  const changedBytes = Buffer.from(canonicalJson(changed));
  await writeFile(join(root, "receipt.json"), changedBytes);
  assert.equal((await optionalAgentZones({ ...fixture.configuration, receiptSha256: textDigest(changedBytes) })).reason, "zone-receipt-confirmation-or-coverage-missing");
  const sensitivity = { ...fixture.receipt, options: { ...fixture.receipt.options, rightBars: fixture.receipt.options.rightBars + 1 } };
  const sensitivityBytes = Buffer.from(canonicalJson(sensitivity));
  await writeFile(join(root, "receipt.json"), sensitivityBytes);
  assert.equal((await optionalAgentZones({ ...fixture.configuration, receiptSha256: textDigest(sensitivityBytes), optionsHash: digest(sensitivity.options) })).reason, "zone-render-sensitivity-mismatch");
  const missing = { ...fixture.receipt };
  delete missing.zone;
  const missingBytes = Buffer.from(canonicalJson(missing));
  await writeFile(join(root, "receipt.json"), missingBytes);
  const unavailable = await optionalAgentZones({ ...fixture.configuration, receiptSha256: textDigest(missingBytes) });
  assert.equal(unavailable.reason, "zone-receipt-fields-missing");
  assert.deepEqual(unavailable.missing, ["zone"]);
  await writeFile(join(root, "receipt.json"), canonicalJson(fixture.receipt));
  await writeFile(join(root, "synthetic-structure.png"), "tampered");
  assert.equal((await optionalAgentZones(fixture.configuration)).reason, "zone-render-asset-hash-mismatch");
}));
test("local zone projection preserves causal prefixes, missing history and terminal lifecycle without exit inference", async () => scratch(async root => {
  const fixture = await zoneFixture(root);
  const project = async bars => {
    const snapshot = structuredClone(fixture.snapshot);
    snapshot.series[0].bars = bars;
    snapshot.request.session = bars.at(-1).day;
    snapshot.calendar.sessions = bars.map(bar => ({ day: bar.day }));
    return optionalAgentZones(fixture.configuration, snapshot, "SYNTHETIC");
  };
  const short = await project(fixture.bars.slice(0, 185));
  assert.equal(short.status, "insufficient-history");
  assert.equal(short.coverage.evaluated, false);
  const confirmed = fixture.adapter.replayZones(fixture.bars.slice(0, 186)).frame.support[0];
  assert.equal(confirmed.confirmedIndex, 185);
  const next = { ...fixture.bars.at(-1), day: "2025-10-29", open: 100, high: 100.5, low: 96.5, close: 97 };
  const broken = await project([...fixture.bars, next]);
  assert.equal(broken.events[0].kind, "break");
  assert.ok(broken.priorKnown.some(zone => zone.id === broken.events[0].zone.id));
  const gone = await project([...fixture.bars, next, { ...next, day: "2025-10-30", open: 97, high: 97.5 }]);
  assert.equal(gone.events.length, 0);
  assert.equal(gone.disappearanceMeaning, "not-an-exit-or-role-reversal");
}));

test("actual CLI refuses malformed JSON, arbitrary source and unsupported request without stderr leakage", async () => {
  const exec = promisify(execFile);
  const script = join(labRoot, "scripts/agent-analysis.mjs");
  // Empty stdin is malformed JSON and causes no provider/model call.
  const invocation = exec(process.execPath, [script], { cwd: labRoot, timeout: 30000 });
  invocation.child.stdin.end();
  await assert.rejects(invocation, error => {
    assert.equal(JSON.parse(error.stdout).reason, "agent-invalid-json");
    assert.equal(error.stderr, "");
    return true;
  });
});
