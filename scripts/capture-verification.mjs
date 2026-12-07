import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fail } from "../src/daily-data.ts";

const exec = promisify(execFile);
export const FPS = 24;
export const TIMEBASE = 24_000;
export const PROFILES = Object.freeze({ compact: { width: 360, height: 1080, scale: 2 }, regular: { width: 720, height: 1740, scale: 2 } });

export function captureProfile(name, width, height) {
  const base = PROFILES[name];
  if (!Object.hasOwn(PROFILES, name)) fail("capture-profile-unknown");
  const size = { ...base, width: width === undefined ? base.width : Number(width), height: height === undefined ? base.height : Number(height) };
  if (!Number.isInteger(size.width) || size.width < 360 || size.width > 720 || !Number.isInteger(size.height) || size.height < 720 || size.height > 2000) fail("capture-invalid-dimensions");
  return size;
}

export function sessionPlan(payload) {
  const d = payload.signal.day;
  const h = payload.simulation.h;
  const dIndex = payload.data.sessions.length - 1;
  const pre = payload.data.sessions[dIndex - 1]?.day;
  if (payload.data.sessions[dIndex]?.day !== d || !pre || pre >= d || (h && payload.forwardData?.sessions.at(-1)?.day !== h) || (!h && payload.forwardData)) fail("capture-invalid-case-cutoff");
  if (payload.simulation.baseline.status !== "complete" || h && payload.simulation.forward?.status !== "complete") fail("capture-incomplete-simulation");
  const days = [pre, d, ...(payload.forwardData?.sessions.map(s => s.day) ?? [])];
  if (days.length > 80) fail("capture-window-too-long");
  let first = 0;
  return days.map((day, i) => {
    if (i > 0 && days[i - 1] >= day) fail("capture-invalid-case-cutoff");
    const segment = i < 2 ? payload.simulation.baseline : payload.simulation.forward;
    const row = i === 0 ? null : segment.rows.find(r => r.day === day);
    if (i > 0 && !row) fail("capture-missing-model-row");
    const order = !row ? "withheld" : row.pending ? "pending" : row.position ? "position-open" : "flat";
    const frames = i === 0 ? 30 : day === d ? 42 : day === h ? 36 : 18;
    const entry = { day, firstFrame: first, frames, phase: i === 0 ? "pre-signal" : i === 1 ? "signal" : "forward", bars: dIndex + i,
      ended: i === days.length - 1, order, fills: row ? segment.orders.filter(o => o.status === "filled" && o.fill.day === day).length : 0 };
    first += frames;
    return entry;
  });
}

export function assertFrameParity(frame, record, expected) {
  const p = record.payload;
  if (!frame?.ready || frame.caseId !== record.id || frame.scanId !== p.scanId) fail("capture-run-mismatch");
  if (frame.day !== expected.day || frame.bars !== expected.bars || frame.ended !== expected.ended) fail("capture-unexpected-date-advance");
  if (frame.order !== expected.order || frame.fills !== expected.fills) fail("capture-order-state-mismatch");
  if (![frame.xMin, frame.xMax, frame.yMin, frame.yMax].every(Number.isFinite) || frame.xMin >= frame.xMax || frame.yMin >= frame.yMax) fail("capture-invalid-chart-window");
  const signalIndex = p.data.sessions.length - 1;
  const shouldShow = expected.phase !== "pre-signal" && frame.xMin <= signalIndex && signalIndex <= frame.xMax;
  if (expected.phase === "signal" && !shouldShow || (shouldShow ? frame.marker?.id !== p.signal.id || frame.marker?.day !== p.signal.day : frame.marker !== null)) fail("capture-marker-mismatch");
  return { ...expected, marker: frame.marker, window: { xMin: frame.xMin, xMax: frame.xMax, yMin: frame.yMin, yMax: frame.yMax } };
}

export async function mediaTool(command, args, failure, options = {}) {
  try { return await exec(command, args, { timeout: 90_000, maxBuffer: 48 * 1024 * 1024, ...options }); }
  catch (error) { fail(error.code === "ENOENT" ? `capture-missing-${failure}` : `capture-failed-${failure}`); }
}

export async function mediaVersions(ffmpeg, ffprobe) {
  const get = async (command, label) => {
    const { stdout } = await mediaTool(command, ["-version"], label, { timeout: 5000 });
    const version = new RegExp(`^${label} version ([A-Za-z0-9._+~-]+)`).exec(stdout.trim())?.[1];
    if (!version) fail(`capture-invalid-${label}-version`);
    return version;
  };
  return { ffmpeg: await get(ffmpeg, "ffmpeg"), ffprobe: await get(ffprobe, "ffprobe") };
}

