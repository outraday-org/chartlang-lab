import { execFile } from "node:child_process";
import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { AGENT_CONTRACT, AGENT_LIMITS, agentTemplates, agentWindow, checkedAgentRequest, parseAgentRequest } from "../src/agent-analysis-contract.ts";
import { assembleSnapshot, canonicalJson, fail, normalizeManifest, normalizeSeries, selectUniverse } from "../src/daily-data.ts";
import { backtestWindow } from "../src/backtest.ts";
import { configDigest, resolveConfig, ruleOverlay, screenSource } from "../src/signal-catalog.ts";
import { ensureClean, makeScreenContext, runScreen, screenScanRows, screenWarmupRows, screenBundle, verifyScreenArtifact } from "../src/signal-evaluation.ts";
import { findSetups, SETUP_REQUIRED_BARS } from "../src/chart-setups.ts";
import { evaluateBacktest } from "./backtest-case.mjs";
import { authorizeCase } from "./case-permissions.mjs";
import { captureCase } from "./capture-scanner-case.mjs";
import { decodeRgb, probeVideo, PROFILES, sessionPlan } from "./capture-verification.mjs";
import { inputRoot as defaultInputRoot, requirePrivateEntitlement, verifiedFixture } from "./daily-input.mjs";
import { boundedJson, digest, publicError, readRecord, textDigest } from "./local-records.mjs";
import { assertScannerClosure, compileScreens, installedScannerClosure, loopbackHost } from "./screen-host.mjs";

export const labRoot = fileURLToPath(new URL("../", import.meta.url));
const exec = promisify(execFile);
const inside = (root, path) => { const name = relative(root, path); return name && !isAbsolute(name) && name !== ".." && !name.startsWith(`..${sep}`); };

// All path components, not just the last file, must be real. Roots are trusted
// launcher configuration; no request field can supply a filesystem path.
export async function safeAgentPath(root, name, { directory = false } = {}) {
  if (typeof name !== "string" || !name || isAbsolute(name) || name.split(/[\\/]/).some(part => !part || part === "." || part === "..")) fail("agent-unsafe-reference");
  const base = resolve(root);
  if (await realpath(base) !== base || (await lstat(base)).isSymbolicLink()) fail("agent-symlink-root");
  const path = resolve(base, name);
  if (!inside(base, path)) fail("agent-unsafe-reference");
  let current = base;
  const parts = name.split("/");
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink() || (index < parts.length - 1 || directory ? !info.isDirectory() : !info.isFile())) fail("agent-unsafe-file-type");
  }
  return path;
}

// A development source witness, not a claim that these bytes are a published
// immutable artifact. Runtime delivery must verify the entire installed closure.
export async function agentSourceIdentity() {
  const files = {};
  async function walk(folder) {
    for (const entry of await readdir(join(labRoot, folder), { withFileTypes: true })) {
      const name = `${folder}/${entry.name}`;
      if (entry.isSymbolicLink()) fail("agent-source-symlink");
      if (entry.isDirectory()) await walk(name);
      else if (!name.includes(".test.") && /\.(ts|tsx|mjs|css|glsl)$/.test(name)) files[name] = textDigest(await readFile(join(labRoot, name)));
    }
  }
  for (const folder of ["src", "scripts", "examples/templates"]) await walk(folder);
  for (const name of ["package.json", "pnpm-lock.yaml", "public/chartlang-logo.png", "public/study/daily-screens-v1.json"]) files[name] = textDigest(await readFile(join(labRoot, name)));
  const packages = {};
  for (const part of ["compiler", "core", "runtime", "host-worker", "adapter-kit"]) {
    const entry = import.meta.resolve(`@invinite-org/chartlang-${part}`);
    const path = new URL("../package.json", entry);
    const bytes = await readFile(path);
    packages[part] = { version: JSON.parse(bytes).version, manifestHash: textDigest(bytes), entryHash: textDigest(await readFile(new URL(entry))) };
  }
  let revision = (process.env.CHARTLANG_RELEASE_SHA ?? "").trim();
  if (!revision) {
    try {
      const { stdout } = await exec("git", ["rev-parse", "HEAD"], { cwd: labRoot, timeout: 5000 });
      revision = stdout.trim();
    } catch {
      revision = (await readFile(join(labRoot, ".release-sha"), "utf8").catch(() => "staged-release")).trim();
    }
  }
  const closure = await installedScannerClosure();
  return { contract: AGENT_CONTRACT, revision, filesDigest: digest(files), packages, closureHash: closure.closureHash,
    delivery: "development-source-witness" };
}

