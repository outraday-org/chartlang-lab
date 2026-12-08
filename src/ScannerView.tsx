import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CASE_PLOT_COLORS, mountChart } from "./mount-chart";
import { ReplayActions } from "./ReplayActions";
import type { CaseReplaySnapshot } from "./replay";
import { MAX_SCANNER_IMPORT, readScannerBundle, type ScannerBundle } from "./scanner-bundle";
import type { CasePayload, Envelope } from "./scanner-case";
import { GOLDEN_TEMPLATE, ruleOverlay } from "./signal-catalog";
import type { AxisRenderInfo } from "./vendor/webgl/axes";
import { tradeSide, type BacktestResult } from "./backtest";
import { selectedSource, sourceFile, type SourceExcerpt } from "./case-media";

const BASE = import.meta.env.BASE_URL;
const compactNumber = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const pct = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2, minimumFractionDigits: 2 });
const number = (v: number | null | undefined) => v == null ? "—" : compactNumber.format(v);
const price = (v: number | null) => `USD ${number(v)}`;
const EMPTY = [] as const;

function Masthead({ label, action, onBack }: { label: string; action: string; onBack: () => void }) {
  return <header className="masthead">
    <div className="identity"><img src={`${BASE}chartlang-logo.png`} width={480} height={86} alt="Chartlang" /></div>
    <div className="mast-meta"><span>{label}</span><button className="lab-nav" type="button" onClick={onBack}>{action}</button></div>
  </header>;
}

const statusLabels: Record<string, string> = {
  hit: "Hit", "no-hit": "No hit", "missing-d": "Missing session", "provisional-d": "Close not confirmed",
  lookback: "Incomplete lookback", "volume-unavailable": "Volume unavailable", "engine-failure": "Evaluation failed",
};

