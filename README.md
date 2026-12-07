# Chartlang Lab

An open-source home for chart experiments you can replay: write an indicator in TypeScript, watch it run one day at a time, and see what changes when you turn its signals into a strategy.

**Status:** the local indicator demo runs. The market-data connector, replay and backtester are not implemented. No market data is included.

## Run the Lab locally

- **Runtime:** Node.js 24+ and a browser with WebGL2. Use pnpm 9.12.0 (pinned in `package.json`).
- **Install:** `pnpm install --frozen-lockfile`
- **Develop:** `pnpm dev` and open the printed localhost address. On each start, the Node compiler writes the trusted study's `.chart.js` and manifest to `public/study/`. If you change the study source while Vite is running, rerun `pnpm study:compile` and refresh.
- **Test:** `pnpm test` runs the fixture validation and real Chartlang compiler/host tests without a browser.

No keys, sibling checkout, external runtime requests or service are required. The browser only reads local study assets and runs their code in a dedicated module Worker.

## First demo: chart and indicators

The [basic WebGL chart](tasks/basic-webgl-chart/README.md) shows 140 synthetic daily OHLC candles, including weekends. The upper pane shows candle bodies and wicks with EMA 20/50; the lower pane displays RSI (14) on a 0–100 scale with 30 and 70 guides. Hover or tap either pane to inspect the same UTC date; use left/right arrows with the plot focused, or open the observation table. Drag to pan, scroll to zoom, double-click to reset. The fast EMA control offers 10, 20 and 30 without moving the date window.

The initial date, April 27, illustrates the difference: EMA 20 is above EMA 50 (124.87 vs 121.36), while RSI has dropped below its midpoint (41.74). These are synthetic observations, not market prices or trading recommendations.

### Chartlang provenance

The Lab vendors the runtime dependency closure of the MIT-licensed [upstream WebGL example](https://github.com/outraday-org/chartlang/tree/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/examples/webgl-adapter/src) at `9091d63882fadcef8f1d41e9d007b3d0fea0d2ec`, with its [original licence](src/vendor/webgl/LICENSE) and source headers. Lab changes are limited to mandatory WebGL2, container resizing and axis observation, atomic history replacement preserving the view, a selectable close-only adapter mode (not used by the candle demo), fixed RSI scale, input capability and legible line/axis styles. The upstream multipane renderer and its pan/zoom/reset controller are reused. The sibling 2D layer draws text labels; it is not a fallback chart.

The mount follows the pinned [React starter adapter seam](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/apps/react-starter/src/lib/chart/activeAdapter.ts) and the [published module Worker convention](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/packages/host-worker/scripts/buildWorkerBoot.ts). The [Lab study](examples/trend-and-momentum.chart.ts) adapts the upstream [explicit pane routing](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/examples/scripts/explicit-pane-routing.chart.ts) and [close plot](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/examples/scripts/idiom-pane-routing.chart.ts) examples. The lockfile pins compiler 1.16.1, core and runtime 1.15.0, adapter-kit 1.13.0 and host-worker 1.7.1.

## Follow-up demos

1. **Replay:** Play, pause and step one session. Hide future prices, indicators and alert markers until their bar is revealed; warm up only on earlier bars. Display a dated feed of **simulated** alerts. No live notification delivery or trading.
2. **Backtest:** Compare one crossover rule in separate trend and sideways windows. Start with one symbol, long/cash and explicit fees/slippage. A signal based on day D's close fills no earlier than the next available close if closes are the only observations. Show net return, buy-and-hold, equity curve, max drawdown and trade count, with window, price basis and assumptions visible. Label price return if dividends are excluded; only use data with a known corporate-action basis. Do not rank strategies or optimize parameters on the evaluation window. Add deterministic tests for crossover, next-bar fills and costs before interpreting returns.
3. **Media:** Keep the chart and its key readings legible at 360 px. Put symbol, dates, source and simulation label in the visual itself. Record clips only once the relevant case runs; no recording is required in Task 1.

## Task workflow

Specs live under [`tasks/`](tasks/README.md); repository-root skills provide `/write-tasks`, `/validate-tasklist` and `/execute-tasklist`. Start a session in the Lab root to use them.

## Import daily candles privately

Download a bounded JSON sample for [AAPL.US using the documented free EODHD demo](https://eodhd.com/api/eod/AAPL.US?api_token=demo&fmt=json&from=2025-01-02&to=2025-06-30). In the Lab, choose **Open local OHLC JSON**. The browser reads up to 2,000 ascending, unique `date`/`day` rows with numeric `open`, `high`, `low`, and `close` plus optional `volume`. It uses those exact OHLC fields, ignores `adjusted_close`, and never inserts missing trading days. Files stay in memory in the local browser; the app makes no market-data request. **Reset demo** restores the synthetic candles.

## Daily data and publication rights

The free demo is for private local testing. Follow the [EODHD terms](https://eodhd.com/financial-apis/terms-conditions); public display in a website, still, or video needs explicit rights for the dataset and plan. Do not commit raw prices or put provider keys in the browser. Confirm source, symbol, session dates, adjustment basis and attribution before producing real-data media. Until rights are verified, use the labelled synthetic series in public. An optional no-key real-data line-chart example could use [ECB daily EUR/USD reference rates](https://data.ecb.europa.eu/help/api/data), with [ECB reuse conditions](https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html) and attribution. They are **reference rates**, not equity OHLC or executable fills.

## Starting examples

- [`examples/ema-cross.chart.ts`](examples/ema-cross.chart.ts) — two overlays plus a crossover alert.
- [`examples/order-ema-cross.chart.ts`](examples/order-ema-cross.chart.ts) — order-emitting strategy seed. Crossover examples are teaching tools, not recommendations.

Both files are copied unmodified from [Chartlang at `9091d63`](https://github.com/outraday-org/chartlang/tree/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/examples/scripts). See [MIT licence](LICENSE) for code. Third-party market data does not inherit that licence.