export async function registeredAgentBundle(pin) {
  // Consume the Lab's EXISTING installed frozen bundle. Do not regenerate hashes
  // to fit a concurrently edited compiler; the module/source pins stay the same.
  const bundle = await boundedJson(join(labRoot, "public/study/daily-screens-v1.json"), 8_000_000);
  const closure = await installedScannerClosure();
  assertScannerClosure(closure);
  if (closure.closureHash !== pin.closureHash) fail("agent-installed-closure-mismatch");
  for (const template of await agentTemplates()) {
    const config = resolveConfig(template.id);
    for (const [part, version] of Object.entries({ compiler: config.artifact.compiler, core: config.artifact.core,
      runtime: config.artifact.runtime, "host-worker": config.artifact.host })) {
      if (pin.packages[part]?.version !== version) fail("screen-package-version-drift");
    }
    if (textDigest(await readFile(join(labRoot, screenSource(config)))) !== config.artifact.sourceHash) fail("screen-source-drift");
    const compiled = screenBundle(config, bundle);
    await verifyScreenArtifact(config, compiled);
    if (!compiled.manifest || compiled.manifest.apiVersion !== config.artifact.apiVersion) fail("agent-bundle-manifest-drift");
  }
  return bundle;
}

async function captureAvailability() {
  try { await compileScreens(); return { status: "supported", profiles: Object.keys(PROFILES) }; }
  catch (error) { return { status: "blocked", reason: publicError(error), profiles: Object.keys(PROFILES) }; }
}

