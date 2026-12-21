import { useMemo, useState } from "react";
import {
  compareExecutionModels,
  createEmaCrossEvaluator,
  DEFAULT_EXECUTION_CONFIG,
  exportComparisonJson,
  type EquityPoint,
  type ExecutionComparison,
  type LedgerEntry,
} from "../../src/replay/execution-model";
import {
  REALITY_CHECK_STRATEGY,
  SYNTHETIC_REALITY_CHECK_BARS,
  SYNTHETIC_REALITY_CHECK_FIXTURE,
} from "./fixture";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const num = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 });

const signedPct = (v: number) => `${v > 0 ? "+" : ""}${pct.format(v)}`;
const signedUsd = (v: number) => `${v > 0 ? "+" : ""}${usd.format(v)}`;

const COST_PRESETS = [
  { label: "Zero cost (gap only)", feeBps: 0, slippageBps: 0 },
  { label: "Default (5 / 5 bps)", feeBps: 5, slippageBps: 5 },
  { label: "Stressed (10 / 15 bps)", feeBps: 10, slippageBps: 15 },
] as const;

export function ExecutionRealityCheckView({ onBack }: { onBack?: () => void }) {
  const [feeBps, setFeeBps] = useState<number>(DEFAULT_EXECUTION_CONFIG.feeBps);
  const [slippageBps, setSlippageBps] = useState<number>(DEFAULT_EXECUTION_CONFIG.slippageBps);
  const [initialCapital, setInitialCapital] = useState<number>(DEFAULT_EXECUTION_CONFIG.initialCapital);
  const [exportStatus, setExportStatus] = useState<string>("");

  const comparison = useMemo<ExecutionComparison>(() => {
    const evaluator = createEmaCrossEvaluator(5, 12);
    return compareExecutionModels({
      bars: SYNTHETIC_REALITY_CHECK_BARS,
      evaluateSignal: evaluator,
      config: {
        initialCapital: Number.isFinite(initialCapital) && initialCapital > 0 ? initialCapital : DEFAULT_EXECUTION_CONFIG.initialCapital,
        feeBps: Number.isFinite(feeBps) && feeBps >= 0 && feeBps <= 10_000 ? feeBps : 0,
        slippageBps: Number.isFinite(slippageBps) && slippageBps >= 0 && slippageBps < 10_000 ? slippageBps : 0,
      },
      fixture: SYNTHETIC_REALITY_CHECK_FIXTURE,
      strategy: REALITY_CHECK_STRATEGY,
    });
  }, [feeBps, slippageBps, initialCapital]);

  const jsonExport = useMemo(() => exportComparisonJson(comparison), [comparison]);

  function downloadJson() {
    const blob = new Blob([jsonExport], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `execution-reality-check-${comparison.fixture.id}-${comparison.assumptions.feeBps}fee-${comparison.assumptions.slippageBps}slip.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setExportStatus("Exported assumptions & trade ledger JSON.");
  }

  const ideal = comparison.idealized.metrics;
  const real = comparison.realistic.metrics;
  const delta = comparison.delta;

  return (
    <main className="lab reality-check">
      <header className="masthead">
        <div className="identity">
          <img src={`${import.meta.env.BASE_URL}chartlang-logo.png`} width={480} height={86} alt="Chartlang" />
        </div>
        <div className="mast-meta">
          <span className="study-id">LAB 03</span>
          <span className="simulated">Synthetic fixture</span>
          {onBack && <button type="button" className="lab-nav" onClick={onBack}>Study</button>}
        </div>
      </header>

      <section className="intro" aria-labelledby="rc-title">
        <div>
          <h1 id="rc-title">Execution reality check</h1>
          <p className="dek">Same confirmed-close signals: idealized close-fill vs. next-open execution with fees, slippage, and final-bar cutoff.</p>
        </div>
        <div className="rc-export-actions">
          <button type="button" className="replay-button primary" onClick={downloadJson}>Export JSON report</button>
          {exportStatus && <span className="rc-export-status" role="status">{exportStatus}</span>}
        </div>
      </section>

      <div className="rc-banner" role="note">
        <strong>SYNTHETIC FIXTURE — NOT REAL MARKET DATA:</strong> {comparison.fixture.note}
      </div>

      <section className="rc-controls" aria-label="Execution model assumptions">
        <div className="rc-inputs">
          <label>
            Initial capital (USD)
            <input
              type="number"
              min={100}
              max={10_000_000}
              step={500}
              value={initialCapital}
              onChange={(e) => setInitialCapital(Math.max(100, Number(e.target.value) || DEFAULT_EXECUTION_CONFIG.initialCapital))}
            />
          </label>
          <label>
            Fee (bps / fill)
            <input
              type="number"
              min={0}
              max={500}
              step={1}
              value={feeBps}
              onChange={(e) => setFeeBps(Math.max(0, Math.min(500, Number(e.target.value) || 0)))}
            />
          </label>
          <label>
            Slippage (bps / fill)
            <input
              type="number"
              min={0}
              max={500}
              step={1}
              value={slippageBps}
              onChange={(e) => setSlippageBps(Math.max(0, Math.min(500, Number(e.target.value) || 0)))}
            />
          </label>
        </div>
        <div className="rc-presets" aria-label="Cost presets">
          {COST_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className={`replay-button${feeBps === preset.feeBps && slippageBps === preset.slippageBps ? " primary" : ""}`}
              onClick={() => { setFeeBps(preset.feeBps); setSlippageBps(preset.slippageBps); }}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </section>

      <section className="rc-comparison-grid" aria-label="Idealized vs execution model comparison">
        <article className="rc-card rc-card-ideal">
          <header>
            <h2>Idealized reference</h2>
            <span>Same-bar close · 0 bps fee · 0 bps slippage</span>
          </header>
          <dl>
            <div><dt>Net return</dt><dd>{signedPct(ideal.netReturn)}</dd></div>
            <div><dt>Net PnL</dt><dd>{signedUsd(ideal.netPnl)}</dd></div>
            <div><dt>Max drawdown</dt><dd>{pct.format(ideal.maxDrawdown)}</dd></div>
            <div><dt>Turnover</dt><dd>{num.format(ideal.turnover)}× ({usd.format(ideal.totalTradedNotional)})</dd></div>
            <div><dt>Total costs</dt><dd>{usd.format(ideal.totalCosts)}</dd></div>
            <div><dt>Fills / Unexecuted</dt><dd>{ideal.executedFills} filled · {ideal.unexecutedSignals} unexecuted</dd></div>
          </dl>
        </article>

        <article className="rc-card rc-card-real">
          <header>
            <h2>Execution model</h2>
            <span>Next-bar open · {comparison.assumptions.feeBps} bps fee · {comparison.assumptions.slippageBps} bps slippage</span>
          </header>
          <dl>
            <div><dt>Net return</dt><dd>{signedPct(real.netReturn)}</dd></div>
            <div><dt>Net PnL</dt><dd>{signedUsd(real.netPnl)}</dd></div>
            <div><dt>Max drawdown</dt><dd>{pct.format(real.maxDrawdown)}</dd></div>
            <div><dt>Turnover</dt><dd>{num.format(real.turnover)}× ({usd.format(real.totalTradedNotional)})</dd></div>
            <div><dt>Total costs</dt><dd>{usd.format(real.totalCosts)} (Fee {usd.format(real.totalFees)} + Slip {usd.format(real.totalSlippageCost)})</dd></div>
            <div><dt>Fills / Unexecuted</dt><dd>{real.executedFills} filled · {real.unexecutedSignals} unexecuted</dd></div>
          </dl>
        </article>

        <article className="rc-card rc-card-delta">
          <header>
            <h2>Reality gap (Execution − Idealized)</h2>
            <span>Combined impact of next-open gaps, bps costs, and final-bar rule</span>
          </header>
          <dl>
            <div><dt>Net return delta</dt><dd className={delta.netReturnDiff < 0 ? "rc-neg" : "rc-pos"}>{signedPct(delta.netReturnDiff)}</dd></div>
            <div><dt>Net PnL delta</dt><dd className={delta.netPnlDiff < 0 ? "rc-neg" : "rc-pos"}>{signedUsd(delta.netPnlDiff)}</dd></div>
            <div><dt>Drawdown delta</dt><dd>{signedPct(delta.maxDrawdownDiff)}</dd></div>
            <div><dt>Turnover delta</dt><dd>{num.format(delta.turnoverDiff)}×</dd></div>
            <div><dt>Cost drag</dt><dd className="rc-neg">{usd.format(real.totalCosts)} ({pct.format(real.costDragReturn)} of capital)</dd></div>
            <div><dt>Final-bar signals</dt><dd>{real.unexecutedSignals} held unexecuted (no next candle)</dd></div>
          </dl>
        </article>
      </section>

      <section className="chart rc-chart-section" aria-label="Equity curve comparison chart">
        <header className="chart-head">
          <div>
            <h2>Equity curve comparison</h2>
            <p>{comparison.fixture.name} · {comparison.strategy.name}</p>
          </div>
          <div className="rc-legend">
            <span><i className="rc-swatch ideal" /> Idealized (close-fill)</span>
            <span><i className="rc-swatch real" /> Execution model (next-open + costs)</span>
          </div>
        </header>
        <EquityCurveSvg
          idealized={comparison.idealized.equityCurve}
          realistic={comparison.realistic.equityCurve}
          realisticLedger={comparison.realistic.ledger}
        />
      </section>

      <section className="rc-ledger-section" aria-labelledby="rc-ledger-title">
        <header className="rc-section-head">
          <div>
            <h2 id="rc-ledger-title">Execution model trade ledger</h2>
            <p>Every signal is evaluated after bar close; earliest fill is the next bar&apos;s open. Final-bar signals without a following candle stay unexecuted.</p>
          </div>
        </header>
        <div className="rc-table-wrap">
          <table className="rc-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Action</th>
                <th>Status</th>
                <th>Signal day</th>
                <th>Signal close</th>
                <th>Exec day</th>
                <th>Raw open</th>
                <th>Fill price</th>
                <th>Gap</th>
                <th>Qty</th>
                <th>Fee</th>
                <th>Slippage</th>
                <th>Realized PnL</th>
              </tr>
            </thead>
            <tbody>
              {comparison.realistic.ledger.map((entry) => (
                <tr key={entry.id} data-status={entry.status}>
                  <td>{entry.id}</td>
                  <td>{entry.action}</td>
                  <td><span className={`rc-status-pill ${entry.status}`}>{entry.status === "unexecuted" ? "unexecuted (no next bar)" : entry.status}</span></td>
                  <td>{entry.signalDay}</td>
                  <td>{num.format(entry.signalClose)}</td>
                  <td>{entry.status === "filled" ? entry.executionDay : "—"}</td>
                  <td>{entry.status === "filled" ? num.format(entry.referencePrice) : "—"}</td>
                  <td>{entry.status === "filled" ? num.format(entry.executionPrice) : "—"}</td>
                  <td>{entry.status === "filled" ? signedPct(entry.gapPct) : "—"}</td>
                  <td>{entry.status === "filled" ? entry.quantity : "—"}</td>
                  <td>{entry.status === "filled" ? usd.format(entry.fee) : "—"}</td>
                  <td>{entry.status === "filled" ? usd.format(entry.slippageCost) : "—"}</td>
                  <td>{entry.status === "filled" && entry.realizedPnl !== null ? signedUsd(entry.realizedPnl) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rc-limits" aria-labelledby="rc-limits-title">
        <h2 id="rc-limits-title">Model assumptions &amp; limits</h2>
        <ul>
          {comparison.assumptions.modelLimits.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
      </section>

      <details className="observations rc-json-preview">
        <summary>Inspect exported JSON payload (assumptions + trade ledger)</summary>
        <pre>{jsonExport}</pre>
      </details>
    </main>
  );
}

function EquityCurveSvg({
  idealized,
  realistic,
  realisticLedger,
}: {
  idealized: readonly EquityPoint[];
  realistic: readonly EquityPoint[];
  realisticLedger: readonly LedgerEntry[];
}) {
  const width = 920;
  const height = 260;
  const pad = { top: 20, right: 24, bottom: 32, left: 68 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const allValues = [...idealized.map(p => p.equity), ...realistic.map(p => p.equity)];
  const minVal = Math.min(...allValues);
  const maxVal = Math.max(...allValues);
  const span = Math.max(1, maxVal - minVal);
  const yMin = minVal - span * 0.08;
  const yMax = maxVal + span * 0.08;

  const xOf = (index: number) => pad.left + (idealized.length > 1 ? (index / (idealized.length - 1)) * plotW : 0);
  const yOf = (val: number) => pad.top + ((yMax - val) / (yMax - yMin)) * plotH;

  const pathFor = (series: readonly EquityPoint[]) =>
    series.map((pt, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(2)},${yOf(pt.equity).toFixed(2)}`).join(" ");

  const ticks = [0, 0.25, 0.5, 0.75, 1].map(t => yMin + t * (yMax - yMin));
  const unexecuted = realisticLedger.filter(e => e.status === "unexecuted");

  return (
    <div className="rc-svg-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Equity curve comparing idealized close-fill and realistic next-open execution">
        {ticks.map((val, idx) => (
          <g key={idx}>
            <line x1={pad.left} x2={width - pad.right} y1={yOf(val)} y2={yOf(val)} stroke="#27334b" strokeDasharray="3 3" />
            <text x={pad.left - 8} y={yOf(val) + 4} textAnchor="end" fill="#94a4bd" fontSize="11" fontFamily="var(--mono)">
              {usd.format(val)}
            </text>
          </g>
        ))}
        <path d={pathFor(idealized)} fill="none" stroke="#00a888" strokeWidth="2.2" strokeDasharray="6 4" />
        <path d={pathFor(realistic)} fill="none" stroke="#829cff" strokeWidth="2.6" />
        {unexecuted.map((entry) => {
          const pt = realistic[entry.signalBarIndex];
          if (!pt) return null;
          return (
            <g key={entry.id}>
              <circle cx={xOf(entry.signalBarIndex)} cy={yOf(pt.equity)} r="5.5" fill="#ffbf78" stroke="#070c19" strokeWidth="2" />
              <text x={xOf(entry.signalBarIndex) - 8} y={yOf(pt.equity) - 10} textAnchor="end" fill="#ffbf78" fontSize="11" fontFamily="var(--mono)">
                Unexecuted final signal
              </text>
            </g>
          );
        })}
        <text x={pad.left} y={height - 8} fill="#94a4bd" fontSize="11" fontFamily="var(--mono)">{idealized[0]?.day}</text>
        <text x={width - pad.right} y={height - 8} textAnchor="end" fill="#94a4bd" fontSize="11" fontFamily="var(--mono)">{idealized[idealized.length - 1]?.day}</text>
      </svg>
    </div>
  );
}
