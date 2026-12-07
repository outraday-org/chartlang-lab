import { mkdir, rmdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";
import { isDayKey } from "../src/candle-fixture.ts";
import { fail, normalizeCalendar } from "../src/daily-data.ts";
import { pollClosingInput, scanSnapshot, scheduleWindow } from "../src/daily-scan.ts";
import { CATALOG, resolveConfig } from "../src/signal-catalog.ts";
import { makeScreenContext, runScreen } from "../src/signal-evaluation.ts";
import { cacheRoot, collectDailyInput, fixtureSnapshot, packageSource, readDailyInput, requirePrivateEntitlement, storeDailyInput, verifiedFixture } from "./daily-input.mjs";
import { boundedJson, digest, publicError, readRecord, storeRecord } from "./local-records.mjs";
import { compileScreens, loopbackHost } from "./screen-host.mjs";

export const scanRoot = join(cacheRoot, "scan-runs");
const lockRoot = join(cacheRoot, "scan-locks");
export const configsFor = (ids = CATALOG.map(c => c.id), rvol = false) => ids.map(id => resolveConfig(id, rvol));
export const readScan = (id, root = scanRoot) => readRecord(root, id);

export async function scanDaily(snapshot, session, configs, { compiled, rights } = {}) {
  if (snapshot.request.session !== session) fail("dataset-session-mismatch");
  if (snapshot.source.kind === "synthetic") {
    if (!verifiedFixture(snapshot)) fail("unverified-synthetic-provenance");
  } else requirePrivateEntitlement(snapshot.source, rights);
  const datasetId = digest(snapshot);
  const bundle = compiled ?? await compileScreens();
  return scanSnapshot(snapshot, datasetId, session, configs, async (id, config, rows) => {
    const context = await makeScreenContext(config, datasetId, id);
    const [step] = await runScreen({ context, compiled: bundle, rows, evaluateFrom: rows.length - 1, host: loopbackHost(() => config.inputs) });
    return step;
  });
}

export async function withScanLock(session, operation, root = lockRoot) {
  if (!isDayKey(session)) fail("invalid-session-date");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const lock = join(root, session);
  try { await mkdir(lock, { mode: 0o700 }); }
  catch (error) { if (error.code === "EEXIST") fail("scan-already-running"); throw error; }
  try { return await operation(); }
  finally { await rmdir(lock); }
}

export function scanExit(status) {
  return { complete: 0, "not-a-session": 3, "not-ready": 4, partial: 2, failed: 1 }[status] ?? 1;
}

// Walk actual exchange sessions, not calendar days. Never turn a partial scan
// or a missing package into a claim that a session had no hits.
export async function scanRecentSessions(sessions, scan, limit = 5) {
  const checked = [];
  for (const day of sessions.slice(-limit).reverse()) {
    const result = await scan(day);
    checked.push({ day, status: result?.status ?? "missing-package", ...(result ? { id: result.id, hits: result.hits } : {}) });
    if (result?.status === "complete" && result.hits > 0) {
      return { status: "complete", selection: day === sessions.at(-1) ? "latest" : "historical", day, candidate: result, checked };
    }
  }
  const status = checked.some(row => row.status === "failed") ? "failed" :
    checked.some(row => row.status === "partial") ? "partial" :
    checked.some(row => row.status === "missing-package") ? "not-ready" : "complete";
  return { status, selection: null, day: sessions.at(-1), candidate: null, checked };
}

async function main(args) {
  const start = performance.now();
  let parsed;
  try { parsed = parseArgs({ args, options: { fixture: { type: "boolean" }, dataset: { type: "string" }, session: { type: "string" },
    "after-close": { type: "boolean" }, recent: { type: "boolean" }, feed: { type: "string" }, calendar: { type: "string" }, rights: { type: "string" },
    template: { type: "string", multiple: true }, rvol: { type: "boolean" } } }).values; }
  catch { fail("scan-invalid-arguments"); }
  const { fixture, dataset, session, feed, calendar: calendarPath, rights: rightsPath, template, rvol, recent, "after-close": afterClose } = parsed;
  if ([fixture, dataset, afterClose, recent].filter(Boolean).length !== 1) fail("scan-select-one-input-mode");
  const configs = configsFor(template, rvol);
  const rights = rightsPath ? await boundedJson(resolve(rightsPath), 16_384) : undefined;
  let compiled;
  const save = async (snapshot, day) => {
    compiled ??= await compileScreens();
    const ledger = await scanDaily(snapshot, day, configs, { compiled, rights });
    await storeDailyInput(snapshot);
    const { id } = await storeRecord(scanRoot, ledger);
    return { id, status: ledger.status, day, hits: ledger.hits.length, coverage: ledger.coverage.sessions };
  };
  const readFeedDay = async (day, timeoutMs = 60_000) => {
    try { return await collectDailyInput(packageSource(resolve(feed, day)), { rights, timeoutMs }); }
    catch (error) { if (error.code === "ENOENT") return null; throw error; }
  };
  let result;
  if (recent) {
    if (!isDayKey(session) || !feed || !calendarPath || !rightsPath) fail("recent-session-feed-calendar-and-rights-required");
    const now = Date.now();
    const calendar = normalizeCalendar(await boundedJson(resolve(calendarPath), 2 * 1024 * 1024));
    const target = calendar.sessions.find(row => row.day === session);
    if (!target || Date.parse(target.closeAt) > now || Date.parse(calendar.availableAt) > now) fail("recent-session-not-available");
    result = await scanRecentSessions(calendar.sessions.filter(row => row.day <= session).map(row => row.day), day => withScanLock(day, async () => {
      const snapshot = await readFeedDay(day);
      if (!snapshot) return null;
      if (snapshot.source.kind !== "real" || snapshot.selection.scope !== "top-500") fail("recent-real-data-required");
      if (snapshot.request.session !== day || Date.parse(snapshot.request.cutoff) > now ||
        snapshot.calendar.revision !== calendar.revision ||
        snapshot.calendar.sessions.find(row => row.day === day)?.closeAt !== calendar.sessions.find(row => row.day === day)?.closeAt) fail("recent-feed-session-mismatch");
      return save(snapshot, day);
    }));
  } else if (afterClose) {
    if (session || !feed || !calendarPath) fail("schedule-feed-and-calendar-required");
    const calendar = normalizeCalendar(await boundedJson(resolve(calendarPath), 2 * 1024 * 1024));
    const window = scheduleWindow(calendar, Date.now());
    if (window.status !== "ready") result = window;
    else result = await withScanLock(window.day, async () => {
      const available = await pollClosingInput(calendar, { now: Date.now, wait }, async (day, timeoutMs) => {
        try {
          const snapshot = await readFeedDay(day, Math.min(timeoutMs, 60_000));
          if (snapshot && snapshot.source.kind !== "real") fail("scheduled-scan-real-data-required");
          return snapshot;
        } catch (error) { if (error.message === "adapter-deadline") return null; throw error; }
      });
      if (available.status !== "ready") return available;
      return { ...await save(available.snapshot, available.day), ...(available.reason ? { reason: available.reason } : {}) };
    });
  } else {
    if (!isDayKey(session) || feed || calendarPath) fail("scan-explicit-session-required");
    result = await withScanLock(session, async () => {
      let snapshot;
      if (fixture) {
        try { snapshot = fixtureSnapshot(session); }
        catch { return { status: "not-a-session", day: session, reason: "closed-fixture-calendar-day" }; }
      } else snapshot = (await readDailyInput(dataset)).payload;
      return save(snapshot, session);
    });
  }
  console.log(JSON.stringify({ ...result, elapsedMs: Math.round(performance.now() - start) }));
  process.exitCode = scanExit(result.status);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(JSON.stringify({ status: "failed", reason: publicError(error) })); process.exitCode = 1; });
}