export async function optionalAgentZones(configuration, snapshot, listingId) {
  // Opt-in is trusted launcher configuration, never a model request or a source
  // auto-enable. A local receipt proves neither a published release nor rights.
  if (configuration?.enabled !== true) return { status: "zones_unavailable", reason: "operator-pinned-zone-receipt-not-configured" };
  const missingConfig = ["receiptRoot", "receiptFile", "receiptSha256", "closureHash", "engineHash", "templateHash", "optionsHash"].filter(key => typeof configuration[key] !== "string" || !configuration[key]);
  if (missingConfig.length) return { status: "zones_unavailable", reason: "zone-operator-pin-incomplete", missing: missingConfig };
  let adapter, structures, hostTools, runtime;
  try {
    [adapter, structures, hostTools, runtime] = await Promise.all([import("../src/chart-structure.ts"), import("./structures.mjs"), import("./screen-host.mjs"), import("@invinite-org/chartlang-runtime/structures")]);
  } catch { return { status: "zones_unavailable", reason: "compatible-installed-zone-consumer-unavailable" }; }
  try {
    const receiptPath = await safeAgentPath(configuration.receiptRoot, configuration.receiptFile);
    const receipt = await boundedJson(receiptPath, AGENT_LIMITS.resultBytes);
    if (textDigest(await readFile(receiptPath)) !== configuration.receiptSha256) fail("zone-receipt-hash-mismatch");
    const missingFields = ["localPackageClosure", "engine", "template", "options", "zone", "checks", "coverage", "hashes", "asOfSession"].filter(key => receipt[key] === undefined || receipt[key] === null);
    if (missingFields.length) return { status: "zones_unavailable", reason: "zone-receipt-fields-missing", missing: missingFields };
    const closure = await hostTools.installedScannerClosure();
    const engine = await structures.engineIdentity();
    const templateHash = textDigest(await readFile(join(labRoot, "examples/templates/structure-v1.chart.ts")));
    if (closure.closureHash !== configuration.closureHash || canonicalJson(receipt.localPackageClosure) !== canonicalJson(closure)) fail("zone-installed-closure-mismatch");
    if (engine.artifactHash !== configuration.engineHash || canonicalJson(receipt.engine) !== canonicalJson(engine)) fail("zone-engine-artifact-mismatch");
    if (templateHash !== configuration.templateHash || receipt.template?.sourcePath !== "examples/templates/structure-v1.chart.ts" || receipt.template.sourceHash !== templateHash) fail("zone-template-artifact-mismatch");
    const options = adapter.normalizeSupportResistanceOptions(receipt.options);
    if (canonicalJson(options) !== canonicalJson(receipt.options) || digest(options) !== configuration.optionsHash) fail("zone-sensitivity-mismatch");
    const zone = receipt.zone;
    if (!zone || typeof zone.id !== "string" || !["support", "resistance"].includes(zone.side) ||
      !Number.isSafeInteger(zone.generation) || !Number.isFinite(zone.lower) || !Number.isFinite(zone.upper) || zone.lower >= zone.upper ||
      !Number.isFinite(zone.formationAtr) || zone.formationAtr <= 0 || !Number.isFinite(Date.parse(receipt.asOfSession)) ||
      !Number.isSafeInteger(zone.confirmedAt) || zone.confirmedAt > Date.parse(receipt.asOfSession) || !Number.isSafeInteger(zone.confirmedIndex) || !Array.isArray(zone.evidence) ||
      zone.evidence.length < options.minTouches || zone.evidence.length > runtime.SUPPORT_RESISTANCE_LIMITS.evidence || !Number.isSafeInteger(zone.touchCount) || zone.touchCount < zone.evidence.length ||
      receipt.checks?.firstShadedIndex !== zone.confirmedIndex || !Number.isSafeInteger(receipt.checks?.earlierFormationTouchIndex) || receipt.checks.earlierFormationTouchIndex >= zone.confirmedIndex ||
      !Array.isArray(receipt.checks?.diagnostics) || receipt.checks.diagnostics.length || !Number.isSafeInteger(receipt.coverage?.expected) ||
      !Number.isSafeInteger(receipt.coverage?.evaluated) || receipt.coverage.evaluated > receipt.coverage.expected) fail("zone-receipt-confirmation-or-coverage-missing");
    if (zone.evidence.some((touch, index) => !Number.isFinite(touch.price) || !Number.isSafeInteger(touch.index) || !Number.isSafeInteger(touch.time) || touch.time > Date.parse(receipt.asOfSession) ||
      index > 0 && (touch.index - zone.evidence[index - 1].index < options.touchSpacing || touch.time <= zone.evidence[index - 1].time))) fail("zone-receipt-distinct-touch-mismatch");
    if (!receipt.hashes || Object.keys(receipt.hashes).length < 5 || Object.keys(receipt.hashes).length > 10) fail("zone-render-assets-missing");
    for (const [name, hash] of Object.entries(receipt.hashes)) {
      const path = await safeAgentPath(configuration.receiptRoot, name);
      if ((await lstat(path)).size > 16 * 1024 * 1024 || textDigest(await readFile(path)) !== hash) fail("zone-render-asset-hash-mismatch");
    }
    if (!Object.keys(receipt.hashes).some(name => name.endsWith("-structure.png")) ||
      !Object.keys(receipt.hashes).some(name => name.endsWith("-structure-code.png")) ||
      !Object.keys(receipt.hashes).some(name => name.endsWith(".chart.ts") && receipt.hashes[name] === templateHash)) fail("zone-render-assets-missing");
    const inputsName = Object.keys(receipt.hashes).find(name => name.endsWith("-inputs.json"));
    if (!inputsName) fail("zone-render-inputs-missing");
    const inputs = await boundedJson(await safeAgentPath(configuration.receiptRoot, inputsName), 16_384);
    const expectedInputs = structures.inputsFor({ kind: "zone", zoneEvidence: zone, zoneOptions: options }, zone.confirmedIndex);
    if (canonicalJson(inputs) !== canonicalJson(expectedInputs)) fail("zone-render-sensitivity-mismatch");
    const source = await readFile(join(labRoot, "examples/templates/structure-v1.chart.ts"), "utf8");
    if (!source.includes("supportResistanceZones(")) fail("zone-automatic-primitive-unavailable");
    const capability = { status: "local-development-ready", receiptSha256: configuration.receiptSha256,
      closureHash: closure.closureHash, engine, templateHash, options, optionsHash: configuration.optionsHash,
      production: "blocked-immutable-release-required", display: "not-authorized-by-this-receipt",
      exports: "not-exposed", provenance: "pinned-upstream-local-render-receipt-not-a-new-render" };
    if (!snapshot) return capability;
    const selected = snapshot.selection.ranked.find(row => row.listingId === listingId);
    if (!selected) fail("zone-listing-not-selected");
    const series = snapshot.series.find(row => row.listingId === listingId);
    const { finalBars } = await import("./find-setups.mjs");
    const bars = series && finalBars(series, snapshot.request.session, snapshot.calendar.sessions);
    if (!bars) return { ...capability, status: "partial-input", reason: "zone-final-session-missing", zones: [], events: [] };
    const replayed = adapter.replayZones(bars, options);
    const prefix = adapter.replayZones(bars.slice(0, -1), options).frame;
    if (canonicalJson(prefix) !== canonicalJson(replayed.previous)) fail("zone-prefix-leakage");
    const frame = replayed.frame;
    return { ...capability, status: frame.status === "ready" ? frame.zones.length || frame.events.length ? "observed" : "complete-no-zones" : frame.status,
      datasetId: digest(snapshot), listingId, timeframe: "1d", session: snapshot.request.session, cutoff: snapshot.request.cutoff,
      basis: snapshot.basis, units: { bounds: "USD", touches: "USD", timestamps: "epoch-ms", strength: "engine-score-not-probability" },
      coverage: { contiguousBars: bars.length, snapshotStatus: snapshot.status, evaluated: frame.status === "ready", prefixChecked: true },
      zones: frame.zones.map(active => ({ ...active, lifecycle: "active" })), events: frame.events,
      priorKnown: prefix.zones.map(prior => ({ id: prior.id, lower: prior.lower, upper: prior.upper })),
      disappearanceMeaning: "not-an-exit-or-role-reversal", interpretation: "technical-observation-not-trading-policy" };
  } catch (error) { return { status: "zones_unavailable", reason: publicError(error) }; }
}

