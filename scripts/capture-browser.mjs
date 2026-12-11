import { createServer as createHttp } from "node:http";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createVite } from "vite";
import { canonicalJson, fail } from "../src/daily-data.ts";
import { writeStudyAssets } from "./compile-study.mjs";
import { openLocalBrowser, pollLocal } from "./local-browser.mjs";
import { assertFrameParity } from "./capture-verification.mjs";

export const repo = fileURLToPath(new URL("../", import.meta.url));

async function isolatedLab(compiled) {
  const runtime = await mkdtemp(join(tmpdir(), "lab-capture-app-"));
  const publicDir = join(runtime, "public");
  let vite, http;
  async function close() {
    try {
      if (http?.listening) await new Promise(resolve => { http.close(resolve); http.closeAllConnections(); });
    } finally { try { await vite?.close(); } finally { await rm(runtime, { recursive: true, force: true }); } }
  }
  try {
    await mkdir(publicDir);
    await copyFile(join(repo, "public/chartlang-logo.png"), join(publicDir, "chartlang-logo.png"));
    await writeStudyAssets(join(publicDir, "study"), compiled);
    vite = await createVite({ root: repo, publicDir, cacheDir: join(runtime, "vite"), logLevel: "silent",
      // Fixed dependency set avoids an optimize/reload race on a cold capture profile with HMR off.
      optimizeDeps: { noDiscovery: true, include: ["react", "react-dom/client", "react/jsx-dev-runtime", "react/jsx-runtime",
        "@invinite-org/chartlang-adapter-kit", "@invinite-org/chartlang-adapter-kit/canvas", "@invinite-org/chartlang-host-worker"] },
      server: { middlewareMode: true, hmr: false, fs: { allow: [repo, runtime] } } });
    http = createHttp((req, res) => {
      if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
      vite.middlewares(req, res);
    });
    await new Promise((resolve, reject) => {
      http.once("error", reject);
      http.listen(0, "127.0.0.1", resolve);
    });
    return { origin: `http://127.0.0.1:${http.address().port}`, close };
  } catch (error) { await close(); throw error; }
}

function domLayout(code) {
  const app = document.querySelector(code ? "[data-media-source]" : "[data-media-case]");
  if (!app) return null;
  const inspect = selector => {
    const node = app.querySelector(selector);
    if (!node) return null;
    const { left, top, width, height } = node.getBoundingClientRect();
    return { left, top, width, height, font: Number.parseFloat(getComputedStyle(node).fontSize), text: node.textContent.trim() };
  };
  const logo = app.querySelector(".identity img");
  if (!logo?.complete || !logo.naturalWidth || document.fonts.status !== "loaded") return null;
  const regions = { logo: inspect(".identity img"), ticker: inspect("h1"), template: inspect(".dek"), context: inspect(".case-context"), window: inspect(".media-window") };
  if (code) Object.assign(regions, { code: inspect(".source-excerpt"), codeLine: inspect("[data-source-line]"), inputs: inspect(".case-inputs") });
  else Object.assign(regions, { status: inspect(".replay-status"), plot: inspect(".case-plot"), reveal: inspect(".case-release"),
    marker: inspect("[data-signal-id]"), stats: inspect("[data-case-stats=baseline]"), forward: inspect("[data-case-stats=forward]"), basis: inspect(".chart-head p") });
  return { regions, hasCanvas: !!app.querySelector("canvas.chart-gl"), height: Math.ceil(app.getBoundingClientRect().bottom + scrollY),
    width: innerWidth, scrollWidth: document.documentElement.scrollWidth, scrollY, scale: devicePixelRatio,
    lines: code ? [...app.querySelectorAll("[data-source-line]")].map(node => [Number(node.dataset.sourceLine), node.textContent]) : null,
    caseId: code ? app.dataset.mediaSource : app.dataset.mediaCase };
}

