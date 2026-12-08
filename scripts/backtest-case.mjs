import { backtestWindow, simulateBacktest } from "../src/backtest.ts";
import { validOhlc } from "../src/daily-ohlc.ts";
import { isFinal, makeScreenContext, runScreen, screenRow } from "../src/signal-evaluation.ts";
import { compileScreens, loopbackHost } from "./screen-host.mjs";

// Standalone path: receives one frozen listing, no scan rank or renderer.
export async function evaluateBacktest({ config, datasetId, listingId, sessions, bars, d, h, compiled, forwardDatasetId, exitPolicy, gapEntry, gapTrade }) {
  const window = backtestWindow(config, sessions, d, h);
  const slots = new Map(bars.filter(b => b.day <= (h ?? d)).map(b => [b.day, b]));
  const rows = [];
  for (const session of [...window.warmup, ...window.baseline, ...window.forward]) {
    const bar = slots.get(session.day);
    if (!bar || !isFinal(bar) || !validOhlc(bar.open, bar.high, bar.low, bar.close)) break;
    rows.push(screenRow(bar, session));
  }
  const bundle = compiled ?? await compileScreens();
  const context = await makeScreenContext(config, datasetId, listingId);
  const steps = rows.length > window.warmup.length
    ? await runScreen({ context, compiled: bundle, rows, evaluateFrom: window.warmup.length, host: loopbackHost(() => config.inputs),
      datasetAfter: forwardDatasetId ? { day: d, id: forwardDatasetId } : undefined }) : [];
  return simulateBacktest({ config, sessions, bars, steps, d, h, exitPolicy, gapEntry, gapTrade });
}
