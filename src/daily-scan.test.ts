import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fixtureSnapshot } from "../scripts/daily-input.mjs";
import { digest } from "../scripts/local-records.mjs";
import { configsFor, scanDaily, scanExit, scanRecentSessions, withScanLock } from "../scripts/scan-daily.mjs";
import { pollClosingInput, scanSnapshot, scheduleWindow } from "./daily-scan.ts";
import { FIXTURE_DAY } from "./scanner-fixture.ts";
import { GOLDEN_TEMPLATE } from "./signal-catalog.ts";

const seed = fixtureSnapshot();
const configs = configsFor();
const golden = configsFor([GOLDEN_TEMPLATE]);
const quiet = async (_id, _config, rows) => ({ day: rows.at(-1).day, eligibility: "eligible" as const, events: [] });

test("recent scan prefers the latest completed session with a hit", async () => {
  const days = ["2026-04-17", "2026-04-20", "2026-04-21", FIXTURE_DAY];
  const latest = await scanRecentSessions(days, async day => ({ id: day, status: "complete", hits: 1 }));
  assert.equal(latest.selection, "latest");
  assert.deepEqual(latest.checked.map(row => row.day), [FIXTURE_DAY]);

  const older = await scanRecentSessions(days, async day => day === FIXTURE_DAY ? { id: day, status: "partial", hits: 2 } :
    day === "2026-04-21" ? null : { id: day, status: "complete", hits: 1 });
  assert.equal(older.selection, "historical");
  assert.equal(older.day, "2026-04-20");
  assert.deepEqual(older.checked.map(row => row.status), ["partial", "missing-package", "complete"]);

  const absent = await scanRecentSessions(days, async day => day === FIXTURE_DAY ? null : { id: day, status: "complete", hits: 0 });
  assert.equal(absent.status, "not-ready");
  assert.equal(absent.candidate, null);
});

test("real scan has a deterministic golden hit and lower-ranked no-hit roster", async () => {
  const first = await scanDaily(seed, FIXTURE_DAY, configs);
  const second = await scanDaily(seed, FIXTURE_DAY, [...configs].reverse());
  assert.equal(first.status, "complete");
  assert.equal(digest(first), digest(second));
  const hit = first.hits.find(h => h.event.templateId === GOLDEN_TEMPLATE)!;
  assert.equal(hit.symbol, "LAB-SIM-A");
  assert.equal(hit.event.evidence.value, 103);
  assert.equal(hit.event.evidence.level, 100);
  assert.ok(first.listings[1].outcomes.every(o => o.state === "no-hit"));
});

test("exact session, per-config lookback, missing versus provisional and eligible zero hits", async () => {
  const snapshot = structuredClone(seed);
  await assert.rejects(scanSnapshot(snapshot, "id", "2026-04-21", golden, quiet), /dataset-session-mismatch/);
  assert.equal((await scanSnapshot(snapshot, "id", FIXTURE_DAY, golden, quiet)).status, "complete");
  snapshot.series[0].bars.splice(-30, 1);
  snapshot.series[1].bars.at(-1)!.state = "provisional";
  snapshot.series.reverse();
  snapshot.selection.ranked.reverse();
  const scan = await scanSnapshot(snapshot, "id", FIXTURE_DAY, configs, quiet);
  assert.equal(scan.status, "partial");
  assert.equal(scan.coverage.sessions.provisional, 1);
  assert.equal(scan.coverage.configs.find(c => c.key === "channel-20-up@1")?.evaluated, 1);
  assert.equal(scan.coverage.configs.find(c => c.key === "channel-55-up@1")?.reasons.lookback, 1);
  snapshot.series.find(s => s.listingId === "lab-listing-A")!.bars.pop();
  const none = await scanSnapshot(snapshot, "id", FIXTURE_DAY, configs, quiet);
  assert.equal(none.coverage.sessions.missing, 1);
  assert.ok(none.coverage.configs.every(c => c.evaluated === 0));
  assert.equal(none.status, "partial");
  const failed = await scanSnapshot(seed, "id", FIXTURE_DAY, golden, async () => { throw new Error("fault"); });
  assert.equal(failed.status, "failed");
  assert.equal(failed.coverage.configs[0].reasons["engine-failure"], 2);
});

test("shuffled reads and post-session rows cannot change the comparator or scan evidence", async () => {
  const snapshot = structuredClone(seed);
  snapshot.series.reverse();
  snapshot.selection.ranked.reverse();
  snapshot.series[1].bars.push({ ...snapshot.series[1].bars.at(-1)!, day: "2026-04-23", close: 9999 });
  const evaluate = async (id, config, rows) => ({ day: rows.at(-1).day, eligibility: "eligible" as const,
    events: [{ id: `${id}-${config.key}`, hit: true, evidence: { value: rows.at(-1).close } }] });
  assert.deepEqual(await scanSnapshot(seed, "id", FIXTURE_DAY, configs, evaluate), await scanSnapshot(snapshot, "id", FIXTURE_DAY, [...configs].reverse(), evaluate));
});

test("scheduler uses NY day, early close, holiday, DST, retry deadline and never retargets", async () => {
  const { calendar } = seed;
  const at = Date.parse;
  assert.equal(scheduleWindow(calendar, at("2025-11-27T18:30Z")).status, "not-a-session");
  assert.equal(scheduleWindow(calendar, at("2025-11-28T18:29Z")).status, "not-ready");
  assert.equal(scheduleWindow(calendar, at("2025-11-28T18:30Z")).status, "ready");
  assert.equal(scheduleWindow(calendar, at("2026-03-06T20:45Z")).status, "not-ready");
  assert.equal(scheduleWindow(calendar, at("2026-03-09T20:45Z")).status, "ready");
  let now = at("2026-04-22T20:29Z");
  const clock = { now: () => now, wait: async (ms: number) => { now += ms; } };
  const calls: string[] = [];
  const noFeed = async (day: string) => { calls.push(day); return null; };
  assert.equal((await pollClosingInput(calendar, clock, noFeed)).status, "not-ready");
  assert.equal(calls.length, 0);
  now = at("2026-04-22T20:30Z");
  const end = await pollClosingInput(calendar, clock, noFeed, 30 * 60_000);
  assert.equal(end.status, "not-ready");
  assert.equal(now, at("2026-04-22T22:00Z"));
  assert.deepEqual(calls, Array(3).fill(FIXTURE_DAY));
  assert.equal((await pollClosingInput(calendar, clock, noFeed)).status, "not-ready");
  assert.equal(calls.length, 3);
  now = at("2026-04-22T20:30Z");
  await assert.rejects(pollClosingInput(calendar, clock, async () => fixtureSnapshot("2026-04-21")), /scheduler-feed-session-mismatch/);
  const live = structuredClone(seed);
  live.request.mode = "live";
  assert.equal((await pollClosingInput(calendar, clock, async () => live)).status, "ready");
  assert.equal(now, at("2026-04-22T21:00Z"));
});

test("session locks reject overlap and do not leave a lock on ordinary failure", async t => {
  const root = await mkdtemp(join(tmpdir(), "lab-scan-lock-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await assert.rejects(withScanLock(FIXTURE_DAY, async () => {
    await assert.rejects(withScanLock(FIXTURE_DAY, async () => assert.fail("ran overlap"), root), /scan-already-running/);
    throw new Error("interrupted");
  }, root), /interrupted/);
  assert.deepEqual(await readdir(root), []);
  assert.deepEqual(["complete", "partial", "failed", "not-a-session", "not-ready"].map(scanExit), [0, 2, 1, 3, 4]);
});