function assertLayout(layout, { record, profile, expected, code = false, excerpt, showAttribution }) {
  const p = record.payload;
  const { regions } = layout;
  const outputHeight = code ? layout.height : profile.height;
  if (layout.caseId !== record.id || layout.width !== profile.width || layout.scale !== profile.scale || layout.scrollY !== 0 ||
    layout.scrollWidth > layout.width || layout.height > outputHeight || outputHeight > 2400) {
    if (p.source.kind === "synthetic") console.error({ code, width: layout.width, height: layout.height, scale: layout.scale,
      scrollWidth: layout.scrollWidth, scrollY: layout.scrollY, expected: profile });
    fail("capture-content-overflows-profile");
  }
  const required = ["logo", "ticker", "template", "context", "window", ...(code ? ["code", "codeLine", "inputs"] : ["status", "plot", "reveal", "basis"])];
  for (const key of required) {
    const rect = regions[key];
    if (!rect || rect.width <= 0 || rect.height <= 0 || rect.left < 0 || rect.top < 0 ||
      rect.left + rect.width > profile.width + .5 || rect.top + rect.height > outputHeight + .5) fail("capture-labelled-region-clipped");
    if (!["logo", "plot", "code"].includes(key) && rect.font * 360 / profile.width < 11.5) fail("capture-label-too-small");
  }
  if (regions.ticker.text !== p.listing.symbol || !regions.template.text.includes(p.config.template.label) ||
    !regions.template.text.includes(`v${p.config.template.version}`) || !regions.template.text.includes(p.signal.direction === "up" ? "Upside" : "Downside") ||
    !regions.context.text.includes(p.signal.day) || (showAttribution || p.source.kind === "synthetic") && !regions.context.text.includes(p.source.attribution) ||
    !showAttribution && p.source.kind === "real" && [regions.context, regions.window].some(r => r.text.includes(p.source.attribution)) ||
    !regions.window.text.includes(p.source.kind === "synthetic" ? "Synthetic" : "Simulated backtest") ||
    !regions.window.text.includes(p.simulation.baseline.start) || !regions.window.text.includes(p.simulation.h ?? p.signal.day) ||
    p.selection.mode === "historical" && !regions.context.text.includes("Historical forward replay")) fail("capture-provenance-label-mismatch");
  if (code) {
    const lines = excerpt.flatMap(section => section.lines.map((line, i) => [section.from + i, line]));
    if (canonicalJson(layout.lines) !== canonicalJson(lines) || !regions.inputs.text.includes("Resolved inputs")) fail("capture-source-render-mismatch");
  } else {
    if (!layout.hasCanvas || !regions.status.text.includes(expected.day) || !regions.basis.text.includes("USD split-only")) fail("capture-chart-label-mismatch");
    if (expected.phase === "pre-signal" ? (regions.stats || regions.marker || !regions.reveal.text.includes("No signal revealed")) :
      (!regions.stats || !regions.reveal.text.includes(p.signal.day) || !regions.reveal.text.includes(p.config.template.family === 5 ? "RSI SMA 14" : p.config.template.family === 4 ? "RSI 14" : "USD"))) fail("capture-evidence-label-mismatch");
    if (expected.day === p.signal.day && expected.order === "pending" && !regions.stats.text.includes("pending")) fail("capture-pending-label-mismatch");
    if (Boolean(regions.forward) !== Boolean(p.simulation.h && expected.day === p.simulation.h)) fail("capture-forward-label-mismatch");
    for (const key of ["stats", "forward", "marker"]) {
      const rect = regions[key];
      if (rect && (rect.top < 0 || rect.left < 0 || rect.top + rect.height > outputHeight + .5 || rect.left + rect.width > profile.width + .5)) fail("capture-evidence-clipped");
    }
  }
  return outputHeight;
}