export function ScannerView({ onBack }: { onBack: () => void }) {
  const [bundle, setBundle] = useState<ScannerBundle>();
  const [demo, setDemo] = useState<ScannerBundle>();
  const [selected, select] = useState<Envelope<CasePayload>>();
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const active = useRef(0);
  const restore = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const resultButtons = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    if (!selected) (restore.current && resultButtons.current.get(restore.current) || heading.current)?.focus();
  }, [selected]);
  useEffect(() => {
    const abort = new AbortController();
    const request = ++active.current;
    async function load() {
      try {
        const response = await fetch(`${BASE}study/scanner-demo-v1.json`, { signal: abort.signal });
        if (!response.ok) throw new Error("fixture-assets-missing");
        const result = await readScannerBundle(await response.json());
        if (result.scan?.payload.source.kind !== "synthetic" || !result.cases.length) throw new Error("fixture-incomplete");
        if (abort.signal.aborted) return;
        setDemo(result);
        if (active.current === request) {
          setBundle(result);
          setFilter(result.scan.payload.configs.find(c => c.template.id === GOLDEN_TEMPLATE)?.key ?? "");
          setLoading(false);
        }
      } catch {
        if (!abort.signal.aborted && active.current === request) { setError("Synthetic demo unavailable. Run pnpm study:compile, then retry."); setLoading(false); }
      }
    }
    void load();
    return () => { abort.abort(); ++active.current; };
  }, [retry]);

  function openCase(record: Envelope<CasePayload>) {
    restore.current = record.id;
    select(record);
  }
  async function importScanner(file: File) {
    const id = ++active.current;
    setError(undefined); setLoading(true);
    try {
      if (file.size > MAX_SCANNER_IMPORT) throw new Error("scanner-file-too-large");
      const next = await readScannerBundle(JSON.parse(await file.text()));
      if (id !== active.current) return;
      setBundle(next); setFilter("");
      if (!next.scan && next.cases[0]) openCase(next.cases[0]);
    } catch (e) {
      if (id === active.current) setError(e instanceof Error && e.message === "scanner-file-too-large" ? "Choose a scanner JSON file smaller than 8 MB." :
        "Scanner file not opened. Choose an intact scan ledger, case record, or bundle from this Lab.");
    } finally { if (id === active.current) setLoading(false); }
  }

  if (selected) return <CaseView key={selected.id} record={selected} onBack={() => select(undefined)} />;
  const ledger = bundle?.scan?.payload;
  const scope = ledger?.scope === "fixture" ? "Synthetic roster" : "Top-500 US common-stock issuer scope";
  const list = ledger?.listings.flatMap(row => row.outcomes.filter(outcome => !filter || outcome.key === filter).map(o => ({ ...o, row }))) ?? [];
  return <main className="lab scanner">
    <Masthead label={ledger?.source.kind === "synthetic" ? "Synthetic" : ledger ? "Private local data" : "Lab"} action="Study" onBack={onBack} />
    <div className="intro scanner-heading"><div><h1 ref={heading} tabIndex={-1}>Scanner</h1><p className="dek">Inspect confirmed daily screens, then replay an exact hit.</p></div></div>
    <div className="source-controls scanner-controls">
      <button type="button" onClick={() => {
        ++active.current; setError(undefined);
        if (demo) { setBundle(demo); setFilter(demo.scan?.payload.configs.find(c => c.template.id === GOLDEN_TEMPLATE)?.key ?? ""); setLoading(false); }
        else { setLoading(true); setRetry(n => n + 1); }
      }}>Synthetic demo</button>
      <label className="source-import">Open local scanner JSON<input type="file" accept=".json,application/json" onChange={event => {
        const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void importScanner(file);
      }} /></label>
      {loading && <p role="status">Loading scanner data…</p>}
      {error && <p role="alert">{error}</p>}
    </div>
    {ledger ? <section className="scan-ledger" aria-labelledby="run-title">
      <header className="scan-run-head"><div><h2 id="run-title"><time dateTime={ledger.session}>{ledger.session}</time> close</h2>
        <p>{scope} / {ledger.source.attribution} / USD split-only OHLC</p></div>
        <label className="scan-filter">Template<select value={filter} onChange={event => setFilter(event.currentTarget.value)}>
          <option value="">All evaluated configurations</option>
          {ledger.configs.map(c => <option key={c.key} value={c.key}>{c.template.label}{c.rvol ? " + RVOL" : ""}</option>)}
        </select></label></header>
      <div className="scan-coverage"><strong>{ledger.status === "complete" ? "Complete scan" : ledger.status === "partial" ? "Partial scan" : "Failed scan"}</strong>
        <span>{ledger.coverage.sessions.confirmed} / {ledger.coverage.sessions.expected} confirmed listings</span>
        <span>{ledger.coverage.configs.filter(c => !filter || c.key === filter).reduce((n, c) => n + c.evaluated, 0)} evaluations</span></div>
      {!list.length && <p className="scan-empty">No eligible listings in this ledger. A missing session is not a no-hit result.</p>}
      <ul className="scan-list">{list.map(({ row, key, state }) => {
        const config = ledger.configs.find(c => c.key === key)!;
        const hit = state === "hit" ? ledger.hits.find(h => h.event.listingId === row.listingId && h.key === key) : undefined;
        const record = bundle?.cases.find(entry => entry.payload.signal.id === hit?.event.id);
        return <li key={`${row.listingId}:${key}`}>
          <span className="scan-symbol"><span aria-label={`Rank ${row.rank}`}>#{row.rank}</span><strong>{row.symbol}</strong></span>
          <span className="scan-rule">{config.template.label}{config.rvol ? " + RVOL" : ""} <small>v{config.template.version}</small></span>
          <span className="scan-outcome" data-status={state}>{statusLabels[state]}</span>
          {record ? <button className="replay-button" type="button" ref={el => { if (el) resultButtons.current.set(record.id, el); else resultButtons.current.delete(record.id); }}
            onClick={() => openCase(record)} aria-label={`Replay ${row.symbol} ${config.template.label}`}>Replay case</button>
            : hit ? <span className="scan-case-unavailable">Case not loaded</span> : <span aria-hidden="true" />}
        </li>;
      })}</ul>
    </section> : !loading && bundle?.cases.map(record => <p key={record.id} className="scan-empty"><button className="replay-button" type="button" onClick={() => openCase(record)}>Reopen {record.payload.listing.symbol} case</button></p>)}
    <p className="scanner-note">A candidate is a confirmed observation, not an order or a recommendation.</p>
  </main>;
}

type PaintSnapshot = { ready: false; caseId: string; error?: string } | { ready: true; caseId: string; scanId: string; day: string; bars: number;
  xMin: number; xMax: number; yMin: number; yMax: number; marker: null | { id: string; day: string }; ended: boolean;
  order: "withheld" | "pending" | "position-open" | "flat"; fills: number };

