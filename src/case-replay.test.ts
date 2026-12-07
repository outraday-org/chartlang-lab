import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureSnapshot } from "../scripts/daily-input.mjs";
import { digest } from "../scripts/local-records.mjs";
import { buildScannerDemo } from "../scripts/scanner-demo.mjs";
import { compileScreens, loopbackHost } from "../scripts/screen-host.mjs";
import { extendSelectedCase, planForward } from "../scripts/select-scanner-case.mjs";
import { createCaseReplay } from "./replay.ts";
import { readScannerBundle } from "./scanner-bundle.ts";
import { FIXTURE_DAY } from "./scanner-fixture.ts";
import { GOLDEN_TEMPLATE } from "./signal-catalog.ts";
import { makeScreenContext } from "./signal-evaluation.ts";

const draft = (async () => {
  const compiled = await compileScreens();
  const bundle = await buildScannerDemo(compiled);
  const record = bundle.cases.find(c => c.payload.config.template.id === GOLDEN_TEMPLATE)!;
  return { compiled, bundle, record };
})();

test("generated demo is validated by the same browser bundle reader as an exact local import", async () => {
  const { bundle, record } = await draft;
  assert.equal((await readScannerBundle(bundle)).cases.length, bundle.scan.payload.hits.length);
  assert.equal((await readScannerBundle(record)).cases[0].id, record.id);
  await assert.rejects(readScannerBundle({ schema: 1, scan: bundle.scan, cases: [{ ...record, id: "f".repeat(64) }] }), /record-digest-mismatch/);
});

test("case replay commits only the visible prefix and exact D signal, with failure and stale-run protection", async () => {
  const { record, compiled } = await draft;
  const p = record.payload;
  const context = await makeScreenContext(p.config, p.datasetId, p.listing.id);
  let release: () => void = () => undefined;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const abort = new AbortController();
  const host = loopbackHost(() => p.config.inputs);
  await host.load(compiled);
  try {
    const stale = createCaseReplay(p, context, abort.signal, async (event, validate) => {
      await host.push(event);
      const emissions = await host.drain();
      await delayed;
      validate(emissions);
    });
    const pending = stale.start();
    assert.equal(await stale.start(), undefined);
    abort.abort(); release();
    assert.equal(await pending, undefined);
    assert.equal(await stale.step(), undefined);
    await host.load(compiled);
    let bad = false;
    const fresh = createCaseReplay(p, context, new AbortController().signal, async (event, validate) => {
      await host.push(event);
      const emissions = await host.drain();
      validate(bad ? { ...emissions, alerts: [] } : emissions);
    });
    const pre = await fresh.start();
    assert.ok(pre);
    assert.equal(pre.rows.at(-1)?.day, "2026-04-21");
    assert.equal(pre.signal, null);
    assert.equal(pre.plots["Rule level"].length, pre.rows.length);
    bad = true;
    await assert.rejects(fresh.step(), /case-replay-signal-mismatch/);
    assert.equal(await fresh.step(), undefined);
    await host.load(compiled);
    const restarted = createCaseReplay(p, context, new AbortController().signal, async (event, validate) => {
      await host.push(event); validate(await host.drain());
    });
    assert.deepEqual(await restarted.start(), pre);
    const next = restarted.step();
    assert.equal(await restarted.step(), undefined);
    const d = await next;
    assert.ok(d?.ended);
    assert.deepEqual(d.signal, p.signal);
    assert.equal(d.rows.at(-1)?.day, FIXTURE_DAY);
    assert.equal(await restarted.step(), undefined);
  } finally { host.dispose(); }
});

test("historical H cannot alter the case replay's pre-D or D rows, level or signal", async () => {
  const { record, compiled } = await draft;
  const forward = fixtureSnapshot("2026-04-24");
  const plan = await planForward(record, { through: "2026-04-24", calendar: forward.calendar, decidedAt: record.payload.selection.decidedAt });
  const historical = await extendSelectedCase(record, plan, { compiled, loadForwardDataset: async () => ({ id: digest(forward), payload: forward }) });
  async function frames(p) {
    const context = await makeScreenContext(p.config, p.datasetId, p.listing.id);
    const host = loopbackHost(() => p.config.inputs);
    try {
      await host.load(compiled);
      const r = createCaseReplay(p, context, new AbortController().signal, async (event, validate) => {
        await host.push(event); validate(await host.drain());
      });
      const pre = await r.start(), signal = await r.step();
      while (await r.step()) { /* drain through the declared cutoff */ }
      return { pre, signal: { ...signal, ended: false } };
    } finally { host.dispose(); }
  }
  assert.deepEqual(await frames(record.payload), await frames(historical.payload));
});