function pngData(result, width, height) {
  const data = Buffer.from(result.data, "base64");
  if (data.length < 24 || data.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" || data.readUInt32BE(16) !== width || data.readUInt32BE(20) !== height) fail("capture-screenshot-dimensions-mismatch");
  return data;
}

/** Callback receives already-authorized images only. The server never serves a case as a static asset. */
export async function renderCase({ record, plan, profile, compiled, source, excerpt, showAttribution = true, onChart, onSource }) {
  const lab = await isolatedLab(compiled);
  let browser;
  try {
    try { browser = await openLocalBrowser({ origin: lab.origin, inspectRequests: true }); }
    catch (error) { fail(error.code === "ENOENT" ? "capture-missing-browser" : "capture-browser-start-failed"); }
    const { command, page } = browser;
    const measure = code => page(domLayout, code);
    const verifyActive = () => {
      if (!browser.offline()) {
        if (record.payload.source.kind === "synthetic") console.error({ refusedOrigins: browser.violations() });
        fail("capture-off-origin-request");
      }
      if (browser.exceptions.length) fail("capture-browser-diagnostic");
    };
    const button = label => pollLocal("capture control", async () => {
      verifyActive();
      return page(label => {
        const node = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === label);
        if (!node || node.disabled) return false;
        node.click(); return true;
      }, label);
    }).catch(async error => {
      if (!error.message.startsWith("Timed out")) throw error;
      if (record.payload.source.kind === "synthetic") console.error({ browserErrors: browser.errors, page: await page(() => document.body?.innerText.slice(0, 250)) });
      fail(label === "Scanner" ? "capture-scanner-control-unavailable" : "capture-next-session-control-unavailable");
    });
    async function screenshot(height, beyond) {
      verifyActive();
      let image;
      try { image = await command("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: beyond,
        clip: { x: 0, y: 0, width: profile.width, height, scale: 1 } }); }
      catch { fail("capture-screenshot-failed"); }
      return pngData(image, profile.width * profile.scale, height * profile.scale);
    }
    await command("Emulation.setDeviceMetricsOverride", { width: profile.width, height: profile.height, deviceScaleFactor: profile.scale, mobile: false });
    const navigation = await command("Page.navigate", { url: `${lab.origin}/?capture=1&attribution=${showAttribution ? "1" : "0"}` });
    if (navigation.errorText) fail("capture-lab-navigation-failed");
    await button("Scanner");
    await pollLocal("local case picker", () => page(() => !!document.querySelector('.scanner-controls input[type="file"]'))).catch(() => fail("capture-case-picker-unavailable"));
    await page(json => {
      const file = new File([json], "case.json", { type: "application/json" });
      const transfer = new DataTransfer(); transfer.items.add(file);
      const input = document.querySelector('.scanner-controls input[type="file"]');
      input.files = transfer.files; input.dispatchEvent(new Event("change", { bubbles: true }));
    }, JSON.stringify(record));
    for (const [i, expected] of plan.entries()) {
      if (i) await button("Step one session");
      let previous;
      try {
        previous = await pollLocal("committed renderer and fonts", async () => {
          verifyActive();
          const state = await page(() => ({ frame: window.__chartlangCaseSnapshot?.(), error: document.querySelector(".case-plot [role=alert], .scanner-controls [role=alert]")?.textContent }));
          if (state.error?.includes("WebGL2")) fail("capture-webgl2-unavailable");
          if (state.error || state.frame?.error) fail("capture-renderer-error");
          if (!state.frame?.ready) return false;
          const parity = assertFrameParity(state.frame, record, expected);
          const layout = await measure(false);
          if (!layout) return false;
          assertLayout(layout, { record, profile, expected, showAttribution });
          return { state: state.frame, parity, layout };
        });
      } catch (error) { if (error.message.startsWith("Timed out")) fail("capture-renderer-not-ready"); throw error; }
      const image = await screenshot(profile.height, false);
      const settled = await page(() => window.__chartlangCaseSnapshot?.());
      if (!settled || canonicalJson(settled) !== canonicalJson(previous.state)) fail("capture-frame-changed-during-screenshot");
      await onChart({ image, evidence: previous.parity, regions: previous.layout.regions });
    }
    await page(async exact => { await window.__chartlangShowSource(exact); }, source);
    const layout = await pollLocal("exact source view", () => measure(true)).catch(() => fail("capture-source-view-unavailable"));
    const height = assertLayout(layout, { record, profile, code: true, excerpt, showAttribution });
    const image = await screenshot(height, height > profile.height);
    await onSource({ image, height, regions: layout.regions });
    verifyActive();
    const version = await command("Browser.getVersion");
    return version.product;
  } finally { try { await browser?.close(); } finally { await lab.close(); } }
}
