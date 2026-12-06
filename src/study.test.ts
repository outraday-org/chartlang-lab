import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { MessageChannel } from "node:worker_threads";
import { compile } from "@invinite-org/chartlang-compiler";
import { createWorkerBoot, createWorkerHost } from "@invinite-org/chartlang-host-worker";
import { normalizeDailyCloses, SYNTHETIC_DAILY_CLOSES } from "./candle-fixture.ts";
import { historyFrom, readStudy, type FastLength } from "./study.ts";
import { WEBGL_CAPABILITIES } from "./vendor/webgl/capabilities.ts";

// Real host and worker protocol, over a loopback message port rather than a GPU/browser.
test("one compiled study reloads only the fast EMA values on a real Chartlang host", async () => {
  const sourcePath = "examples/trend-and-momentum.chart.ts";
  const compiled = await compile(await readFile(new URL(`../${sourcePath}`, import.meta.url), "utf8"), {
    apiVersion: 1, sourcePath,
  });
  const { port1, port2 } = new MessageChannel();
  createWorkerBoot({
    addEventListener: (_, listener) => port2.addEventListener("message", listener),
    postMessage: (frame) => port2.postMessage(frame),
  });
  port1.start();
  port2.start();
  let length: FastLength = 20;
  const host = createWorkerHost({
    workerLike: {
      addEventListener: (type, listener) => { if (type === "message") port1.addEventListener(type, listener); },
      postMessage: (frame) => port1.postMessage(frame),
      terminate: () => { port1.close(); port2.close(); },
    },
    capabilities: WEBGL_CAPABILITIES,
    resolveInputs: () => ({ fastLength: length }),
  });
  try {
    const rows = normalizeDailyCloses(SYNTHETIC_DAILY_CLOSES);
    async function run(nextLength: FastLength) {
      length = nextLength;
      await host.load(compiled);
      await host.push(historyFrom(rows));
      const emissions = await host.drain();
      assert.deepEqual(emissions.diagnostics, []);
      return { emissions, readings: readStudy(emissions, rows) };
    }
    const { emissions, readings } = await run(20);
    assert.deepEqual(readings.Close, rows.map(({ close }) => close));
    assert.deepEqual([...new Set(emissions.plots.map(({ title, pane }) => `${title}:${pane}`))].sort(),
      ["30:rsi", "70:rsi", "Close:overlay", "EMA 50:overlay", "Fast EMA:overlay", "RSI 14:rsi"]);
    assert.deepEqual([...new Set(emissions.plots.filter(({ style }) => style.kind === "horizontal-line").map(({ value }) => value))].sort(), [30, 70]);
    assert.equal(readings["RSI 14"][0], null);
    assert.ok(readings["RSI 14"].every((value) => value === null || (value >= 0 && value <= 100)));
    assert.ok(readings["RSI 14"][116] < 50);
    assert.ok(readings["Fast EMA"][116] > readings["EMA 50"][116]);
    for (const otherLength of [10, 30, 20] as const) {
      const next = (await run(otherLength)).readings;
      assert.deepEqual(next.Close, readings.Close);
      assert.deepEqual(next["EMA 50"], readings["EMA 50"]);
      assert.deepEqual(next["RSI 14"], readings["RSI 14"]);
      if (otherLength === 20) assert.deepEqual(next["Fast EMA"], readings["Fast EMA"]);
      else assert.notEqual(next["Fast EMA"][116], readings["Fast EMA"][116]);
    }
  } finally { host.dispose(); }
});
