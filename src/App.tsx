import { useEffect, useMemo, useRef, useState } from "react";
import { normalizeDailyCloses, SYNTHETIC_DAILY_CLOSES } from "./candle-fixture";
import { mountChart } from "./mount-chart";
import type { ReplaySnapshot } from "./replay";
import { DEFAULT_FAST_LENGTH, FAST_LENGTHS, STUDY_TITLES, type FastLength, type StudyReadings } from "./study";
import type { AxisRenderInfo } from "./vendor/webgl/axes";

const dateFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const numberFormat = new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateLabel = (day: string) => dateFormat.format(new Date(`${day}T00:00:00.000Z`));
const valueLabel = (value: number | null | undefined) => value == null ? "—" : numberFormat.format(value);
const MARKS = ["close", "fast", "slow", "rsi"];

function seriesResult(input: unknown) {
  try { return { rows: normalizeDailyCloses(input), error: null }; }
  catch (error) { return { rows: [], error: error instanceof Error ? error.message : "Invalid daily close series." }; }
}

export function App({ input = SYNTHETIC_DAILY_CLOSES }: { input?: unknown }) {
  const { rows, error } = useMemo(() => seriesResult(input), [input]);
  const [pickedLength, setPickedLength] = useState<FastLength>(DEFAULT_FAST_LENGTH);
  const [replayOpen, setReplayOpen] = useState(false);
  // Only the built-in fixture is eligible. An injected series is never
  // replaced or replayed implicitly.
  const isDemo = input === SYNTHETIC_DAILY_CLOSES;
  useEffect(() => { if (!isDemo) setReplayOpen(false); }, [isDemo]);
  const replay = isDemo && replayOpen;
  return <ChartView key={replay ? "replay" : isDemo ? "demo" : "custom"} sourceRows={rows} dataError={error}
    replay={replay} isDemo={isDemo} pickedLength={pickedLength} setPickedLength={setPickedLength}
    setReplayOpen={setReplayOpen} />;
}

type ChartViewProps = {
  sourceRows: ReturnType<typeof seriesResult>["rows"];
  dataError: string | null;
  replay: boolean;
  isDemo: boolean;
  pickedLength: FastLength;
  setPickedLength: (length: FastLength) => void;
  setReplayOpen: (open: boolean) => void;
};

