import { MessageChannel } from "node:worker_threads";
import { readdir, readFile, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { compile } from "@invinite-org/chartlang-compiler";
import { createWorkerBoot, createWorkerHost } from "@invinite-org/chartlang-host-worker";
import { WEBGL_CAPABILITIES } from "../src/vendor/webgl/capabilities.ts";
import { RSI_ARTIFACT, RSI_SOURCE, RSI_SMA_ARTIFACT, RSI_SMA_SOURCE, SCREEN_ARTIFACT, SCREEN_SOURCE, SCANNER_BUILD_PROVENANCE } from "../src/signal-catalog.ts";
import { fail } from "../src/daily-data.ts";
import { digest, textDigest } from "./local-records.mjs";

export const SCANNER_PACKAGES = Object.freeze({ compiler: "compiler", core: "core", runtime: "runtime", host: "host-worker", adapter: "adapter-kit" });

async function directoryDigest(directory) {
  const files = [];
  const visit = async parent => {
    const entries = await readdir(parent, { withFileTypes: true });
    entries.sort((first, second) => first.name < second.name ? -1 : first.name > second.name ? 1 : 0);
    for (const entry of entries) {
      const path = join(parent, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) files.push([relative(directory, path), textDigest(await readFile(path))]);
      else fail("screen-artifact-unexpected-symlink");
    }
  };
  await visit(directory);
  return digest(files);
}

/** Exact installed development closure, not a claim about an npm release. */
export async function installedScannerClosure() {
  const requireHere = createRequire(import.meta.url);
  const packages = {};
  const manifests = new Map();
  for (const [part, suffix] of Object.entries(SCANNER_PACKAGES)) {
    const name = `@invinite-org/chartlang-${suffix}`;
    const manifestPath = requireHere.resolve(`${name}/package.json`);
    const manifestBytes = await readFile(manifestPath);
    const pkg = JSON.parse(manifestBytes);
    const entry = requireHere.resolve(name);
    packages[part] = { name, version: pkg.version, manifestHash: textDigest(manifestBytes),
      entryHash: textDigest(await readFile(entry)), distHash: await directoryDigest(join(dirname(manifestPath), "dist")) };
    manifests.set(name, { path: manifestPath, dependencies: pkg.dependencies ?? {} });
  }
  // Every Chartlang edge must resolve to the SAME installed package, not a
  // second same-version runtime hidden behind a parent workspace's resolution.
  for (const { path, dependencies } of manifests.values()) {
    const requireParent = createRequire(path);
    for (const name of Object.keys(dependencies)) {
      if (!name.startsWith("@invinite-org/chartlang-")) continue;
      const expected = manifests.get(name);
      if (!expected || await realpath(requireParent.resolve(`${name}/package.json`)) !== await realpath(expected.path)) fail(`screen-package-closure-mismatch:${name}`);
    }
  }
  const requireCompiler = createRequire(manifests.get("@invinite-org/chartlang-compiler").path);
  const tools = {};
  for (const name of ["typescript", "esbuild"]) {
    const toolManifest = requireCompiler.resolve(`${name}/package.json`);
    const manifestBytes = await readFile(toolManifest);
    tools[name] = { version: JSON.parse(manifestBytes).version, manifestHash: textDigest(manifestBytes),
      entryHash: textDigest(await readFile(requireCompiler.resolve(name))) };
  }
  return { kind: "local-development", packages, tools, closureHash: digest({ packages, tools }) };
}

export function loopbackHost(resolveInputs) {
  const { port1, port2 } = new MessageChannel();
  createWorkerBoot({ addEventListener: (_, listener) => port2.addEventListener("message", listener), postMessage: frame => port2.postMessage(frame) });
  port1.start();
  port2.start();
  return createWorkerHost({
    workerLike: {
      addEventListener: (type, listener) => { if (type === "message") port1.addEventListener(type, listener); },
      postMessage: frame => port1.postMessage(frame),
      terminate: () => { port1.close(); port2.close(); },
    }, capabilities: WEBGL_CAPABILITIES, resolveInputs,
  });
}

export function assertScannerClosure(actual, expected = SCANNER_BUILD_PROVENANCE.closureHash) {
  if (actual.closureHash !== digest({ packages: actual.packages, tools: actual.tools }) || actual.closureHash !== expected) fail("screen-package-closure-drift");
  return actual;
}

export async function compileScreens() {
  assertScannerClosure(await installedScannerClosure());
  for (const [part, pkg] of Object.entries({ compiler: "compiler", core: "core", runtime: "runtime", host: "host-worker" })) {
    const path = new URL("../package.json", import.meta.resolve(`@invinite-org/chartlang-${pkg}`));
    if (JSON.parse(await readFile(path, "utf8")).version !== SCREEN_ARTIFACT[part]) fail("screen-package-version-drift");
  }
  const compileOne = async (sourcePath, artifact) => {
    const source = await readFile(new URL(`../${sourcePath}`, import.meta.url), "utf8");
    if (textDigest(source) !== artifact.sourceHash) fail("screen-source-drift");
    const result = await compile(source, { sourcePath, apiVersion: artifact.apiVersion });
    if (textDigest(result.moduleSource) !== artifact.moduleHash) fail("screen-artifact-drift");
    return { moduleSource: result.moduleSource, manifest: result.manifest };
  };
  const [base, rsi, rsiSma] = await Promise.all([
    compileOne(SCREEN_SOURCE, SCREEN_ARTIFACT), compileOne(RSI_SOURCE, RSI_ARTIFACT), compileOne(RSI_SMA_SOURCE, RSI_SMA_ARTIFACT),
  ]);
  return { ...base, rsi, rsiSma };
}