declare global {
  interface Window {
    __chartlangCaseSnapshot?: () => PaintSnapshot;
    __chartlangShowSource?: (source: string) => Promise<void>;
  }
}
const localhost = () => ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

function CaseView({ record, onBack }: { record: Envelope<CasePayload>; onBack: () => void }) {
  const p = record.payload;
  const capture = localhost() && new URLSearchParams(location.search).get("capture") === "1";
  const showAttribution = !capture || new URLSearchParams(location.search).get("attribution") !== "0";
  const [excerpt, setExcerpt] = useState<SourceExcerpt[]>();
  const heading = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const markerEl = useRef<HTMLSpanElement>(null);
  const chart = useRef<ReturnType<typeof mountChart> | null>(null);
  const stepping = useRef<typeof chart.current>(null);
  const paint = useRef<PaintSnapshot>({ ready: false, caseId: record.id });
  const [attempt, setAttempt] = useState(0);
  const [frame, setFrame] = useState<AxisRenderInfo>();
  const [snapshot, setSnapshot] = useState<CaseReplaySnapshot>();
  const [error, setError] = useState<string>();
  const [selected, setSelected] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pending, setPending] = useState(false);
  const [speed, setSpeed] = useState(6);
  const [painted, setPainted] = useState(false);
  useEffect(() => { heading.current?.focus(); }, []);
  useLayoutEffect(() => {
    if (!localhost()) return;
    const read = () => paint.current;
    window.__chartlangCaseSnapshot = read;
    return () => { if (window.__chartlangCaseSnapshot === read) delete window.__chartlangCaseSnapshot; };
  }, []);
  useLayoutEffect(() => {
    if (!capture || !snapshot?.ended || error || excerpt) return;
    const show = async (source: string) => {
      const verified = await selectedSource(p.config, source);
      if (window.__chartlangShowSource !== show || !paint.current.ready) throw new Error("capture-chart-not-ready");
      paint.current = { ready: false, caseId: record.id };
      setExcerpt(verified);
    };
    window.__chartlangShowSource = show;
    return () => { if (window.__chartlangShowSource === show) delete window.__chartlangShowSource; };
  }, [capture, snapshot?.ended, error, p.config, record.id, excerpt]);
  useEffect(() => {
    if (!box.current || excerpt) return;
    const handle = mountChart(box.current, EMPTY, {
      caseReplay: { payload: p, publish(next) { setSnapshot(next); setSelected(next.rows.length - 1); } },
      onAxes(info) {
        if (info.paneKey !== "overlay") return;
        paint.current = { ready: false, caseId: record.id };
        setFrame(info);
      }, onSelect: setSelected,
      onError(message) { paint.current = { ready: false, caseId: record.id, error: message }; setError(message); setPlaying(false); },
    });
    chart.current = handle;
    return () => { handle.dispose(); if (chart.current === handle) chart.current = null; };
  }, [p, record.id, attempt, excerpt]);
  const ready = Boolean(frame && snapshot && !error);
  const canStep = ready && !snapshot?.ended;
  const isPlaying = playing && canStep;
  const step = useCallback(async () => {
    const owner = chart.current;
    if (!owner || !canStep || stepping.current) return;
    stepping.current = owner;
    paint.current = { ready: false, caseId: record.id };
    setPending(true); setPainted(false);
    try { await owner.stepReplay(); }
    finally { if (stepping.current === owner) { stepping.current = null; if (chart.current === owner) setPending(false); } }
  }, [canStep, record.id]);
  useEffect(() => {
    if (!isPlaying || pending || !painted) return;
    const timer = setTimeout(() => { void step(); }, 1000 / speed);
    return () => clearTimeout(timer);
  }, [isPlaying, pending, painted, speed, step]);
  function reset() {
    chart.current?.dispose(); chart.current = null; stepping.current = null;
    paint.current = { ready: false, caseId: record.id };
    setFrame(undefined); setSnapshot(undefined); setError(undefined); setPending(false); setPlaying(false); setPainted(false);
    setAttempt(n => n + 1);
  }

  const rows = snapshot?.rows ?? EMPTY;
  const day = rows.at(-1)?.day;
  const bounds = frame?.window;
  const first = Math.max(0, Math.ceil(bounds?.xMin ?? 0));
  const last = Math.min(rows.length - 1, Math.floor(bounds?.xMax ?? rows.length - 1));
  const cursor = Math.max(first, Math.min(last, selected));
  const observation = rows[cursor];
  const displayed = snapshot?.signal;
  const markerIndex = snapshot?.signalIndex;
  const markerInView = Boolean(bounds && markerIndex != null && bounds.xMin <= markerIndex && markerIndex <= bounds.xMax);
  const lastPosition = day === p.signal.day ? p.simulation.baseline.rows.at(-1) : day && day > p.signal.day ? p.simulation.forward?.rows.find(r => r.day === day) : undefined;
  const fills = lastPosition ? (day === p.signal.day ? p.simulation.baseline : p.simulation.forward)?.orders.filter(
    order => order.status === "filled" && order.fill.day === day).length ?? 0 : 0;
  useLayoutEffect(() => {
    if (!frame || !snapshot || !day || error || pending || excerpt) return;
    const css = frame.cssRect;
    const node = markerEl.current;
    // mountChart publishes only after drawNow. This layout effect runs after
    // React commits the matching overlay; measure it before declaring ready.
    if (!box.current?.querySelector("canvas.chart-gl") || css.width <= 0 || css.height <= 0) {
      paint.current = { ready: false, caseId: record.id, error: "Chart canvas or viewport unavailable" }; return;
    }
    if (markerInView ? node?.dataset.signalId !== snapshot.signal?.id || !node?.getClientRects().length : !!node) {
      paint.current = { ready: false, caseId: record.id, error: "Signal overlay has not settled" }; return;
    }
    paint.current = { ready: true, caseId: record.id, scanId: p.scanId, day, bars: snapshot.rows.length,
      ...frame.window, marker: markerInView && snapshot.signal ? { id: snapshot.signal.id, day: snapshot.signal.day } : null, ended: snapshot.ended,
      order: !lastPosition ? "withheld" : lastPosition.pending ? "pending" : lastPosition.position ? "position-open" : "flat", fills };
    setPainted(true);
  }, [frame, snapshot, day, pending, error, markerInView, record.id, p.scanId, lastPosition, fills, excerpt]);

  const x = (index: number) => frame ? frame.cssRect.x + (index - frame.window.xMin) / (frame.window.xMax - frame.window.xMin) * frame.cssRect.width : 0;
  const y = (value: number) => frame ? frame.cssRect.y + (frame.window.yMax - value) / (frame.window.yMax - frame.window.yMin) * frame.cssRect.height : 0;
  const direction = p.config.template.direction === "up" ? "Upside" : "Downside";
  const fade = "gapTrade" in p.simulation.model ? p.simulation.model.gapTrade : undefined;
  const side = tradeSide(p.config.template.direction, fade);
  const mode = p.selection.mode === "historical" ? "Historical forward replay" : "Current case · D only";
  const plotTitles = p.config.template.family === 3 ? [] : ruleOverlay(p.config);
  const status = error ? "Replay stopped." : !day || !painted || pending ? "Preparing confirmed candles…" :
    snapshot?.ended ? `Replay complete at ${day}.` : isPlaying ? "Playing confirmed sessions…" : `Paused after the ${day} close.`;
  if (excerpt) return <CaseSource payload={p} caseId={record.id} excerpt={excerpt} mode={mode} direction={direction} showAttribution={showAttribution} onBack={onBack} />;
  return <main className={`lab scanner case-surface${capture ? " case-media" : ""}`} data-media-case={capture ? record.id : undefined}>
    <Masthead label={p.source.kind === "synthetic" ? "Synthetic" : capture ? "Simulation" : "Private local data"} action="Scanner" onBack={onBack} />
    <div className="intro scanner-heading"><div><h1 ref={heading} tabIndex={-1}>{p.listing.symbol}</h1>
      <p className="dek">{p.config.template.label} v{p.config.template.version}{p.config.rvol ? " + RVOL" : ""} / {direction}{fade && ` signal · ${side} trade`}</p></div></div>
    <p className="case-context">{mode} / Target close <time dateTime={p.signal.day}>{p.signal.day}</time>{showAttribution && ` / ${p.source.attribution}`}
      {p.scanStatus !== "complete" && <strong> / Partial scan</strong>}</p>
    {capture && <p className="media-window">{provenanceLabel(p, showAttribution)} · {p.simulation.baseline.start} to {p.simulation.h ?? p.signal.day}</p>}
    <section className="replay-panel" aria-label="Case replay controls"><div className="replay-transport">
      <p className="replay-status" role="status">{status}</p>
      <ReplayActions speed={speed} onSpeed={setSpeed} isPlaying={isPlaying} canStep={canStep && painted} pending={pending}
        onToggle={() => setPlaying(v => !v)} onStep={step} onReset={reset} onExit={onBack} exitLabel="Back to scanner" stepLabel="Step one session" />
    </div></section>
    <section className="chart" aria-label="Confirmed daily candles and rule levels">
      <header className="chart-head"><div><h2>Daily candles</h2><p>USD split-only prices / New York sessions</p></div>
        <div className="case-range">{day ? <><time>{rows[first]?.day}</time>{" "}<span>to <time>{rows[last]?.day}</time></span></> : "No dates loaded"}</div></header>
      <div className="plot case-plot" tabIndex={0} aria-label="Explore confirmed dates with the left and right arrow keys"
        onKeyDown={event => {
          if (!ready || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          setSelected(event.key === "Home" ? first : event.key === "End" ? last : Math.max(first, Math.min(last, cursor + (event.key === "ArrowLeft" ? -1 : 1))));
        }}>
        <div className="canvas-box" ref={box} />
        {ready && frame && observation && <div className="plot-decoration" aria-hidden="true">
          <div className="cursor" style={{ left: x(cursor), height: frame.cssRect.y + frame.cssRect.height }} />
          {markerInView && displayed && markerIndex != null && <span ref={markerEl} className="replay-signal" data-signal-id={displayed.id} data-signal-day={displayed.day}
            style={{ left: x(markerIndex), top: Math.max(frame.cssRect.y + 18, y(rows[markerIndex].high) - 21) }}>
            {displayed.direction === "up" ? "▲" : "▼"}</span>}
        </div>}
        {!ready && <div className="plot-message" role={error ? "alert" : undefined}>{error ? <><strong>Case chart unavailable</strong><p>{error}</p></> : "Waiting for the Chartlang renderer…"}</div>}
      </div>
      <div className="case-readout" aria-label="Selected candle and overlay values">
        <strong data-case-observation={ready ? observation?.day : undefined}>{ready ? observation?.day : "Selected session"}</strong>
        {(["open", "high", "low", "close"] as const).map(field => <span key={field}>{field} <b>{number(ready ? observation?.[field] : null)}</b></span>)}
        {plotTitles.map(title => <span key={title}><i className={title === "Rule level" ? "rule-key" : "average-key"}
          style={{ borderColor: CASE_PLOT_COLORS[title as keyof typeof CASE_PLOT_COLORS] }} aria-hidden="true" />{title} <b>{number(ready ? snapshot?.plots[title][cursor] : null)}</b></span>)}
      </div>
    </section>
    <section className="case-release" aria-labelledby="case-signal-heading">
      <h2 id="case-signal-heading">Confirmed signal</h2>
      {displayed ? <p role="log" className="case-evidence"><span className="signal-key" aria-hidden="true">{displayed.direction === "up" ? "▲" : "▼"}</span>
        <strong>{p.signal.day}</strong> {signalText(p, displayed.evidence.value, displayed.evidence.level)}
        {displayed.evidence.rvol !== null && <> / RVOL {number(displayed.evidence.rvol)}×</>}</p>
        : <p role="log">No signal revealed. Step through the target close to see the rule evaluate.</p>}
    </section>
    {displayed && <section data-case-stats="baseline" className="case-stats" aria-label="Through-signal simulation">
      <ModelSummary title="Through signal date" slice={p.simulation.baseline} />
      <p>Model v{p.simulation.model.version}: USD 10,000 start, 5 bps adverse slippage on market fills, 5 bps fees per fill, integer shares, entry at next scheduled open. Price-only, no dividends. {"gapEntry" in p.simulation.model && "Gap entry requires the next open to be within the signal candle’s high–low range. "}{"exitPolicy" in p.simulation.model && ` Stop: 1 ATR(14); target: ${p.simulation.model.targetR}R. Stop first if both levels are touched.`} {side === "short" && "Short borrow: 3% actual/365 assumed; losses can exceed starting equity. "}Hold at most ten sessions; not a live execution estimate. Hypothetical backtest. Not investment advice.</p>
    </section>}
    {displayed && p.simulation.forward && day === p.simulation.h && <section data-case-stats="forward" className="case-stats" aria-label="Historical forward simulation">
      <ModelSummary title="Historical forward slice" slice={p.simulation.forward} />
    </section>}
    {!capture && ready && <details className="observations case-observations"><summary>View confirmed observations</summary>
      <table><caption>Only committed sessions are shown. Prices in USD.</caption><thead><tr><th scope="col">Session</th><th scope="col">Close</th>
        {plotTitles.map(title => <th scope="col" key={title}>{title}</th>)}</tr></thead>
        <tbody>{rows.map((row, i) => <tr key={row.day}><th scope="row">{row.day}</th><td>{number(row.close)}</td>
          {plotTitles.map(title => <td key={title}>{number(snapshot?.plots[title][i])}</td>)}</tr>)}</tbody></table>
    </details>}
  </main>;
}

