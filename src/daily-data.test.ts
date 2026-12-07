import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { exchangeDay, freezeDailySnapshot, normalizeManifest, normalizeSeries, selectUniverse } from "./daily-data.ts";
import { FIXTURE_DAY, scannerFixture } from "./scanner-fixture.ts";
import { collectDailyInput, fixtureSnapshot, packageSource, requirePrivateEntitlement } from "../scripts/daily-input.mjs";
import { digest, publicError, readRecord, storeRecord } from "../scripts/local-records.mjs";

function realManifest(count = 2) {
  const { manifest } = scannerFixture();
  manifest.source = { ...manifest.source, kind: "real" };
  const seed = manifest.universe.members[0];
  manifest.universe.members = Array.from({ length: count }, (_, i) => {
    const id = String(i).padStart(3, "0");
    return { ...seed, issuerId: `issuer-${id}`, listingId: `listing-${id}`, issuerCapUsd: i < 2 ? 10_000 : 10_000 - i };
  }).reverse();
  return manifest;
}

test("point-in-time primary US common listing selection, stable cap ties and exact top-500 boundary", () => {
  const manifest = realManifest(501);
  const members = manifest.universe.members;
  const primary = members.find(x => x.issuerId === "issuer-000")!;
  members.push({ ...primary, listingId: "another-class", primary: false });
  for (const kind of ["etf", "fund", "preferred", "adr", "otc"] as const) members.push({ ...primary, kind, listingId: kind, issuerId: kind, issuerCapUsd: 99_999 });
  const ids = new Set<string>();
  const snapshot = freezeDailySnapshot(normalizeManifest(manifest), id => { ids.add(id); return null; });
  assert.equal(snapshot.selection.issues.length, 0);
  assert.equal(ids.size, 500);
  assert.deepEqual(snapshot.selection.ranked.slice(0, 2).map(x => x.listingId), ["listing-000", "listing-001"]);
  assert.equal(snapshot.selection.ranked.at(-1)?.listingId, "listing-499");
  assert.equal(ids.has("listing-500"), false);
  assert.equal(snapshot.status, "partial");
});

test("late or ambiguous issuer evidence and stale universes remain partial", () => {
  const manifest = realManifest();
  const members = manifest.universe.members;
  members[0].availableAt = "2026-04-23T00:00:00.000Z";
  members.push({ ...members[1], listingId: "second-primary" });
  const selected = selectUniverse(normalizeManifest(manifest));
  assert.deepEqual(selected.issues.map(x => x.reason), ["ambiguous-primary", "unknown-eligibility", "underfilled-universe"]);
  const had = normalizeManifest(realManifest());
  had.universe.effectiveSession = "2026-04-21";
  assert.equal(selectUniverse(had).ranked.length, 2);
  had.universe.effectiveSession = "2026-04-20";
  had.universe.availableAt = "2026-04-23T20:00:00.000Z";
  assert.deepEqual(selectUniverse(had).issues.map(x => x.reason), ["stale-universe", "late-universe", "underfilled-universe"]);
});

test("calendar uses absolute session times including early close, holiday, DST and NY date", () => {
  const { manifest } = scannerFixture();
  const find = (day: string) => manifest.calendar.sessions.find(x => x.day === day)?.closeAt;
  assert.equal(find("2025-11-28"), "2025-11-28T18:00:00.000Z");
  assert.equal(find("2025-11-27"), undefined);
  assert.equal(find("2026-04-18"), undefined);
  assert.equal(find("2026-03-06"), "2026-03-06T21:00:00.000Z");
  assert.equal(find("2026-03-09"), "2026-03-09T20:00:00.000Z");
  assert.equal(exchangeDay("2026-04-23T01:00:00Z"), FIXTURE_DAY);
  manifest.request = { ...manifest.request, session: "2025-11-28", cutoff: "2025-11-28T17:59:59Z" };
  assert.throws(() => normalizeManifest(manifest), /session-not-available-at-cutoff/);
});

