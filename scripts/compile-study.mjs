import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve, join } from "node:path";
import { parseArgs } from "node:util";
import { compile } from "@invinite-org/chartlang-compiler";
import { installedScannerClosure, compileScreens } from "./screen-host.mjs";
import { textDigest } from "./local-records.mjs";
import { fail } from "../src/daily-data.ts";
import { buildScannerDemo } from "./scanner-demo.mjs";

const CATALOGUE_PATH = fileURLToPath(new URL("../src/signal-catalog.ts", import.meta.url));
const STUDY_OUTPUT = fileURLToPath(new URL("../public/study/", import.meta.url));
export const STUDY_FILES = Object.freeze(["trend-and-momentum.chart.js", "manifest.json", "daily-screens-v1.json", "scanner-demo-v1.json"]);

export async function writeStudyAssets(output = STUDY_OUTPUT, screens) {
  const sourcePath = "examples/trend-and-momentum.chart.ts";
  const source = await readFile(new URL(`../${sourcePath}`, import.meta.url), "utf8");
  const { moduleSource, manifest } = await compile(source, { apiVersion: 1, sourcePath });
  screens ??= await compileScreens();
  const scannerDemo = await buildScannerDemo(screens);
  await mkdir(output, { recursive: true });
  await Promise.all([
    writeFile(join(output, STUDY_FILES[0]), moduleSource),
    writeFile(join(output, STUDY_FILES[1]), JSON.stringify(manifest)),
    writeFile(join(output, STUDY_FILES[2]), JSON.stringify(screens)),
    writeFile(join(output, STUDY_FILES[3]), JSON.stringify(scannerDemo)),
  ]);
}

/** A fresh isolated graph sees candidate metadata without changing the live catalogue. */
export async function validateScannerCandidate({ candidate, output, stagingRoot }) {
  const loader = join(stagingRoot, "catalogue-loader.mjs");
  const liveUrl = pathToFileURL(CATALOGUE_PATH).href;
  const candidateUrl = pathToFileURL(candidate).href;
  await writeFile(loader, `const live = ${JSON.stringify(liveUrl)};
const candidate = ${JSON.stringify(candidateUrl)};
export async function resolve(specifier, context, nextResolve) {
  if (context.parentURL === candidate && specifier.startsWith(".")) return nextResolve(new URL(specifier, live).href, context);
  const result = await nextResolve(specifier, context);
  return result.url === live ? { ...result, url: candidate } : result;
}
`, { flag: "wx" });
  const child = spawnSync(process.execPath, ["--experimental-loader", loader, fileURLToPath(import.meta.url), "--out", output], {
    cwd: fileURLToPath(new URL("../", import.meta.url)), encoding: "utf8", maxBuffer: 262_144, timeout: 60_000,
  });
  if (child.status !== 0) {
    const reason = child.stderr?.match(/screen-[a-z-]+/)?.[0];
    fail(`scanner-study-producer-failed${reason ? `:${reason}` : ""}`);
  }
}

