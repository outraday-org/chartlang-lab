import { MessageChannel } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import { compile } from "@invinite-org/chartlang-compiler";
import { createWorkerBoot, createWorkerHost } from "@invinite-org/chartlang-host-worker";
import { WEBGL_CAPABILITIES } from "../src/vendor/webgl/capabilities.ts";
import { SCREEN_ARTIFACT, SCREEN_SOURCE } from "../src/signal-catalog.ts";
import { fail } from "../src/daily-data.ts";
import { textDigest } from "./local-records.mjs";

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

export async function compileScreens() {
  for (const [part, pkg] of Object.entries({ compiler: "compiler", core: "core", runtime: "runtime", host: "host-worker" })) {
    const path = new URL("../package.json", import.meta.resolve(`@invinite-org/chartlang-${pkg}`));
    if (JSON.parse(await readFile(path, "utf8")).version !== SCREEN_ARTIFACT[part]) fail("screen-package-version-drift");
  }
  const source = await readFile(new URL(`../${SCREEN_SOURCE}`, import.meta.url), "utf8");
  if (textDigest(source) !== SCREEN_ARTIFACT.sourceHash) fail("screen-source-drift");
  const result = await compile(source, { sourcePath: SCREEN_SOURCE, apiVersion: SCREEN_ARTIFACT.apiVersion });
  if (textDigest(result.moduleSource) !== SCREEN_ARTIFACT.moduleHash) fail("screen-artifact-drift");
  return { moduleSource: result.moduleSource, manifest: result.manifest };
}
