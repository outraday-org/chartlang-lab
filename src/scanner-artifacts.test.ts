import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refreshScannerArtifacts, validateScannerCandidate } from "../scripts/compile-study.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { compileScreens, installedScannerClosure, assertScannerClosure } from "../scripts/screen-host.mjs";
import { digest, textDigest } from "../scripts/local-records.mjs";
import { SCANNER_BUILD_PROVENANCE, SCREEN_ARTIFACT, RSI_ARTIFACT, RSI_SMA_ARTIFACT } from "./signal-catalog.ts";

test("generated scanner metadata binds the actual complete development package closure", async () => {
  const actual = await installedScannerClosure();
  assert.equal(actual.kind, "local-development");
  assert.deepEqual(actual, SCANNER_BUILD_PROVENANCE);
  assert.deepEqual(Object.keys(actual.packages).sort(), ["adapter", "compiler", "core", "host", "runtime"]);
  for (const entry of Object.values(actual.packages)) {
    assert.match(entry.manifestHash, /^[a-f0-9]{64}$/);
    assert.match(entry.entryHash, /^[a-f0-9]{64}$/);
    assert.match(entry.distHash, /^[a-f0-9]{64}$/);
  }
  assert.equal(assertScannerClosure(actual), actual);
});

test("closure guard refuses a changed dependency even when package versions stay equal", async () => {
  const actual = await installedScannerClosure();
  const changed = { ...actual, packages: { ...actual.packages,
    runtime: { ...actual.packages.runtime, distHash: "0".repeat(64) } } };
  assert.throws(() => assertScannerClosure(changed), /screen-package-closure-drift/);
  const rehashed = { ...changed, closureHash: digest({ packages: changed.packages, tools: changed.tools }) };
  assert.throws(() => assertScannerClosure(rehashed), /screen-package-closure-drift/);
});

test("all three unchanged templates compile to the generated hashes with normal guards active", async () => {
  const screens = await compileScreens();
  assert.equal(textDigest(screens.moduleSource), SCREEN_ARTIFACT.moduleHash);
  assert.equal(textDigest(screens.rsi.moduleSource), RSI_ARTIFACT.moduleHash);
  assert.equal(textDigest(screens.rsiSma.moduleSource), RSI_SMA_ARTIFACT.moduleHash);
  for (const artifact of [SCREEN_ARTIFACT, RSI_ARTIFACT, RSI_SMA_ARTIFACT]) {
    assert.equal(artifact.provenance.kind, "local-development");
    assert.equal(artifact.provenance.closureHash, SCANNER_BUILD_PROVENANCE.closureHash);
  }
});

test("failed candidate producer leaves live catalogue and existing artifacts byte-identical", async () => {
  const root = await mkdtemp(join(process.env.TEST_TMP_ROOT ?? tmpdir(), "scanner-candidate-failure-"));
  try {
    const cataloguePath = join(root, "signal-catalog.ts");
    const output = join(root, "study");
    const original = await readFile(new URL("./signal-catalog.ts", import.meta.url), "utf8");
    await writeFile(cataloguePath, original);
    await mkdir(output);
    await writeFile(join(output, "manifest.json"), "untouched-existing-artifact");
    await assert.rejects(refreshScannerArtifacts({ cataloguePath, output, validateCandidate: async options => {
      await validateScannerCandidate(options);
      throw new Error("planted-compiler-producer-failure");
    } }), /planted-compiler-producer-failure/);
    assert.equal(await readFile(cataloguePath, "utf8"), original);
    assert.equal(await readFile(join(output, "manifest.json"), "utf8"), "untouched-existing-artifact");
    assert.deepEqual(await readdir(output), ["manifest.json"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("planted stale closure fails cold freshness gate and explicit regeneration recovers", async () => {
  const root = await mkdtemp(join(process.env.TEST_TMP_ROOT ?? tmpdir(), "scanner-candidate-recovery-"));
  try {
    const cataloguePath = join(root, "signal-catalog.ts");
    const output = join(root, "study");
    const validation = join(root, "validation");
    const original = await readFile(new URL("./signal-catalog.ts", import.meta.url), "utf8");
    await writeFile(cataloguePath, original.replaceAll(SCANNER_BUILD_PROVENANCE.closureHash, "0".repeat(64)));
    await mkdir(validation);
    await assert.rejects(validateScannerCandidate({ candidate: cataloguePath, output: join(root, "refused-output"), stagingRoot: validation }), /screen-package-closure-drift/);
    const recovered = await refreshScannerArtifacts({ cataloguePath, output });
    assert.equal(recovered.closureHash, SCANNER_BUILD_PROVENANCE.closureHash);
    assert.equal(await readFile(cataloguePath, "utf8"), original);
    const screens = JSON.parse(await readFile(join(output, "daily-screens-v1.json"), "utf8"));
    assert.equal(textDigest(screens.moduleSource), SCREEN_ARTIFACT.moduleHash);
    assert.equal(textDigest(screens.rsi.moduleSource), RSI_ARTIFACT.moduleHash);
    assert.equal(textDigest(screens.rsiSma.moduleSource), RSI_SMA_ARTIFACT.moduleHash);
  } finally { await rm(root, { recursive: true, force: true }); }
});

