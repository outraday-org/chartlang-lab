// Copyright (c) 2026 Invinite. Licensed under the MIT License.
// Mount and worker asset conventions adapted from the upstream React starter.
import { createWorkerHost, type HostCompiledScript } from "@invinite-org/chartlang-host-worker";
import StudyWorker from "@invinite-org/chartlang-host-worker/worker-boot?worker";
import type { DailyClose } from "./candle-fixture";
import { DEFAULT_FAST_LENGTH, historyFrom, readStudy, type FastLength, type StudyReadings } from "./study";
import type { AxisRenderInfo } from "./vendor/webgl/axes";
import { WEBGL_CAPABILITIES } from "./vendor/webgl/capabilities";
import { createWebglAdapter, runWebglLoop, type WebglAdapterHandle } from "./vendor/webgl/createWebglAdapter";
import { DEFAULT_PALETTE } from "./vendor/webgl/layer-descriptor";
import { CONTEXT_OPTIONS, WebGl2UnsupportedError } from "./vendor/webgl/webgl/gl-context";

async function loadStudy(signal: AbortSignal): Promise<HostCompiledScript> {
  const [script, manifest] = await Promise.all([
    fetch(`${import.meta.env.BASE_URL}study/trend-and-momentum.chart.js`, { signal }),
    fetch(`${import.meta.env.BASE_URL}study/manifest.json`, { signal }),
  ]);
  if (!script.ok || !manifest.ok) throw new Error("Compiled study is missing. Run pnpm study:compile, then reload.");
  return { moduleSource: await script.text(), manifest: await manifest.json() };
}

type MountOptions = {
  onAxes: (info: AxisRenderInfo) => void;
  onSelect: (index: number) => void;
  onStudy: (length: FastLength, readings: StudyReadings) => void;
  onError: (message: string) => void;
};

export function mountChart(container: HTMLElement, rows: readonly DailyClose[], opts: MountOptions) {
  const canvas = document.createElement("canvas");
  canvas.className = "chart-gl";
  canvas.setAttribute("aria-hidden", "true");
  container.append(canvas);
  const abort = new AbortController();
  const { signal } = abort;
  let adapter: WebglAdapterHandle | undefined;
  let host: ReturnType<typeof createWorkerHost> | undefined;
  let observer: ResizeObserver | undefined;
  let dprQuery: MediaQueryList | undefined;
  let activeLength = DEFAULT_FAST_LENGTH;
  let desiredLength = DEFAULT_FAST_LENGTH;
  let revision = 0;
  let applied = -1;
  let running = false;
  let bundle: HostCompiledScript | undefined;
  let axis: AxisRenderInfo | undefined;
  let bottom = 0;

  function dispose() {
    if (signal.aborted) return;
    abort.abort();
    observer?.disconnect();
    dprQuery?.removeEventListener("change", watchDpr);
    if (adapter) adapter.dispose();
    else host?.dispose();
    // Every mount creates a fresh canvas; unlike the reusable upstream canvas,
    // Lab can explicitly release the context after deleting its GL resources.
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.remove();
  }

  function fail(error: unknown) {
    if (signal.aborted) return;
    const message = error instanceof WebGl2UnsupportedError
      ? "WebGL2 is unavailable. Open the Lab in a browser with WebGL2 enabled."
      : error instanceof Error ? error.message : String(error);
    dispose();
    opts.onError(message);
  }

  function resize() {
    try {
      adapter?.resize(container.clientWidth, container.clientHeight, window.devicePixelRatio || 1);
    } catch (error) { fail(error); }
  }

  function watchDpr() {
    dprQuery?.removeEventListener("change", watchDpr);
    dprQuery = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    dprQuery.addEventListener("change", watchDpr);
    resize();
  }

  function selectAt(event: PointerEvent) {
    if (!axis || event.button > 0) return;
    const bounds = canvas.getBoundingClientRect();
    const rect = axis.cssRect;
    const x = event.clientX - bounds.left - rect.x;
    const y = event.clientY - bounds.top;
    if (x < 0 || x > rect.width || y < rect.y || y > bottom) return;
    const { xMin, xMax } = axis.window;
    const first = Math.max(0, Math.ceil(xMin));
    const last = Math.min(rows.length - 1, Math.floor(xMax));
    if (last < first) return;
    const candidate = Math.round(xMin + (x / rect.width) * (xMax - xMin));
    opts.onSelect(Math.min(last, Math.max(first, candidate)));
  }

  const event = historyFrom(rows);
  async function applyPending() {
    if (running || !bundle || !adapter || signal.aborted) return;
    running = true;
    try {
      while (applied !== revision && !signal.aborted) {
        const version = revision;
        activeLength = desiredLength;
        await adapter.host.load(bundle);
        await runWebglLoop(adapter, {
          signal,
          replaceHistory(emissions) {
            if (version !== revision) return false;
            const readings = readStudy(emissions, rows);
            opts.onStudy(activeLength, readings);
            return true;
          },
        });
        applied = version;
      }
    } catch (error) { fail(error); }
    finally { running = false; }
  }

  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", CONTEXT_OPTIONS);
    if (!gl) throw new WebGl2UnsupportedError();
    host = createWorkerHost({
      workerLike: new StudyWorker(),
      capabilities: WEBGL_CAPABILITIES,
      resolveInputs: () => ({ fastLength: activeLength }),
      onWorkerError: (message) => fail(new Error(`Chartlang worker: ${message}`)),
    });
    adapter = createWebglAdapter({
      canvas,
      host,
      candleSource: { async *[Symbol.asyncIterator]() { yield event; } },
      devicePixelRatio: window.devicePixelRatio || 1,
      initialVisibleBars: 120,
      palette: { ...DEFAULT_PALETTE, gridLine: "#26343b", candleWick: "#99a9b0" },
      closeOnly: true,
      requireWebgl2: true,
      fixedYRanges: { rsi: [0, 100] },
      onRenderError: fail,
      onAxes(info) {
        if (info.paneKey === "overlay") axis = info;
        if (info.paneKey === "rsi") bottom = info.cssRect.y + info.cssRect.height;
        opts.onAxes(info);
      },
    });
    canvas.addEventListener("webglcontextlost", () => fail(new Error("The WebGL2 context was lost. Retry chart to open a new context.")), { signal });
    canvas.addEventListener("pointermove", selectAt, { signal });
    canvas.addEventListener("pointerdown", selectAt, { signal });
    observer = new ResizeObserver(resize);
    observer.observe(container);
    watchDpr();
    void loadStudy(signal).then((compiled) => {
      bundle = compiled;
      return applyPending();
    }).catch(fail);
  } catch (error) { fail(error); }

  return {
    dispose,
    setFastLength(length: FastLength) {
      if (length === desiredLength) return;
      desiredLength = length;
      revision += 1;
      void applyPending();
    },
  };
}