async function snapshotFor(request, options) {
  const root = options.inputRoot ?? defaultInputRoot;
  await safeAgentPath(root, `${request.datasetId}/record.json`);
  const { payload } = await readRecord(root, request.datasetId);
  const manifest = normalizeManifest(payload);
  const selected = selectUniverse(manifest);
  const normalized = assembleSnapshot(manifest, selected, selected.ranked.map(({ listingId }) => {
    const series = payload.series.find(row => row.listingId === listingId);
    return normalizeSeries(series?.revision ? { ...series, basis: manifest.basis, bars: series.bars.filter(bar => bar.state !== "missing") } : null, listingId, manifest);
  }));
  if (canonicalJson(normalized) !== canonicalJson(payload)) fail("agent-snapshot-normalization-drift");
  if (payload.source.kind === "synthetic") {
    if (!verifiedFixture(payload)) fail("unverified-synthetic-provenance");
  } else requirePrivateEntitlement(payload.source, options.privateRights);
  return payload;
}

function plotContext(emissions, titles, day) {
  const timestamp = Date.parse(day);
  return titles.map(title => {
    const points = emissions.plots.filter(plot => plot.title === title && plot.time <= timestamp && Number.isFinite(plot.value));
    const last = points.findLast(plot => plot.time === timestamp);
    const previous = points.findLast(plot => plot.time < timestamp);
    return { title, value: last?.value ?? null, previous: previous?.value ?? null,
      previousDay: previous ? new Date(previous.time).toISOString().slice(0, 10) : null,
      unit: title.startsWith("RSI") ? "oscillator-0-100" : "USD", status: last ? "observed" : "unavailable" };
  });
}

