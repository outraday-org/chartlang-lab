import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { canonicalJson, fail } from "../src/daily-data.ts";
import { selectedSource } from "../src/case-media.ts";
import { screenSource } from "../src/signal-catalog.ts";
import { validateCase } from "../src/scanner-case.ts";
import { authorizeCase, evaluateDisplayRights } from "./case-permissions.mjs";
import { casesRoot } from "./select-scanner-case.mjs";
import { boundedJson, digest, publicError, readRecord, textDigest } from "./local-records.mjs";
import { buildScannerDemo } from "./scanner-demo.mjs";
import { compileScreens } from "./screen-host.mjs";
import { renderCase, repo } from "./capture-browser.mjs";
import { captureProfile, decodeRgb, FPS, mediaTool, mediaVersions, probeVideo, sessionPlan, TIMEBASE,
  verifyDecodedFrame, verifySourcePixels } from "./capture-verification.mjs";

const defaultRoot = join(repo, "captures");
const filenames = ["chart.png", "manifest.json", "replay.mp4", "source.png"];
const hex = /^[a-f0-9]{64}$/;
const pathExists = path => lstat(path).then(() => true, error => { if (error.code === "ENOENT") return false; throw error; });
const own = (base, child) => { const name = relative(base, child); return name === "" || !isAbsolute(name) && name !== ".." && !name.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`); };

// Check the nearest existing parent as well as the final path, so a symlink
// cannot put licensed output in a public asset directory.
async function resolveNewPath(path) {
  try { return await realpath(path); }
  catch (error) { if (error.code !== "ENOENT" || dirname(path) === path) throw error; return join(await resolveNewPath(dirname(path)), relative(dirname(path), path)); }
}

async function checkedOutput(directory, isReal) {
  if (!directory && isReal) fail("capture-real-output-directory-required");
  const root = await resolveNewPath(resolve(directory ?? defaultRoot));
  const project = await realpath(repo);
  if (own(project, root) && (isReal || !own(join(project, "captures"), root))) fail("capture-output-not-private");
  await mkdir(root, { mode: 0o700, recursive: true });
  if (await realpath(root) !== root || isReal && (await stat(root)).mode & 0o077) fail("capture-output-not-private");
  return root;
}

export async function publishCapture(root, name, build) {
  if (!/^[a-z0-9][a-z0-9-]{0,110}$/.test(name)) fail("capture-invalid-output-name");
  const lock = join(root, `.capture-lock-${name}`);
  const destination = join(root, name);
  try { await mkdir(lock, { mode: 0o700 }); }
  catch (error) { if (error.code === "EEXIST") fail("capture-output-busy"); throw error; }
  let stage;
  try {
    if (await pathExists(destination)) fail("capture-output-exists");
    stage = await mkdtemp(join(root, ".capture-staging-"));
    await build(stage);
    if (canonicalJson((await readdir(stage)).sort()) !== canonicalJson(filenames)) fail("capture-output-incomplete");
    if (await pathExists(destination)) fail("capture-output-exists");
    await rename(stage, destination);
    return destination;
  } finally {
    try { if (stage) await rm(stage, { recursive: true, force: true }); }
    finally { await rmdir(lock); }
  }
}

export async function readCaptureSource(config, filename = join(repo, screenSource(config))) {
  const bytes = await readFile(filename);
  const sourceHash = textDigest(bytes);
  if (sourceHash !== config.artifact.sourceHash) fail("capture-source-hash-mismatch");
  let source;
  try { source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { fail("capture-source-encoding"); }
  return { sourceHash, source, excerpt: await selectedSource(config, source) };
}

async function loadCase(choice, compiled) {
  if (choice.startsWith("demo:")) {
    const id = choice.slice(5);
    const bundle = await buildScannerDemo(compiled);
    const record = bundle.cases.find(entry => entry.payload.config.template.id === id);
    if (!record) fail("capture-demo-case-not-found");
    return record;
  }
  if (hex.test(choice)) return readRecord(casesRoot, choice);
  return boundedJson(resolve(choice), 8_000_000);
}

export async function captureCase(record, {
  profileName = "compact", width, height, output, use, approvals, confirmed,
  privateRights, forwardRights, ffmpeg = process.env.FFMPEG_BIN ?? "ffmpeg", ffprobe = process.env.FFPROBE_BIN ?? "ffprobe", compiled,
} = {}) {
  record = await validateCase(record);
  const p = record.payload;
  const isReal = p.source.kind === "real";
  if (isReal && !output) fail("capture-real-output-directory-required");
  const plan = sessionPlan(p);
  const profile = captureProfile(profileName, width, height);
  const intended = { ...use, disclosures: ["still", "video", "market-values", "code"] };
  const options = { approvals, confirmed, privateRights, forwardRights };
  // Refuse unapproved disclosure before opening a page that could render any frame.
  const rights = await authorizeCase(record, intended, options);
  const source = await readCaptureSource(p.config);
  const versions = await mediaVersions(ffmpeg, ffprobe);
  const bundle = compiled ?? await compileScreens();
  const root = await checkedOutput(output, isReal);
  const run = digest({ caseId: record.id, profile, intended }).slice(0, 16);
  const name = `${record.id.slice(0, 20)}-${profileName}-${run}`;
  let manifest;
  const directory = await publishCapture(root, name, async stage => {
    const frames = join(stage, "frames");
    await mkdir(frames, { mode: 0o700 });
    const captured = [];
    let code;
    const browser = await renderCase({ record, plan, profile, compiled: bundle, showAttribution: intended.audience === "public", ...source,
      async onChart({ image, evidence, regions }) {
        const sample = join(frames, `shot-${captured.length}.png`);
        await writeFile(sample, image, { mode: 0o600 });
        for (let frame = evidence.firstFrame; frame < evidence.firstFrame + evidence.frames; frame++) {
          await link(sample, join(frames, `frame-${String(frame).padStart(6, "0")}.png`));
        }
        if (evidence.phase === "signal") await link(sample, join(stage, "chart.png"));
        captured.push({ sample, evidence, regions });
      },
      async onSource(render) {
        const { image, height, regions } = render;
        await writeFile(join(stage, "source.png"), image, { mode: 0o600 });
        code = { height, regions };
      },
    });
    const count = plan.at(-1).firstFrame + plan.at(-1).frames;
    const pixelsWide = profile.width * profile.scale, pixelsTall = profile.height * profile.scale;
    const video = join(stage, "replay.mp4");
    await mediaTool(ffmpeg, ["-nostdin", "-hide_banner", "-loglevel", "error", "-framerate", String(FPS), "-start_number", "0",
      "-i", "frames/frame-%06d.png", "-frames:v", String(count), "-an", "-c:v", "libx264", "-preset", "fast", "-crf", "15",
      "-threads", "2", "-pix_fmt", "yuv420p", "-video_track_timescale", String(TIMEBASE), "-movflags", "+faststart", "-map_metadata", "-1", "replay.mp4"], "encode", { cwd: stage });
    await chmod(video, 0o600);
    const stream = await probeVideo(ffprobe, video, pixelsWide, pixelsTall, count);
    if (captured.length !== plan.length || !code) fail("capture-render-incomplete");
    const signalRegion = captured[1].regions.marker;
    if (!signalRegion) fail("capture-marker-mismatch");
    const checkedFrames = [];
    const samples = new Set([0, captured[1].evidence.firstFrame - 1, captured[1].evidence.firstFrame,
      ...(captured[2] ? [captured[2].evidence.firstFrame] : []), count - 1]);
    for (const index of samples) {
      const item = captured.find(row => index >= row.evidence.firstFrame && index < row.evidence.firstFrame + row.evidence.frames);
      const signalStill = item.evidence.phase === "signal" ? join(stage, "chart.png") : item.sample;
      const [reference, image] = await Promise.all([decodeRgb(ffmpeg, signalStill, pixelsWide, pixelsTall), decodeRgb(ffmpeg, video, pixelsWide, pixelsTall, index)]);
      const pixels = verifyDecodedFrame({ image, reference, width: pixelsWide, height: pixelsTall, scale: profile.scale,
        regions: item.regions, signalRegion: item.evidence.phase === "pre-signal" ? signalRegion : item.regions.marker, shouldShowMarker: item.evidence.marker !== null });
      checkedFrames.push({ index, day: item.evidence.day, ...pixels });
    }
    const sourceHeight = code.height * profile.scale;
    const renderedSource = await decodeRgb(ffmpeg, join(stage, "source.png"), pixelsWide, sourceHeight);
    verifySourcePixels(renderedSource, pixelsWide, sourceHeight, profile.scale, code.regions);
    evaluateDisplayRights(p, intended, options); // Recheck expiry before finalizing.
    const files = [];
    for (const [file, width, height] of [["chart.png", pixelsWide, pixelsTall], ["replay.mp4", pixelsWide, pixelsTall], ["source.png", pixelsWide, sourceHeight]]) {
      const data = await readFile(join(stage, file));
      files.push({ file, width, height, bytes: data.length, sha256: textDigest(data) });
    }
    manifest = { schema: 1, caseId: record.id, scanId: p.scanId, signalId: p.signal.id, dataDigest: p.datasetId, dataRevision: p.source.revision,
      forwardDataDigest: p.forwardData?.datasetId ?? null, calendarRevision: p.calendarRevision, modelVersion: p.simulation.model.version,
      templateId: p.config.template.id, templateVersion: p.config.template.version, sourceHash: source.sourceHash, moduleHash: p.config.artifact.moduleHash,
      configHash: p.signal.configHash, sourceLines: source.excerpt.map(({ from, through }) => ({ from, through })), use: intended, rights,
      mode: p.selection.mode, status: p.scanStatus, ticker: p.listing.symbol, session: p.signal.day, forwardThrough: p.simulation.h,
      profile: { name: profileName, ...profile }, versions: { ...versions, browser }, stream, files,
      start: captured[0].evidence.day, chartStillFrame: captured[1].evidence.firstFrame, frames: captured.map(item => item.evidence), checkedFrames };
    await rm(frames, { recursive: true });
    await writeFile(join(stage, "manifest.json"), canonicalJson(manifest), { mode: 0o600, flag: "wx" });
  });
  return { directory, manifest };
}

async function main(args) {
  let values;
  try {
    values = parseArgs({ args, options: {
      case: { type: "string" }, out: { type: "string" }, profile: { type: "string", default: "compact" }, width: { type: "string" }, height: { type: "string" },
      use: { type: "string" }, channel: { type: "string" }, territory: { type: "string" }, purpose: { type: "string" },
      approvals: { type: "string" }, rights: { type: "string" }, "forward-rights": { type: "string" }, "confirm-display": { type: "boolean" },
    } }).values;
  } catch { fail("capture-invalid-arguments"); }
  if (!values.case || !["private", "public"].includes(values.use)) fail("capture-explicit-case-and-use-required");
  const compiled = await compileScreens();
  const record = await loadCase(values.case, compiled);
  const loadRights = path => path ? boundedJson(resolve(path), 64_000) : undefined;
  const [approvals, privateRights, forwardRights] = await Promise.all([loadRights(values.approvals), loadRights(values.rights), loadRights(values["forward-rights"])]);
  const { directory, manifest } = await captureCase(record, { compiled, profileName: values.profile, width: values.width, height: values.height,
    output: values.out, approvals, privateRights, forwardRights, confirmed: values["confirm-display"],
    use: { audience: values.use, channel: values.channel ?? "local-export", territory: values.territory ?? "local", purpose: values.purpose ?? "case-review" } });
  console.log(JSON.stringify({ status: "complete", directory, caseId: manifest.caseId, chartStillFrame: manifest.chartStillFrame, assets: manifest.files.map(f => f.file) }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(publicError(error)); process.exitCode = 1; });
}