test("bar confirmation, timing, zero versus unknown volume, gaps and malformed rows", () => {
  const { manifest, series: [series] } = scannerFixture();
  const last = series.bars.at(-1)!;
  const prior = series.bars.at(-2)!;
  const parse = (bars: unknown[]) => normalizeSeries({ ...series, bars }, series.listingId, manifest).bars.slice(-2);
  assert.deepEqual(parse([{ ...last, availableAt: "2026-04-23T00:00:00Z" }]), [prior.day, last.day].map(day => ({ day, state: "missing" })));
  assert.deepEqual(parse([{ ...prior, volume: 0 }, { ...last, state: "provisional", volume: null }]), [
    { ...prior, volume: 0 }, { ...last, state: "provisional", volume: null },
  ]);
  assert.throws(() => parse([last, last]), /invalid-series-session-order/);
  assert.throws(() => parse([{ ...last, day: "2026-04-18" }]), /invalid-series-session-order/);
  assert.throws(() => parse([{ ...last, low: 105 }]), /invalid-series-ohlc/);
  assert.throws(() => parse([{ ...last, volume: undefined }]), /invalid-series-volume/);
  assert.throws(() => parse([{ ...last, availableAt: "2026-04-22T00:00:00Z" }]), /final-before-session-close/);
  assert.throws(() => normalizeSeries({ ...series, basis: { ...series.basis, volume: "as-traded-shares" } }, series.listingId, manifest), /series-basis-or-listing-mismatch/);
  assert.throws(() => normalizeManifest({ ...manifest, basis: { ...manifest.basis, corporateActions: "unknown" } }), /unsupported-price-basis/);
  assert.throws(() => normalizeManifest({ ...manifest, source: { ...manifest.source, revision: undefined } }), /invalid-identifier/);
});

test("fixture pins 200+252 observations, no earlier upside break and the intended D row", () => {
  const snapshot = fixtureSnapshot();
  assert.equal(snapshot.status, "complete");
  const [a, b] = snapshot.series;
  for (const { bars } of [a, b]) {
    assert.ok(bars.length >= 452);
    assert.ok(bars.slice(-252, -1).every(row => row.state === "final" && row.close < row.high));
  }
  const prior = a.bars.slice(-21, -1);
  assert.ok(prior.every(row => row.state === "final" && row.high === 100 && row.volume === 1_000_000));
  const d = a.bars.at(-1)!;
  assert.equal(d.state, "final");
  if (d.state === "final") assert.deepEqual([d.day, d.open, d.high, d.low, d.close, d.volume], [FIXTURE_DAY, 99.5, 104, 99, 103, 1_800_000]);
});

test("no-key package equals the fixture, untrusted relabel and unauthorized reads are refused", async t => {
  const path = await mkdtemp(join(tmpdir(), "lab-package-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const seed = scannerFixture();
  await mkdir(join(path, "series"));
  await writeFile(join(path, "manifest.json"), JSON.stringify(seed.manifest));
  for (const row of seed.series) await writeFile(join(path, "series", `${row.listingId}.json`), JSON.stringify(row));
  assert.equal(digest(await collectDailyInput(packageSource(path))), digest(fixtureSnapshot()));
  const source = { ...seed.manifest.source, kind: "real" };
  let reads = 0;
  const adapter = { manifest: () => ({ ...seed.manifest, source }), series: () => { reads++; return null; } };
  await assert.rejects(collectDailyInput(adapter), /private-entitlement-required/);
  assert.equal(reads, 0);
  const grant = { schema: 1, provider: source.provider, dataset: source.dataset, revision: source.revision, fetch: true, cache: true, compute: true,
    validFrom: "2026-01-01T00:00:00Z", validUntil: "2027-01-01T00:00:00Z", reference: "local-only" };
  requirePrivateEntitlement(source, grant, Date.parse("2026-12-01T00:00:00Z"));
  assert.throws(() => requirePrivateEntitlement(source, { ...grant, revision: "different" }, Date.parse("2026-12-01")), /private-entitlement-required/);
  await assert.rejects(collectDailyInput({ manifest: () => seed.manifest, series: () => null }), /unverified-synthetic-provenance/);
  await assert.rejects(collectDailyInput({ manifest: () => new Promise(() => {}) }, { timeoutMs: 5 }), /adapter-deadline/);
  assert.equal(publicError(new Error("sensitive-value")), "local-operation-failed");
});

test("immutable digest records: correction, race, interrupted write and unwhitelisted fields", async t => {
  const root = await mkdtemp(join(tmpdir(), "lab-daily-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = normalizeManifest({ ...scannerFixture().manifest, token: "sensitive-value" });
  assert.ok(!JSON.stringify(manifest).includes("sensitive-value"));
  const payload = fixtureSnapshot();
  await assert.rejects(storeRecord(root, payload, { beforeFinalize: () => { throw new Error("interrupted"); } }));
  assert.deepEqual(await readdir(root), []);
  const [first, raced] = await Promise.all([storeRecord(root, payload), storeRecord(root, payload)]);
  assert.equal(first.id, raced.id);
  const revision = structuredClone(payload);
  revision.source.revision = "v2";
  const corrected = revision.series[0].bars.at(-1)!;
  if (corrected.state === "final") { corrected.revision = "v2"; corrected.close = 102; }
  const second = await storeRecord(root, revision);
  assert.notEqual(first.id, second.id);
  assert.equal((await readRecord(root, first.id)).payload.source.revision, "v1");
  await writeFile(join(root, second.id, "record.json"), JSON.stringify({ ...second, payload }));
  await assert.rejects(readRecord(root, second.id), /record-digest-mismatch/);
});