async function analyzeSnapshot(snapshot, request, config, compiled) {
  const window = agentWindow(snapshot, request.listingId, config);
  const identity = { datasetId: request.datasetId, configHash: request.configHash, templateId: config.template.id,
    templateVersion: config.template.version, artifact: config.artifact, listingId: window.listing.listingId,
    symbol: window.listing.symbol, timeframe: "1d", session: snapshot.request.session, cutoff: snapshot.request.cutoff,
    calendarRevision: snapshot.calendar.revision, basis: snapshot.basis };
  const coverage = { snapshotStatus: snapshot.status, contiguousBars: window.contiguousBars, requiredBars: window.minimum,
    warmup: screenWarmupRows(config), missingSessions: window.missingSessions, universeIssues: snapshot.selection.issues };
  const context = { units: { open: "USD", high: "USD", low: "USD", close: "USD", volume: snapshot.basis.volume },
    bars: window.rows.slice(-(request.contextBars ?? 5)).map(({ day, open, high, low, close, volume }) => ({ day, open, high, low, close, volume })) };
  if (window.readiness !== "ready") return { status: window.readiness, identity, coverage, context, events: [], indicators: [], setups: { status: "unavailable", rows: [] } };
  const rows = window.rows.slice(-screenScanRows(config));
  const screenContext = await makeScreenContext(config, request.datasetId, request.listingId);
  const host = loopbackHost(() => config.inputs);
  const emissions = { plots: [] };
  const observedHost = { load: value => host.load(value), push: value => host.push(value), dispose: () => host.dispose(),
    async drain() { const frame = await host.drain(); ensureClean(frame); emissions.plots.push(...frame.plots); return frame; } };
  let step;
  try { [step] = await runScreen({ context: screenContext, compiled, rows, evaluateFrom: rows.length - 1, host: observedHost }); }
  catch { return { status: "engine-failure", identity, coverage, context, events: [], indicators: [], setups: { status: "unavailable", rows: [] } }; }
  const setupRows = window.rows.length >= SETUP_REQUIRED_BARS ? findSetups(window.rows) : [];
  return { status: step.eligibility !== "eligible" ? step.eligibility : step.events.some(event => event.hit) ? "hit" : "no-hit",
    identity, coverage, context, events: step.events,
    evidenceUnits: { value: config.template.family >= 4 ? "oscillator-0-100" : "USD", level: config.template.family >= 4 ? "oscillator-0-100" : "USD",
      previous: config.template.family >= 4 ? "oscillator-0-100" : "USD", previousLevel: config.template.family >= 4 ? "oscillator-0-100" : "USD", gap: "fraction", rvol: "ratio" },
    indicators: plotContext(emissions, ruleOverlay(config), snapshot.request.session),
    eventOnlyFields: { gap: "available-on-engine-event-only", rvol: "available-on-engine-event-only" },
    setups: { status: window.rows.length < SETUP_REQUIRED_BARS ? "warmup-unavailable" : setupRows.length ? "setup" : "no-setup",
      requiredBars: SETUP_REQUIRED_BARS,
      units: { level: "USD", close: "USD", age: "sessions", distanceAtr: "ATR14-multiples", swing: "fraction", rvol: "ratio" }, rows: setupRows },
    interpretation: "technical-observation-not-fundamental-thesis-or-buy-prediction" };
}