export function verifyStream(stream, width, height, count) {
  if (!stream || stream.codec_name !== "h264" || stream.pix_fmt !== "yuv420p" || stream.width !== width || stream.height !== height ||
    stream.r_frame_rate !== `${FPS}/1` || stream.avg_frame_rate !== `${FPS}/1` || stream.time_base !== `1/${TIMEBASE}` || Number(stream.nb_frames) !== count) fail("capture-video-stream-mismatch");
  return stream;
}

export async function probeVideo(ffprobe, video, width, height, count) {
  const { stdout } = await mediaTool(ffprobe, ["-v", "error", "-select_streams", "v:0", "-show_entries",
    "stream=codec_name,pix_fmt,width,height,r_frame_rate,avg_frame_rate,time_base,nb_frames", "-of", "json", video], "ffprobe");
  return verifyStream(JSON.parse(stdout).streams?.[0], width, height, count);
}

export async function decodeRgb(ffmpeg, path, width, height, frame) {
  const select = frame === undefined ? [] : ["-vf", `select=eq(n\\,${frame})`];
  const { stdout } = await mediaTool(ffmpeg, ["-hide_banner", "-loglevel", "error", "-threads", "2", "-i", path,
    ...select, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], "decode", { encoding: "buffer" });
  if (stdout.length !== width * height * 3) fail("capture-decode-dimensions-mismatch");
  return stdout;
}

const CLAMP = (n, low, high) => Math.min(high, Math.max(low, n));
function* pixels(width, height, rect, scale, stride = 1) {
  const x = CLAMP(Math.floor(rect.left * scale), 0, width - 1);
  const y = CLAMP(Math.floor(rect.top * scale), 0, height - 1);
  const right = CLAMP(Math.ceil((rect.left + rect.width) * scale), x + 1, width);
  const bottom = CLAMP(Math.ceil((rect.top + rect.height) * scale), y + 1, height);
  for (let row = y; row < bottom; row += stride) for (let col = x; col < right; col += stride) yield (row * width + col) * 3;
}

function ratio(image, width, height, rect, scale, predicate) {
  if (!rect || rect.width <= 0 || rect.height <= 0) fail("capture-image-region-missing");
  let n = 0, matched = 0;
  for (const i of pixels(width, height, rect, scale)) { n++; if (predicate(image[i], image[i + 1], image[i + 2])) matched++; }
  return matched / n;
}
const ink = (r, g, b) => r > 167 && g > 167 && b > 167;
const logoInk = (r, g, b) => r > 80 && r < 178 && g > 105 && g < 204 && b > 190 && b - g > 25;
const candle = (r, g, b) => g > 108 && b > 98 && r < 100 || r > 164 && g < 119 && b < 117;
const signal = (r, g, b) => r > 213 && g > 142 && g < 220 && r - g > 19 && b > 73 && b < 154;

export function verifyDecodedFrame({ image, reference, width, height, scale, regions, signalRegion, shouldShowMarker }) {
  // Match exact pixels semantically, allowing for chroma subsampling and compression.
  let delta = 0, n = 0;
  for (let i = 0; i < image.length; i += 13) { delta += Math.abs(image[i] - reference[i]); n++; }
  if (delta / n > 6) fail("capture-decoded-frame-drift");
  for (const key of ["logo", "context", "status", "reveal"]) if (ratio(image, width, height, regions[key], scale, key === "logo" ? logoInk : ink) < .008) fail(`capture-unreadable-${key}`);
  if (ratio(image, width, height, regions.plot, scale, candle) < .00004) fail("capture-candle-pixels-missing");
  if (signalRegion) {
    const colored = ratio(image, width, height, signalRegion, scale, signal);
    if (shouldShowMarker ? colored < .08 : colored > .05) fail("capture-decoded-marker-mismatch");
  }
  return { delta: Number((delta / n).toFixed(3)), logo: true, labels: true, candles: true, marker: Boolean(shouldShowMarker) };
}

export function verifySourcePixels(image, width, height, scale, regions) {
  for (const key of ["logo", "context", "code"]) if (ratio(image, width, height, regions[key], scale, key === "logo" ? logoInk : ink) < .008) fail(`capture-unreadable-source-${key}`);
}
