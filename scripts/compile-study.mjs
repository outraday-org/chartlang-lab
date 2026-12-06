import { mkdir, readFile, writeFile } from "node:fs/promises";
import { compile } from "@invinite-org/chartlang-compiler";

const sourcePath = "examples/trend-and-momentum.chart.ts";
const source = await readFile(new URL(`../${sourcePath}`, import.meta.url), "utf8");
const { moduleSource, manifest } = await compile(source, { apiVersion: 1, sourcePath });
const output = new URL("../public/study/", import.meta.url);
await mkdir(output, { recursive: true });
await Promise.all([
  writeFile(new URL("trend-and-momentum.chart.js", output), moduleSource),
  writeFile(new URL("manifest.json", output), JSON.stringify(manifest)),
]);
