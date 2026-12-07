import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { captureCase, publishCapture, readCaptureSource } from "../scripts/capture-scanner-case.mjs";
import { assertFrameParity, captureProfile, mediaVersions, sessionPlan, verifyStream } from "../scripts/capture-verification.mjs";
import { fixtureSnapshot } from "../scripts/daily-input.mjs";
import { digest } from "../scripts/local-records.mjs";
import { buildScannerDemo } from "../scripts/scanner-demo.mjs";
import { compileScreens } from "../scripts/screen-host.mjs";
import { extendSelectedCase, planForward } from "../scripts/select-scanner-case.mjs";

const seed = (async () => {
  const compiled = await compileScreens();
  const { cases } = await buildScannerDemo(compiled);
  return { compiled, golden: cases.find(c => c.payload.config.template.id === "channel-20-up")! };
})();
const use = { audience: "public", channel: "test", territory: "local", purpose: "fixture audit" };
async function temporary(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "lab-media-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("capture pins exact source bytes and names missing FFmpeg and stream failures", async t => {
  const { golden } = await seed;
  const src = await readCaptureSource(golden.payload.config);
  assert.equal(src.sourceHash, golden.payload.config.artifact.sourceHash);
  assert.match(src.excerpt[0].lines.join("\n"), /previous <= oldUpper/);
  assert.match(src.excerpt.at(-1)!.lines.join("\n"), /barstate.isconfirmed/);
  const root = await temporary(t);
  const changed = join(root, "wrong.chart.ts");
  await writeFile(changed, `${src.source}\n`);
  await assert.rejects(readCaptureSource(golden.payload.config, changed), /capture-source-hash-mismatch/);
  await assert.rejects(mediaVersions(join(root, "uninstalled-encoder"), "not-invoked"), /capture-missing-ffmpeg/);
  const stream = { codec_name: "h264", pix_fmt: "yuv420p", width: 720, height: 2160, r_frame_rate: "24/1", avg_frame_rate: "24/1", time_base: "1/24000", nb_frames: "72" };
  assert.equal(verifyStream(stream, 720, 2160, 72), stream);
  assert.throws(() => verifyStream({ ...stream, nb_frames: "71" }, 720, 2160, 72), /capture-video-stream-mismatch/);
  assert.throws(() => captureProfile("compact", 240), /capture-invalid-dimensions/);
});

test("frame plan dwells before and at D and refuses a mismatched run, stale or skipped date, marker, or order", async () => {
  const { golden } = await seed;
  const [pre, d] = sessionPlan(golden.payload);
  assert.deepEqual([pre.day, d.day], ["2026-04-21", "2026-04-22"]);
  assert.equal(pre.firstFrame, 0);
  assert.equal(d.firstFrame, pre.frames);
  assert.equal(d.ended, true);
  const frame = { ready: true, caseId: golden.id, scanId: golden.payload.scanId, day: d.day, bars: d.bars, ended: true,
    marker: { id: golden.payload.signal.id, day: d.day }, order: "pending", fills: 0, xMin: d.bars - 32.5, xMax: d.bars - .5, yMin: 97, yMax: 105 };
  assert.equal(assertFrameParity(frame, golden, d).marker.id, golden.payload.signal.id);
  assert.throws(() => assertFrameParity({ ...frame, caseId: "another" }, golden, d), /capture-run-mismatch/);
  assert.throws(() => assertFrameParity({ ...frame, day: "2026-04-23" }, golden, d), /capture-unexpected-date-advance/);
  assert.throws(() => assertFrameParity({ ...frame, day: pre.day }, golden, d), /capture-unexpected-date-advance/);
  assert.throws(() => assertFrameParity({ ...frame, marker: null }, golden, d), /capture-marker-mismatch/);
  assert.throws(() => assertFrameParity({ ...frame, order: "flat", fills: 1 }, golden, d), /capture-order-state-mismatch/);
});

test("historical recording plan includes every declared session through H, but its still remains at D", async () => {
  const { compiled, golden } = await seed;
  const h = "2026-04-24";
  const forward = fixtureSnapshot(h);
  const selection = await planForward(golden, { through: h, calendar: forward.calendar, decidedAt: golden.payload.selection.decidedAt });
  const historical = await extendSelectedCase(golden, selection, { compiled, loadForwardDataset: async () => ({ id: digest(forward), payload: forward }) });
  const plan = sessionPlan(historical.payload);
  assert.deepEqual(plan.map(p => [p.day, p.ended, p.fills]), [
    ["2026-04-21", false, 0], ["2026-04-22", false, 0], ["2026-04-23", false, 1], [h, true, 0],
  ]);
  assert.equal(plan[1].phase, "signal");
  assert.equal(plan[1].order, "pending");
});

test("attempted media failures preserve unrelated folders; only complete sets publish atomically", async t => {
  const root = await temporary(t);
  const old = join(root, "older-output");
  await mkdir(old);
  await writeFile(join(old, "keep"), "do not change");
  await assert.rejects(publishCapture(root, "fixture", async stage => {
    await writeFile(join(stage, "chart.png"), "partial");
    assert.ok(!(await readdir(root)).includes("fixture"));
    await assert.rejects(publishCapture(root, "fixture", async () => assert.fail("overlap")), /capture-output-busy/);
    throw new Error("encoder refused");
  }), /encoder refused/);
  await assert.rejects(publishCapture(root, "fixture", async stage => {
    await writeFile(join(stage, "manifest.json"), "partial");
  }), /capture-output-incomplete/);
  assert.deepEqual(await readdir(root), ["older-output"]);
  const result = await publishCapture(root, "fixture", async stage => {
    for (const name of ["chart.png", "manifest.json", "replay.mp4", "source.png"]) await writeFile(join(stage, name), "test stub");
  });
  assert.equal(result, join(root, "fixture"));
  assert.equal(await readFile(join(old, "keep"), "utf8"), "do not change");
  await assert.rejects(publishCapture(root, "fixture", async () => assert.fail("overwrite")), /capture-output-exists/);
});

test("unapproved real and partial public cases refuse before starting a browser or touching output", async t => {
  const { golden } = await seed;
  const parent = await temporary(t);
  const output = join(parent, "not-created");
  // The entirely fictional fixture is relabelled only inside this denial test.
  const real = { ...golden.payload, source: { ...golden.payload.source, kind: "real" }, scope: "top-500", rights: "private-use-only", rightsRef: "a".repeat(64) };
  const license = { schema: 1, provider: real.source.provider, dataset: real.source.dataset, revision: real.source.revision, fetch: true, cache: true, compute: true,
    validFrom: "2000-01-01T00:00:00Z", validUntil: "2099-01-01T00:00:00Z", reference: "fictional test reference" };
  await assert.rejects(captureCase({ id: digest(real), payload: real }, { use, output }), /private-entitlement-required/);
  await assert.rejects(captureCase({ id: digest(real), payload: real }, { use, output, privateRights: license, confirmed: true }), /real-display-approval-required/);
  const partial = { ...golden.payload, scanStatus: "partial" };
  await assert.rejects(captureCase({ id: digest(partial), payload: partial }, { use, output }), /partial-case-not-public/);
  assert.deepEqual(await readdir(parent), []);
});