async function optionalBytes(path) {
  try { return await readFile(path); }
  catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

/** Atomic file replacements, metadata LAST; rollback never overwrites a peer's bytes. */
async function promoteScannerCandidate(candidates, stagingRoot) {
  const backups = [];
  for (const item of candidates) {
    const previous = await optionalBytes(item.target);
    if (item.expected && !previous?.equals(item.expected)) fail("scanner-catalogue-changed-during-generation");
    backups.push({ ...item, previous });
  }
  const installed = [];
  try {
    for (let index = 0; index < backups.length; index += 1) {
      const item = backups[index];
      const current = await optionalBytes(item.target);
      if (item.previous === null ? current !== null : !current?.equals(item.previous)) fail("scanner-artifact-changed-during-generation");
      await mkdir(dirname(item.target), { recursive: true });
      const pending = join(stagingRoot, `promote-${index}`);
      await writeFile(pending, item.bytes, { flag: "wx" });
      await rename(pending, item.target);
      installed.push(item);
    }
  } catch (error) {
    for (const item of installed.reverse()) {
      const current = await optionalBytes(item.target);
      if (!current?.equals(item.bytes)) fail("scanner-artifact-rollback-refused-peer-change");
      if (item.previous === null) await rm(item.target);
      else await writeFile(item.target, item.previous);
    }
    throw error;
  }
}

/** Explicit development source generation: no package build, fetch or release.
 * Trusted Node test seams isolate destinations and simulate a failed producer;
 * they are not CLI/model-selected source or execution inputs.
 */
export async function refreshScannerArtifacts({ cataloguePath = CATALOGUE_PATH, output = STUDY_OUTPUT,
  validateCandidate = validateScannerCandidate } = {}) {
  const provenance = await installedScannerClosure();
  const versions = Object.fromEntries(["compiler", "core", "runtime", "host"].map(part => [part, provenance.packages[part].version]));
  const rows = [
    { source: "SCREEN_SOURCE", artifact: "SCREEN_ARTIFACT", path: "examples/templates/daily-screens-v1.chart.ts" },
    { source: "RSI_SOURCE", artifact: "RSI_ARTIFACT", path: "examples/templates/daily-rsi-v1.chart.ts" },
    { source: "RSI_SMA_SOURCE", artifact: "RSI_SMA_ARTIFACT", path: "examples/templates/daily-rsi-sma-v1.chart.ts" },
  ];
  const generated = ["// Generated by scripts/compile-study.mjs --refresh-scanner-artifacts. Local development, NOT a published release.",
    `export const SCANNER_BUILD_PROVENANCE = Object.freeze(${JSON.stringify(provenance, null, 2)} as const);`];
  for (const row of rows) {
    const source = await readFile(new URL(`../${row.path}`, import.meta.url), "utf8");
    const result = await compile(source, { apiVersion: 1, sourcePath: row.path });
    const artifact = { sourceHash: textDigest(source), moduleHash: textDigest(result.moduleSource), ...versions,
      apiVersion: 1, provenance: { kind: provenance.kind, closureHash: provenance.closureHash } };
    generated.push(`export const ${row.source} = ${JSON.stringify(row.path)};`,
      `export const ${row.artifact} = Object.freeze(${JSON.stringify(artifact, null, 2)} as const);`);
  }
  const previous = await readFile(cataloguePath, "utf8");
  const start = previous.indexOf("export const SCANNER_BUILD_PROVENANCE =");
  const end = previous.indexOf("export const BACKTEST_SESSIONS =");
  if (start < 0 || end <= start) fail("scanner-catalogue-generation-region-missing");
  const marker = "// Generated by scripts/compile-study.mjs --refresh-scanner-artifacts. Local development, NOT a published release.\n";
  const prefix = previous.slice(0, start).replace(marker, "");
  const nextCatalogue = `${prefix}${generated.join("\n")}\n${previous.slice(end)}`;
  const stagingRoot = await mkdtemp(join(tmpdir(), "scanner-artifacts-"));
  try {
    const candidate = join(stagingRoot, "signal-catalog.ts");
    const stagedOutput = join(stagingRoot, "study");
    await writeFile(candidate, nextCatalogue, { flag: "wx" });
    // All four scripts, their normal freshness guards and the synthetic case
    // bundle must succeed BEFORE touching ANY live metadata or output.
    await validateCandidate({ candidate, output: stagedOutput, stagingRoot });
    if ((await installedScannerClosure()).closureHash !== provenance.closureHash) fail("screen-package-closure-changed-during-generation");
    const candidates = await Promise.all(STUDY_FILES.map(async name => ({ target: join(output, name), bytes: await readFile(join(stagedOutput, name)) })));
    candidates.push({ target: cataloguePath, bytes: Buffer.from(nextCatalogue), expected: Buffer.from(previous) });
    await promoteScannerCandidate(candidates, stagingRoot);
    return provenance;
  } finally { await rm(stagingRoot, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { "refresh-scanner-artifacts": { type: "boolean" }, out: { type: "string" } } });
  const output = values.out ? resolve(values.out) : STUDY_OUTPUT;
  if (values["refresh-scanner-artifacts"]) {
    const provenance = await refreshScannerArtifacts({ output });
    console.log(`Generated local scanner closure ${provenance.closureHash}; not a published release.`);
  } else await writeStudyAssets(output);
}
