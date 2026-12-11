// Copyright (c) 2026 Invinite. Licensed under the MIT License.
// Mount and worker asset conventions adapted from the upstream React starter.
import { createWorkerHost, type HostCompiledScript } from "@invinite-org/chartlang-host-worker";
import StudyWorker from "@invinite-org/chartlang-host-worker/worker-boot?worker";
import type { DailyCandle } from "./daily-ohlc";
import type { CandleEvent, RunnerEmissions } from "@invinite-org/chartlang-adapter-kit";
import type { CasePayload } from "./scanner-case";
import { rsiSignalPlot } from "./signal-catalog";
import { makeScreenContext, screenBundle, verifyScreenArtifact } from "./signal-evaluation";
import { createCaseReplay, createReplay, DEMO_REPLAY, replayTimeWindow, type CaseReplaySnapshot, type ReplayConfig, type ReplaySnapshot } from "./replay";
import { DEFAULT_FAST_LENGTH, historyFrom, readStudy, type FastLength, type StudyReadings } from "./study";
import type { AxisRenderInfo } from "./vendor/webgl/axes";
import { WEBGL_CAPABILITIES } from "./vendor/webgl/capabilities";
import { createWebglAdapter, runWebglEvent, runWebglLoop, type WebglAdapterHandle } from "./vendor/webgl/createWebglAdapter";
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

export const CASE_PLOT_COLORS = { "Rule level": "#c78637", "Fast SMA": "#299fac", "RSI 14": "#9887ef", "RSI SMA 14": "#e8bc71" } as const;

async function loadCaseStudy(payload: CasePayload, signal: AbortSignal): Promise<HostCompiledScript> {
  const response = await fetch(`${import.meta.env.BASE_URL}study/daily-screens-v1.json`, { signal });
  if (!response.ok) throw new Error("Compiled screen unavailable. Run pnpm study:compile, then reload.");
  const bundle = screenBundle(payload.config, await response.json());
  await verifyScreenArtifact(payload.config, bundle);
  return bundle;
}

type MountOptions = {
  onAxes: (info: AxisRenderInfo) => void;
  onSelect: (index: number) => void;
  onStudy?: (length: FastLength, readings: StudyReadings) => void;
  onReplay?: (snapshot: ReplaySnapshot) => void;
  caseReplay?: { payload: CasePayload; publish: (snapshot: CaseReplaySnapshot) => void };
  replayConfig?: ReplayConfig;
  onError: (message: string) => void;
};