export async function verifyAgentCapture(outputRoot, directory, manifest, identity, { ffprobe = "ffprobe", ffmpeg = "ffmpeg" } = {}) {
  const name = relative(resolve(outputRoot), resolve(directory));
  await safeAgentPath(outputRoot, name, { directory: true });
  const stored = await boundedJson(await safeAgentPath(outputRoot, `${name}/manifest.json`), AGENT_LIMITS.resultBytes);
  if (canonicalJson(stored) !== canonicalJson(manifest) || manifest.dataDigest !== identity.datasetId || manifest.configHash !== identity.configHash ||
    manifest.templateId !== identity.templateId || manifest.session !== identity.session || manifest.ticker !== identity.symbol ||
    manifest.sourceHash !== identity.artifact.sourceHash || manifest.moduleHash !== identity.artifact.moduleHash) fail("agent-capture-identity-mismatch");
  if (manifest.schema !== 1 || manifest.files?.length !== 3 || !manifest.checkedFrames?.length ||
    manifest.checkedFrames.some(frame => frame.logo !== true || frame.labels !== true || frame.candles !== true ||
      typeof frame.marker !== "boolean" || !Number.isFinite(frame.delta) || frame.delta > 6)) fail("agent-capture-incomplete");
  const expected = ["chart.png", "replay.mp4", "source.png"];
  const refs = [];
  for (const filename of expected) {
    const row = manifest.files.find(file => file.file === filename);
    if (!row || !Number.isInteger(row.width) || !Number.isInteger(row.height) || row.width < 1 || row.width > 4000 || row.height < 1 || row.height > 4000 || !Number.isInteger(row.bytes) || row.bytes < 1 || row.bytes > 128 * 1024 * 1024) fail("agent-capture-invalid-file");
    const path = await safeAgentPath(outputRoot, `${name}/${filename}`);
    const info = await lstat(path);
    if (info.size !== row.bytes) fail("agent-capture-size-mismatch");
    const bytes = await readFile(path);
    if (textDigest(bytes) !== row.sha256) fail("agent-capture-hash-mismatch");
    if (filename.endsWith(".png")) {
      if (bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" || bytes.length < 24 || bytes.readUInt32BE(16) !== row.width || bytes.readUInt32BE(20) !== row.height) fail("agent-capture-png-mismatch");
      await decodeRgb(ffmpeg, path, row.width, row.height);
    } else {
      const last = manifest.frames?.at(-1);
      if (!last || !Number.isInteger(last.firstFrame) || !Number.isInteger(last.frames)) fail("agent-capture-frames-missing");
      await probeVideo(ffprobe, path, row.width, row.height, last.firstFrame + last.frames);
    }
    refs.push({ reference: `${name}/${filename}`, bytes: row.bytes, sha256: row.sha256, width: row.width, height: row.height,
      mediaType: filename.endsWith(".png") ? "image/png" : "video/mp4" });
  }
  return refs;
}

export async function agentAnalysis(raw, options = {}) {
  if (await realpath(process.cwd()) !== await realpath(labRoot)) fail("agent-lab-cwd-required");
  const request = checkedAgentRequest(raw);
  const pin = await agentSourceIdentity();
  if (request.command !== "capabilities" && canonicalJson(request.pin) !== canonicalJson(pin)) fail("agent-source-pin-mismatch");
  const result = await executeAgentAnalysis(request, options, pin);
  if (canonicalJson(await agentSourceIdentity()) !== canonicalJson(pin)) fail("agent-source-changed-during-call");
  return result;
}

async function executeAgentAnalysis(request, options, pin) {
  // Only installed registered artifacts are loaded; arbitrary source is never compiled.
  const compiled = await registeredAgentBundle(pin);
  if (request.command === "capabilities") return boundedResult({ contract: AGENT_CONTRACT, status: "complete", pin,
    timeframes: ["1d"], templates: await agentTemplates(), modifiers: ["rvol20-v1"], limits: AGENT_LIMITS,
    simulations: { selection: "fixed-registered-template-model-only", forward: false, optimize: false, arbitraryOrders: false },
    exports: { capture: await captureAvailability(), setupCard: { status: "unavailable", reason: "setup-renderer-has-no-scoped-display-and-decoded-frame-contract" } },
    zones: await optionalAgentZones(options.zones), readiness: { linuxCapture: "unmeasured", rights: "required-per-use", productionPin: "immutable-delivery-required" } });
  if (request.command === "zones") {
    const snapshot = await snapshotFor(request, options);
    const zones = await optionalAgentZones(options.zones, snapshot, request.listingId);
    const identity = { datasetId: request.datasetId, listingId: request.listingId, timeframe: "1d", session: snapshot.request.session, cutoff: snapshot.request.cutoff, calendarRevision: snapshot.calendar.revision, basis: snapshot.basis };
    return boundedResult({ contract: AGENT_CONTRACT, pin, status: zones.status, identity, zones });
  }
  const config = resolveConfig(request.templateId, request.rvol ?? false);
  if (await configDigest(config) !== request.configHash) fail("agent-config-hash-mismatch");
  const snapshot = await snapshotFor(request, options);
  const numeric = await analyzeSnapshot(snapshot, request, config, compiled);
  const result = { contract: AGENT_CONTRACT, pin, ...numeric, zones: await optionalAgentZones(options.zones, snapshot, request.listingId) };
  if (request.command === "analyze") return boundedResult(result);
  if (request.command === "simulate") {
    if (!["hit", "no-hit"].includes(numeric.status)) return boundedResult({ ...result, simulation: { status: "unavailable", reason: numeric.status } });
    const sessions = snapshot.calendar.sessions.filter(row => row.day >= snapshot.request.from && row.day <= snapshot.request.session);
    try { backtestWindow(config, sessions, snapshot.request.session); }
    catch { return boundedResult({ ...result, simulation: { status: "unavailable", reason: "backtest-insufficient-history" } }); }
    const simulation = await evaluateBacktest({ config, compiled, datasetId: request.datasetId, listingId: request.listingId,
      sessions, bars: snapshot.series.find(row => row.listingId === request.listingId).bars, d: snapshot.request.session });
    return boundedResult({ ...result, simulation: { ...simulation, status: simulation.baseline.status === "complete" ? "complete" : "refused",
      reason: simulation.baseline.incomplete?.reason ?? null, identity: numeric.identity,
      interpretation: "historical-simulation-not-portfolio-policy-or-real-fill", timing: "next-scheduled-session-open",
      limitations: ["no-dividends", "no-interest", "borrow-feasibility-unproven", "short-losses-can-exceed-equity", "not-out-of-sample-validation"] } });
  }
  if (!options.casesRoot || !options.outputRoot || !options.use) fail("agent-capture-operator-configuration-required");
  if (!Object.hasOwn(PROFILES, request.profile)) fail("capture-profile-unknown");
  await safeAgentPath(options.casesRoot, `${request.caseId}/record.json`);
  const record = await readRecord(options.casesRoot, request.caseId);
  const payload = record.payload;
  if (payload.datasetId !== request.datasetId || payload.listing.id !== request.listingId || payload.signal.configHash !== request.configHash ||
    payload.signal.day !== snapshot.request.session || payload.asOf !== snapshot.request.cutoff || canonicalJson(payload.basis) !== canonicalJson(snapshot.basis) ||
    canonicalJson(payload.config) !== canonicalJson(config) || payload.forwardData) fail("agent-case-identity-mismatch");
  const selectedBars = new Map(snapshot.series.find(series => series.listingId === request.listingId).bars.map(bar => [bar.day, bar]));
  const selectedSessions = new Map(snapshot.calendar.sessions.map(session => [session.day, session]));
  if (payload.data.bars.some(bar => canonicalJson(selectedBars.get(bar.day) ?? null) !== canonicalJson(bar)) ||
    payload.data.sessions.some(session => canonicalJson(selectedSessions.get(session.day) ?? null) !== canonicalJson(session))) fail("agent-case-snapshot-mismatch");
  sessionPlan(payload);
  const intended = { ...options.use, disclosures: ["still", "video", "market-values", "code"] };
  await authorizeCase(record, intended, options);
  if (await realpath(resolve(options.outputRoot)) !== resolve(options.outputRoot)) fail("agent-symlink-root");
  const { directory, manifest } = await captureCase(record, { compiled, output: options.outputRoot, profileName: request.profile,
    use: options.use, approvals: options.approvals, confirmed: options.confirmed, privateRights: options.privateRights });
  const artifacts = await verifyAgentCapture(options.outputRoot, directory, manifest, numeric.identity);
  await authorizeCase(record, intended, options);
  return boundedResult({ ...result, capture: { status: "complete", caseId: record.id, identity: numeric.identity, artifacts } });
}

function boundedResult(value) {
  if (Buffer.byteLength(canonicalJson(value)) > AGENT_LIMITS.resultBytes) fail("agent-result-limit");
  return value;
}

async function main() {
  const { values } = parseArgs({ options: { config: { type: "string" } } });
  // Launcher-controlled configuration only. Never expose this argument as a tool
  // parameter; it contains local roots/current approvals, not executable hooks.
  const options = values.config ? await boundedJson(resolve(values.config), 65_536) : {};
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > AGENT_LIMITS.requestBytes) fail("agent-request-limit");
    chunks.push(chunk);
  }
  const result = await agentAnalysis(parseAgentRequest(Buffer.concat(chunks).toString("utf8")), options);
  console.log(canonicalJson(result));
  if (["partial-input", "warmup-unavailable", "volume-unavailable"].includes(result.status) || result.simulation?.baseline?.status === "incomplete") process.exitCode = 2;
  if (result.status === "engine-failure") process.exitCode = 1;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.log(canonicalJson({ contract: AGENT_CONTRACT, status: "refused", reason: publicError(error) })); process.exitCode = 1; });
}