function ChartView({ sourceRows, dataError, replay, isDemo, pickedLength, setPickedLength, setReplayOpen }: ChartViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const mount = useRef<ReturnType<typeof mountChart> | null>(null);
  const stepping = useRef<typeof mount.current>(null);
  const [pending, setPending] = useState(false);
  const [snapshot, setSnapshot] = useState<ReplaySnapshot>();
  const [normalStudy, setStudy] = useState<{ readings: StudyReadings; length: FastLength }>();
  const [selected, setSelected] = useState(116);
  const [frame, setFrame] = useState<{ price: AxisRenderInfo; rsi: AxisRenderInfo }>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!box.current || (!replay && !sourceRows.length)) return;
    let price: AxisRenderInfo | undefined;
    const chart = mountChart(box.current, sourceRows, {
      onAxes(info) {
        if (info.paneKey === "overlay") price = info;
        if (info.paneKey === "rsi" && price) setFrame({ price, rsi: info });
      },
      onSelect: setSelected,
      onStudy: (length, readings) => setStudy({ length, readings }),
      onReplay: replay ? (next) => {
        setSnapshot(next);
        setSelected(next.rows.length - 1);
      } : undefined,
      onError: setError,
    });
    mount.current = chart;
    return () => { chart.dispose(); mount.current = null; };
  }, [sourceRows, replay, attempt]);
  useEffect(() => { if (!replay) mount.current?.setFastLength(pickedLength); }, [pickedLength, sourceRows, replay, attempt]);

  function restart() {
    mount.current?.dispose();
    mount.current = null;
    stepping.current = null;
    setPending(false);
    setSnapshot(undefined);
    setError(undefined);
    setFrame(undefined);
    setStudy(undefined);
    setAttempt((previous) => previous + 1);
  }

  async function step() {
    const chart = mount.current;
    if (!chart || stepping.current || !snapshot || snapshot.ended || error) return;
    stepping.current = chart;
    setPending(true);
    try { await chart.stepReplay(); }
    finally {
      if (stepping.current === chart) {
        stepping.current = null;
        if (mount.current === chart) setPending(false);
      }
    }
  }

  const rows = replay ? snapshot?.rows ?? [] : sourceRows;
  const study = replay ? snapshot && { readings: snapshot.readings, length: DEFAULT_FAST_LENGTH } : normalStudy;
  const first = Math.max(0, Math.ceil(frame?.price.window.xMin ?? 0));
  const last = Math.min(rows.length - 1, Math.floor(frame?.price.window.xMax ?? (rows.length - 1)));
  const index = Math.max(first, Math.min(last, selected));
  const day = rows[index]?.day;
  const from = rows[first]?.day;
  const to = rows[last]?.day;
  const fast = study?.length ?? DEFAULT_FAST_LENGTH;
  const available = !error && !dataError;
  const ready = available && Boolean(frame && study);
  const committedDay = snapshot?.rows.at(-1)?.day;
  const replayStatus = error || dataError ? "Replay stopped. Reset to try again."
    : !ready || !committedDay ? "Preparing replay…"
    : pending ? "Confirming the next close…"
    : snapshot?.ended ? "End of demo series."
    : `Paused after the ${dateLabel(committedDay)} close.`;
  const cursorX = frame && frame.price.cssRect.x + frame.price.cssRect.width * (index - frame.price.window.xMin) /
    (frame.price.window.xMax - frame.price.window.xMin);
  const rsiRect = frame?.rsi.cssRect;
  const lastValue = (title: (typeof STUDY_TITLES)[number]) => ready ? study?.readings[title][index] : undefined;
  const currentRsi = lastValue("RSI 14");
  const fastEma = lastValue("Fast EMA");
  const slowEma = lastValue("EMA 50");
  const observation = currentRsi != null && fastEma != null && slowEma != null
    ? `${fastEma > slowEma ? "Fast EMA above slow EMA" : fastEma < slowEma ? "Fast EMA below slow EMA" : "EMAs equal"} · ${currentRsi > 70 ? "RSI above 70" : currentRsi < 30 ? "RSI below 30" : currentRsi < 50 ? "RSI below midpoint" : currentRsi > 50 ? "RSI above midpoint" : "RSI at midpoint"}`
    : "A dash marks an unavailable value or an indicator still warming up.";

  return (
    <main className="lab">
      <header className="masthead">
        <div className="identity"><span className="emblem" aria-hidden="true"><i /><i /><i /></span><span>Chartlang <b>Lab</b></span></div>
        <div className="mast-meta"><span className="study-id">{replay ? "STUDY 02" : "STUDY 01"}</span><span className="simulated">{isDemo ? "Simulated data" : "Supplied data"}</span></div>
      </header>
      <section className="intro" aria-labelledby="study-title">
        <div>
          <p className="kicker">{replay ? "INDICATOR STUDY / 02" : "INDICATOR STUDY / 01"}</p>
          <h1 id="study-title">{replay ? "Alert replay" : "Trend & momentum"}</h1>
          <p className="dek">{replay ? "Watch the rule evaluate one daily close at a time." : "The same day can tell two stories."}</p>
        </div>
        {!replay && <div className="inspection-controls">
          <fieldset className="ema-controls" disabled={!available}>
            <legend>Fast EMA length</legend>
            {FAST_LENGTHS.map((length) => (
              <label key={length}><input type="radio" name="fast-length" value={length} checked={pickedLength === length} onChange={() => setPickedLength(length)} /><span>{length}</span></label>
            ))}
          </fieldset>
          {isDemo && <button className="replay-button" type="button" onClick={() => setReplayOpen(true)}>Enter replay</button>}
        </div>}
      </section>
      {!isDemo && <p className="fixture-note">Replay is only available for the built-in simulated series.</p>}
      {replay && <section className="replay-panel" aria-labelledby="replay-title">
        <div className="replay-transport">
          <div>
            <h2 id="replay-title">Close crosses below 128</h2>
            <p className="replay-status" role="status">{replayStatus}</p>
          </div>
          <div className="replay-actions">
            <button className="replay-button primary" type="button" disabled={!ready || pending || snapshot?.ended} onClick={step}>Step one day</button>
            <button className="replay-button" type="button" onClick={restart}>Reset replay</button>
            <button className="replay-button" type="button" onClick={() => setReplayOpen(false)}>Exit replay</button>
          </div>
        </div>
        <div className="replay-ledger">
          <div><h3 id="alert-feed-title">Simulated alerts</h3><p>Local only. No notifications sent.</p></div>
          <div role="log" aria-labelledby="alert-feed-title">
            {snapshot?.alerts.length ? <ol>{snapshot.alerts.map((alert) => <li key={alert.key}>
              <time dateTime={alert.day}>{dateLabel(alert.day)}, {alert.day.slice(0, 4)} UTC</time><span>{alert.message}</span>
            </li>)}</ol> : <p>{ready ? "No alerts yet." : "No alert entries."}</p>}
          </div>
        </div>
      </section>}
      <section className="chart" aria-label="Daily close, moving averages and RSI">
        <header className="chart-head">
          <div><h2>Daily close</h2><p>{isDemo ? "Simulated index · points" : "Supplied daily series"}</p></div>
          <div className="range">{from && to && available ? <>{dateLabel(from)} – {dateLabel(to)}, {to.slice(0, 4)} <span>UTC</span></> : "No date range"}</div>
        </header>
        <div className="plot" tabIndex={0} aria-label="Explore dates with the left and right arrow keys" aria-describedby="chart-help"
          onKeyDown={(event) => {
            if (!ready) return;
            if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
              event.preventDefault();
              setSelected(event.key === "Home" ? first : event.key === "End" ? last : Math.max(first, Math.min(last, index + (event.key === "ArrowLeft" ? -1 : 1))));
            }
          }}>
          <div className="canvas-box" ref={box} />
          {ready && rsiRect && frame && cursorX !== undefined && (
            <div className="plot-decoration" aria-hidden="true">
              <div className="pane-divider" style={{ top: rsiRect.y }} />
              <div className="pane-label" style={{ top: rsiRect.y + rsiRect.height - 19 }}>RSI 14 <span>· 0–100</span></div>
              {[70, 30].map((level) => <span className="guide-label" key={level} style={{ top: rsiRect.y + (1 - level / 100) * rsiRect.height, left: rsiRect.width + 7 }}>{level}</span>)}
              <div className="cursor" style={{ left: cursorX, height: rsiRect.y + rsiRect.height }} />
              {STUDY_TITLES.map((title, slot) => {
                const value = lastValue(title);
                const { cssRect, window } = title === "RSI 14" ? frame.rsi : frame.price;
                if (value == null || value < window.yMin || value > window.yMax) return null;
                const y = cssRect.y + (window.yMax - value) / (window.yMax - window.yMin) * cssRect.height;
                return <i key={title} className={`cursor-dot ${MARKS[slot]}`} style={{ left: cursorX, top: y }} />;
              })}
            </div>
          )}
          {available && !ready && !replay && <p className="plot-message" role="status">Preparing the Chartlang study…</p>}
          {(dataError || error) && <div className="plot-message" role="alert"><strong>{dataError ? "Daily close unavailable" : replay ? "Replay unavailable" : "Chart unavailable"}</strong><p>{dataError ?? error}</p>{!dataError && !replay && <button type="button" onClick={restart}>Retry chart</button>}</div>}
        </div>
        <div className="readout" aria-label="Selected day observations">
          <div className="selected-day"><span>Selected day</span><strong data-selected-day={ready ? day : undefined}>{ready && day ? dateLabel(day) : "—"}</strong></div>
          {STUDY_TITLES.map((title, slot) => <div key={title} className="value"><span><i className={`key ${MARKS[slot]}`} aria-hidden="true" />{title === "Fast EMA" ? `EMA ${fast}` : title}</span><strong>{valueLabel(lastValue(title))}</strong></div>)}
        </div>
      </section>
      <footer className="chart-foot"><p>{ready ? observation : isDemo ? "Synthetic daily closes, not market prices." : "Indicator values use the supplied daily closes."}</p><p id="chart-help">Hover, tap or use ← → to inspect · Drag to pan · Scroll to zoom · Double-click to reset the view</p></footer>
      {ready && study && (
        <details className="observations"><summary>View daily observations</summary>
          <table><caption>{isDemo ? "Simulated closes" : "Supplied closes"} and Chartlang indicator values. A dash denotes warm-up.</caption><thead><tr><th scope="col">UTC day</th>{STUDY_TITLES.map((title) => <th key={title} scope="col">{title === "Fast EMA" ? `EMA ${fast}` : title}</th>)}</tr></thead>
            <tbody>{rows.map((row, rowIndex) => <tr key={row.day}><th scope="row">{row.day}</th>{STUDY_TITLES.map((title) => <td key={title}>{valueLabel(study.readings[title][rowIndex])}</td>)}</tr>)}</tbody>
          </table>
        </details>
      )}
    </main>
  );
}
