// Local acceptance probe: an isolated browser, no recording, no screenshot,
// no provider traffic. Start pnpm dev on port 4179 first (see README).
import assert from "node:assert/strict";
import { openLocalBrowser, pollLocal as poll } from "./local-browser.mjs";
import { digest } from "./local-records.mjs";
import { fixtureSnapshot } from "./daily-input.mjs";
import { extendSelectedCase, planForward } from "./select-scanner-case.mjs";

const origin = new URL(process.env.LAB_ORIGIN ?? "http://127.0.0.1:4179");
const browser = await openLocalBrowser({ origin, inspectRequests: true });
const { command: cmd, page, exceptions, errors: runtime } = browser;
try {
  const button = async (label, focus = false) => {
    await poll(`enabled button ${label}`, () => page((label, focus) => {
      const node = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === label);
      if (!node || node.disabled) return false;
      if (focus) node.focus(); else node.click();
      return true;
    }, label, focus));
  };
  const enter = async () => {
    const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36 };
    await cmd("Input.dispatchKeyEvent", { ...key, type: "rawKeyDown" });
    await cmd("Input.dispatchKeyEvent", { ...key, type: "char", text: "\r", unmodifiedText: "\r" });
    await cmd("Input.dispatchKeyEvent", { ...key, type: "keyUp" });
  };
  const importJson = (value, label) => page((value, label) => {
    const input = [...document.querySelectorAll('input[type="file"]')].find(x => x.parentElement.textContent.includes(label));
    const data = new DataTransfer();
    data.items.add(new File([value], "local-fixture.json", { type: "application/json" }));
    input.files = data.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value, label);
  const view = day => poll(`painted ${day}`, () => page(day => {
    const f = window.__chartlangCaseSnapshot?.();
    return f?.ready && f.day === day ? f : false;
  }, day)).catch(async error => {
    console.error({ exceptions, runtime, browser: await page(async () => ({ frame: window.__chartlangCaseSnapshot?.(), visibility: document.visibilityState,
      raf: await Promise.race([new Promise(resolve => requestAnimationFrame(() => resolve(true))), new Promise(resolve => setTimeout(() => resolve(false), 350))]),
      text: document.body?.innerText.slice(0, 800) })) });
    throw error;
  });
  const measure = () => page(() => ({
    width: innerWidth, document: document.documentElement.scrollWidth,
    marker: document.querySelectorAll("[data-signal-id]").length,
    stats: document.querySelectorAll("[data-case-stats]").length,
    hasReplayBenchmark: [...document.querySelectorAll("[data-case-stats]")].some(section => /buy\s*(?:&|and|-)\s*hold/i.test(section.textContent ?? "")),
    logo: document.querySelector(".identity img")?.naturalWidth,
    text: document.querySelector(".case-evidence")?.textContent,
    range: document.querySelector(".case-range")?.textContent,
    label: document.querySelector(".case-context")?.textContent,
    webgl: Boolean(document.querySelector("canvas.chart-gl")?.getContext("webgl2")?.drawingBufferWidth),
  }));

  const bundle = await (await fetch(new URL("study/scanner-demo-v1.json", origin))).json();
  const golden = bundle.cases.find(c => c.payload.config.template.id === "channel-20-up");
  const d = golden.payload.signal.day;
  for (const width of [1280, 360]) {
    await cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await cmd("Page.navigate", { url: origin.href });
    await cmd("Page.bringToFront");
    await button("Scanner", true).catch(async error => {
      console.error({ exceptions, runtime, browser: await page(() => ({ url: location.href, text: document.body?.innerText.slice(0, 150) })) });
      throw error;
    }); await enter();
    await poll("ranked results and no hit", () => page(() => !document.querySelector(".scanner-controls [role=status]") && !!document.querySelector('[data-status="no-hit"]'))).catch(async error => {
      console.error({ exceptions, runtime, browser: await page(() => ({ active: document.activeElement?.textContent?.slice(0, 40), text: document.body?.innerText.slice(0, 450) })) });
      throw error;
    });
    await button("Replay case", true); await enter();
    const pre = await view("2026-04-21");
    const before = await measure();
    assert.equal(pre.marker, null); assert.equal(pre.order, "withheld"); assert.equal(before.stats, 0); assert.equal(before.marker, 0);
    assert.equal(before.webgl, true); assert.ok(before.logo); assert.ok(!before.range.includes(d));
    assert.equal(before.document, width);
    await button("Step one session", true); await enter();
    const after = await view(d);
    const painted = await measure();
    assert.equal(after.marker.id, golden.payload.signal.id); assert.equal(after.scanId, bundle.scan.id);
    assert.equal(after.order, "pending"); assert.equal(after.ended, true);
    assert.ok(after.yMax > pre.yMax, "D's price scale should expand only after D commits");
    assert.equal(painted.marker, 1); assert.equal(painted.stats, 1); assert.equal(painted.document, width);
    assert.equal(painted.hasReplayBenchmark, false);
    assert.match(painted.text, /USD 103\.00 above USD 100\.00/); assert.match(painted.label, /Chartlang Lab synthetic fixture/);
    await page(() => document.querySelector(".case-plot").focus());
    await cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 });
    assert.ok(await poll("chart keyboard observation", () => page(() => document.querySelector('[data-case-observation="2026-04-21"]') !== null)));
    await button("Reset replay");
    const reset = await view("2026-04-21");
    assert.deepEqual(reset, pre);
    await button("Back to scanner");
    await poll("return focus to result", () => page(() => document.activeElement?.textContent === "Replay case"));
    await importJson("invalid JSON", "Open local scanner JSON");
    await poll("invalid local scanner alert", () => page(() => !!document.querySelector(".scanner-controls [role=alert]")));
    console.log(`${width}px: WebGL2, keyboard navigation/step, no pre-D marker or stats, exact D signal, pending order, reset, invalid import, no overflow`);
  }

  const forward = fixtureSnapshot("2026-04-24");
  const plan = await planForward(golden, { through: "2026-04-24", calendar: forward.calendar, decidedAt: golden.payload.selection.decidedAt });
  const historical = await extendSelectedCase(golden, plan, { loadForwardDataset: async () => ({ id: digest(forward), payload: forward }) });
  await importJson(JSON.stringify(historical), "Open local scanner JSON");
  await view("2026-04-21");
  await button("Step one session");
  assert.equal((await view(d)).ended, false);
  assert.equal((await measure()).stats, 1);
  await button("Step one session"); await view("2026-04-23");
  await button("Step one session"); assert.equal((await view("2026-04-24")).ended, true);
  const forwardSummary = await measure();
  assert.equal(forwardSummary.stats, 2);
  assert.equal(forwardSummary.hasReplayBenchmark, false);
  await button("Back to scanner");
  const partial = structuredClone(bundle.scan.payload);
  partial.status = "partial";
  const lower = partial.listings[1];
  const check = lower.outcomes.find(o => o.state === "no-hit");
  check.state = "engine-failure";
  const coverage = partial.coverage.configs.find(c => c.key === check.key);
  coverage.evaluated--; coverage.reasons["engine-failure"]++;
  await importJson(JSON.stringify({ id: digest(partial), payload: partial }), "Open local scanner JSON");
  await poll("partial outcome labels", () => page(() => document.querySelector(".scan-coverage")?.textContent.includes("Partial scan") &&
    !!document.querySelector('[data-status="engine-failure"]') && !!document.querySelector('.scan-case-unavailable')));
  await button("Synthetic demo"); await button("Replay case");
  await view("2026-04-21");
  await page(() => document.querySelector(".case-plot canvas.chart-gl").dispatchEvent(new Event("webglcontextlost")));
  await poll("renderer failure invalidates readiness", () => page(() => window.__chartlangCaseSnapshot?.()?.ready === false &&
    document.querySelector(".case-plot [role=alert]")?.textContent.includes("WebGL2 context was lost")));
  await button("Back to scanner"); await button("Study");
  await button("Enter replay");
  await poll("legacy chart", () => page(() => document.querySelector("[data-selected-day]")?.dataset.selectedDay === "2025-04-20"));
  await button("Step one day"); await button("Step one day");
  await poll("legacy alert", () => page(() => document.querySelector('[data-signal-day="2025-04-22"]') !== null));
  await button("Exit replay");
  const bars = [{ day: "2025-01-02", open: 100, close: 100, low: 99, high: 101 }, { day: "2025-01-03", open: 90, close: 90, low: 89, high: 101 }];
  await importJson(JSON.stringify(bars), "Open local OHLC JSON");
  await poll("legacy JSON import", () => page(() => !!document.querySelector('input[name="level"]')));
  await page(() => {
    const input = document.querySelector('input[name="level"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "95");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await button("Replay imported candles"); await button("Step one session");
  await poll("legacy imported alert", () => page(() => document.querySelector('[data-signal-day="2025-01-03"]') !== null));
  assert.deepEqual(exceptions, []);
  assert.ok(browser.offline(), "Unexpected browser request origin");
  console.log("Historical replay stopped at H with separate stats; partial import and renderer failure were labelled; old demo and local OHLC replay still work. No outbound page requests or recordings.");
} finally { await browser.close(); }
