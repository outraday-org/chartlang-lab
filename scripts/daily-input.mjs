import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvFile } from "node:process";
import { parseArgs } from "node:util";
import { assembleSnapshot, fail, instant, normalizeManifest, normalizeSeries, selectUniverse } from "../src/daily-data.ts";
import { fixtureSnapshot, scannerFixture } from "../src/scanner-fixture.ts";
export { fixtureSnapshot } from "../src/scanner-fixture.ts";
import { boundedJson, digest, publicError, readRecord, storeRecord } from "./local-records.mjs";

export const cacheRoot = fileURLToPath(new URL("../data-cache/", import.meta.url));
export const inputRoot = join(cacheRoot, "daily-input");
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const MAX_SERIES_BYTES = 512 * 1024;
const FETCH_MS = 60_000;
const CONCURRENCY = 4;

export function verifiedFixture(snapshot) {
  if (snapshot?.source?.kind !== "synthetic") return false;
  try { return digest(snapshot) === digest(fixtureSnapshot(snapshot.request.session)); }
  catch { return false; }
}

export function requirePrivateEntitlement(source, rights, now = Date.now()) {
  if (!rights || rights.schema !== 1 || rights.provider !== source.provider || rights.dataset !== source.dataset ||
    rights.revision !== source.revision || rights.fetch !== true || rights.cache !== true || rights.compute !== true ||
    typeof rights.reference !== "string" || !rights.reference.trim() || rights.reference.length > 512 ||
    Date.parse(instant(rights.validFrom)) > now || Date.parse(instant(rights.validUntil)) <= now) fail("private-entitlement-required");
}

export function packageSource(directory) {
  return {
    manifest: ({ signal }) => boundedJson(join(directory, "manifest.json"), MAX_MANIFEST_BYTES, { signal }),
    series: (listing, { signal }) => boundedJson(join(directory, "series", `${listing.listingId}.json`), MAX_SERIES_BYTES, { optional: true, signal }),
  };
}

/** Node adapter seam: async manifest({signal}), and bulk(listings,{manifest,signal}) → Map
 * or series(listing,{manifest,signal}) → JSON | null. The signal covers the whole attempt.
 * An adapter must respect cancellation and bound its transport before decoding.
 */
export async function collectDailyInput(adapter, { rights, now = Date.now(), timeoutMs = FETCH_MS } = {}) {
  const controller = new AbortController();
  const signal = controller.signal;
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => { reject(new Error("adapter-deadline")); controller.abort(); }, timeoutMs);
  });
  const read = async operation => {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try { return await operation(); }
      catch (error) { if (attempt || error?.retryable !== true) throw error; }
    }
  };
  const work = async () => {
    const manifest = normalizeManifest(await read(() => adapter.manifest({ signal })));
    if (manifest.source.kind === "real") requirePrivateEntitlement(manifest.source, rights, now);
    else {
      let trusted;
      try { trusted = scannerFixture(manifest.request.session).manifest; } catch { fail("unverified-synthetic-provenance"); }
      if (digest(manifest) !== digest(trusted)) fail("unverified-synthetic-provenance");
    }
    const selection = selectUniverse(manifest);
    const options = { manifest, signal };
    const series = new Array(selection.ranked.length);
    if (adapter.bulk && series.length) {
      const rows = await read(() => adapter.bulk(selection.ranked, options));
      if (!(rows instanceof Map) || rows.size > series.length) fail("invalid-bulk-response");
      for (const [i, listing] of selection.ranked.entries()) series[i] = normalizeSeries(rows.get(listing.listingId) ?? null, listing.listingId, manifest);
    } else {
      let i = 0;
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, series.length) }, async () => {
        while (i < series.length) {
          const slot = i++;
          const listing = selection.ranked[slot];
          series[slot] = normalizeSeries(await read(() => adapter.series(listing, options)), listing.listingId, manifest);
        }
      }));
    }
    const snapshot = assembleSnapshot(manifest, selection, series);
    if (manifest.source.kind === "synthetic" && !verifiedFixture(snapshot)) fail("unverified-synthetic-provenance");
    return snapshot;
  };
  try { return await Promise.race([work(), deadline]); }
  catch (error) { if (signal.aborted) fail("adapter-deadline"); throw error; }
  finally { clearTimeout(timer); controller.abort(); }
}

export async function storeDailyInput(snapshot, root = inputRoot) { return storeRecord(root, snapshot); }
export async function readDailyInput(id, root = inputRoot) { return readRecord(root, id); }

export async function collectNamedAdapter(name, inputPath, rights) {
  if (name !== "massive") fail("unknown-daily-adapter");
  const { massiveSource, massiveProvenance } = await import("./massive-feed.mjs");
  requirePrivateEntitlement(massiveProvenance, rights);
  try { loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url))); }
  catch (error) { if (error.code !== "ENOENT") fail("daily-adapter-env-unreadable"); }
  const input = await boundedJson(resolve(inputPath), MAX_MANIFEST_BYTES);
  const adapter = massiveSource(input, { key: process.env.MASSIVE_API_KEY });
  const snapshot = await collectDailyInput(adapter, { rights, timeoutMs: 600_000 });
  requirePrivateEntitlement(snapshot.source, rights);
  return snapshot;
}

async function main(args) {
  const mode = args.shift();
  let snapshot;
  if (mode === "--fixture" && (!args.length || args.length === 2 && args[0] === "--session")) {
    try { snapshot = fixtureSnapshot(args[1]); }
    catch { fail("not-a-session"); }
  } else if (mode === "--package" && (args.length === 1 || args.length === 3 && args[1] === "--rights")) {
    const rights = args[2] ? await boundedJson(resolve(args[2]), 16_384) : undefined;
    snapshot = await collectDailyInput(packageSource(resolve(args[0])), { rights });
  } else if (mode === "--adapter") {
    const name = args.shift();
    const { input, rights } = parseArgs({ args, options: { input: { type: "string" }, rights: { type: "string" } } }).values;
    if (!name || !input || !rights) fail("daily-adapter-input-and-rights-required");
    snapshot = await collectNamedAdapter(name, input, await boundedJson(resolve(rights), 16_384));
  } else fail("usage-daily-input-fixture-package-or-adapter");
  const { id } = await storeDailyInput(snapshot);
  console.log(JSON.stringify({ id, status: snapshot.status, session: snapshot.request.session, scope: snapshot.selection.scope,
    expected: snapshot.selection.expected, selected: snapshot.selection.ranked.length,
    reasons: [...new Set([...snapshot.selection.issues.map(i => i.reason), ...snapshot.series.flatMap(s => s.bars.filter(b => b.state !== "final").map(b => `${b.state}-bar`))])] }));
  process.exitCode = snapshot.status === "complete" ? 0 : 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(publicError(error)); process.exitCode = 1; });
}
