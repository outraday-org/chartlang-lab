import { mkdir, readFile, writeFile } from "node:fs/promises";
import { compile } from "@invinite-org/chartlang-compiler";
import { compileScreens } from "./screen-host.mjs";
import { buildScannerDemo } from "./scanner-demo.mjs";

import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";

export async function writeStudyAssets(output = fileURLToPath(new URL("../public/study/", import.meta.url)), screens) {
  const sourcePath = "examples/trend-and-momentum.chart.ts";
  const source = await readFile(new URL(`../${sourcePath}`, import.meta.url), "utf8");
  const { moduleSource, manifest } = await compile(source, { apiVersion: 1, sourcePath });
  screens ??= await compileScreens();
  const scannerDemo = await buildScannerDemo(screens);
  await mkdir(output, { recursive: true });
  await Promise.all([
    writeFile(join(output, "trend-and-momentum.chart.js"), moduleSource),
    writeFile(join(output, "manifest.json"), JSON.stringify(manifest)),
    writeFile(join(output, "daily-screens-v1.json"), JSON.stringify(screens)),
    writeFile(join(output, "scanner-demo-v1.json"), JSON.stringify(scannerDemo)),
  ]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await writeStudyAssets();