export function mountChart(container: HTMLElement, rows: readonly DailyCandle[], opts: MountOptions) {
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
  type AnyReplay = ReplaySnapshot | CaseReplaySnapshot;
  let replay: { start: () => Promise<AnyReplay | undefined>; step: () => Promise<AnyReplay | undefined> } | undefined;
  const caseReplay = opts.caseReplay;
  const replaying = Boolean(opts.onReplay || caseReplay);
  let replayCount = 0;
  let stagedAxes: AxisRenderInfo[] | undefined;

  async function publishReplay(advance: () => Promise<AnyReplay | undefined>) {
    try {
      const snapshot = await advance();
      if (!snapshot || signal.aborted) return;
      replayCount = snapshot.rows.length;
      const axes = stagedAxes;
      stagedAxes = undefined;
      for (const info of axes ?? []) opts.onAxes(info);
      if ("readings" in snapshot) opts.onReplay?.(snapshot);
      else caseReplay?.publish(snapshot);
    } catch (error) { fail(error); }
  }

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
    const last = Math.min((replaying ? replayCount : rows.length) - 1, Math.floor(xMax));
    if (last < first) return;
    const candidate = Math.round(xMin + (x / rect.width) * (xMax - xMin));
    if (replaying && candidate >= replayCount) return;
    opts.onSelect(Math.min(last, Math.max(first, candidate)));
  }

  const event = replaying ? undefined : historyFrom(rows);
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
            opts.onStudy?.(activeLength, readings);
            return true;
          },
        });
        applied = version;
      }
    } catch (error) { fail(error); }
    finally { running = false; }
  }

  const replayConfig = opts.replayConfig ?? DEMO_REPLAY;
  const recovery = replaying ? "Reset replay" : "Retry chart";
  const contextLost = () => new Error(`The WebGL2 context was lost. ${recovery} to open a new context.`);

  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", CONTEXT_OPTIONS);
    if (!gl) throw new WebGl2UnsupportedError();
    host = createWorkerHost({
      workerLike: new StudyWorker(),
      capabilities: WEBGL_CAPABILITIES,
      resolveInputs: () => caseReplay?.payload.config.inputs ?? { fastLength: activeLength, replayLevel: replayConfig.level, showReplayLevel: Boolean(opts.onReplay) },
      onWorkerError: (message) => fail(new Error(`Chartlang worker: ${message}`)),
    });
    adapter = createWebglAdapter({
      canvas,
      host,
      candleSource: { async *[Symbol.asyncIterator]() { if (event) yield event; } },
      // The App paints markers from the same committed snapshot as the feed.
      alertBadgeFilter: () => false,
      devicePixelRatio: window.devicePixelRatio || 1,
      initialVisibleBars: 120,
      replayXWindow: replaying ? (count) => replayTimeWindow(count, caseReplay || replayConfig.source === "import" ? 32 : 120) : undefined,
      palette: { ...DEFAULT_PALETTE, gridLine: "#26343b", candleWick: "#99a9b0" },
      requireWebgl2: true,
      fixedYRanges: { rsi: [0, 100] },
      onRenderError: fail,
      onAxes(info) {
        if (info.paneKey === "overlay") axis = info;
        if (info.paneKey === "rsi" || caseReplay && !rsiSignalPlot(caseReplay.payload.config) && info.paneKey === "overlay") bottom = info.cssRect.y + info.cssRect.height;
        if (stagedAxes) stagedAxes.push(info);
        else opts.onAxes(info);
      },
    });
    canvas.addEventListener("webglcontextlost", () => fail(contextLost()), { signal });
    canvas.addEventListener("pointermove", selectAt, { signal });
    canvas.addEventListener("pointerdown", selectAt, { signal });
    observer = new ResizeObserver(resize);
    observer.observe(container);
    watchDpr();
    const replayAdapter = adapter;
    async function consumeReplay(candle: CandleEvent, validate: (emissions: RunnerEmissions) => void) {
      await runWebglEvent(replayAdapter, candle, {
        signal,
        prepareReplay(emissions) {
          validate(emissions);
          stagedAxes = [];
        },
        styleReplay: caseReplay ? (emissions) => ({ ...emissions, plots: emissions.plots.filter(plot => caseReplay.payload.config.template.family !== 3 || plot.title !== "Rule level").map(plot => {
          const color = CASE_PLOT_COLORS[plot.title as keyof typeof CASE_PLOT_COLORS];
          return color && plot.style.kind === "line" ? { ...plot, style: { ...plot.style, color, lineStyle: plot.title === "Rule level" ? "dashed" : "solid" } } : plot;
        }) }) : undefined,
      });
      if (!signal.aborted && gl?.isContextLost()) throw contextLost();
    }
    if (opts.onReplay) replay = createReplay(rows, signal, consumeReplay, replayConfig);
    void (caseReplay ? loadCaseStudy(caseReplay.payload, signal) : loadStudy(signal)).then(async (compiled) => {
      if (signal.aborted) return;
      if (caseReplay) {
        const p = caseReplay.payload;
        const context = await makeScreenContext(p.config, p.datasetId, p.listing.id);
        if (signal.aborted) return;
        replay = createCaseReplay(p, context, signal, consumeReplay);
      }
      if (replay) {
        await replayAdapter.host.load(compiled);
        await publishReplay(replay.start);
      } else {
        bundle = compiled;
        await applyPending();
      }
    }).catch(fail);
  } catch (error) { fail(error); }

  return {
    dispose,
    async stepReplay() {
      if (replay) await publishReplay(replay.step);
    },
    setFastLength(length: FastLength) {
      if (replaying || length === desiredLength) return;
      desiredLength = length;
      revision += 1;
      void applyPending();
    },
  };
}