const provenanceLabel = (p: CasePayload, showAttribution: boolean) => p.source.kind === "synthetic" ? "Synthetic" : `Simulated backtest${showAttribution ? ` – ${p.source.attribution}` : ""}`;

function CaseSource({ payload: p, caseId, excerpt, mode, direction, showAttribution, onBack }: { payload: CasePayload; caseId: string; excerpt: SourceExcerpt[];
  mode: string; direction: string; showAttribution: boolean; onBack: () => void;
}) {
  return <main className="lab scanner case-media case-source" data-media-source={caseId}>
    <Masthead label={p.source.kind === "synthetic" ? "Synthetic" : "Simulation"} action="Scanner" onBack={onBack} />
    <div className="intro scanner-heading"><div><h1>{p.listing.symbol}</h1>
      <p className="dek">{p.config.template.label} v{p.config.template.version} / {direction}</p></div></div>
    <p className="case-context">{mode} / Signal session <time dateTime={p.signal.day}>{p.signal.day}</time>{showAttribution && ` / ${p.source.attribution}`}</p>
    <p className="media-window">{provenanceLabel(p, showAttribution)} · {p.simulation.baseline.start} to {p.simulation.h ?? p.signal.day} · USD price-only basis</p>
    <section className="case-source-sheet" aria-label="Selected Chartlang source excerpt">
      <h2>{sourceFile(p.config)}</h2>
      <p className="case-inputs"><strong>Resolved inputs</strong> {Object.entries(p.config.inputs).map(([key, value]) => `${key}: ${value}`).join(" / ")}</p>
      {excerpt.map(({ from, through, lines }) => <section key={from} className="source-excerpt" aria-label={`Excerpt, lines ${from} to ${through}`}>
        <h3>Excerpt, lines {from}–{through}</h3>
        {lines.map((line, i) => <div key={from + i} className="source-line"><span aria-hidden="true">{from + i}</span><code data-source-line={from + i}>{line}</code></div>)}
      </section>)}
    </section>
  </main>;
}

function signalText(p: CasePayload, value: number, level: number) {
  if (p.config.template.family === 4) return `RSI 14 ${number(value)} crossed ${p.signal.direction === "up" ? "above" : "below"} ${number(level)}`;
  const operand = p.config.template.family === 2 ? "Fast SMA" : "Close";
  const comparison = p.config.template.family === 3 ? "versus prior close" : p.signal.direction === "up" ? "above" : "below";
  const gap = p.signal.evidence.gap;
  return `${operand} ${price(value)} ${comparison} ${price(level)}${gap === null ? "" : ` / Opening gap ${pct.format(gap)}`}`;
}

function ModelSummary({ title, slice }: { title: string; slice: BacktestResult["baseline"] }) {
  return <><h2>{title}</h2><p>{slice.start} to {slice.end} / {slice.pending ? `${slice.pending.action === "entry" ? "Entry" : "Exit"} pending — no fill yet.` : slice.position ? "Position remains open." : "No open position."}</p>
    <dl><div><dt>Net price return</dt><dd>{slice.return === null ? "—" : pct.format(slice.return)}</dd></div>
      <div><dt>Ending equity</dt><dd>{price(slice.endEquity)}</dd></div>
      <div><dt>Max drawdown</dt><dd>{pct.format(slice.maxDrawdown)}</dd></div>
      <div><dt>Frictionless buy &amp; hold</dt><dd>{slice.benchmarkReturn === null ? "—" : pct.format(slice.benchmarkReturn)}</dd></div>
      <div><dt>Closed trades</dt><dd>{slice.closedTrades}</dd></div></dl></>;
}
