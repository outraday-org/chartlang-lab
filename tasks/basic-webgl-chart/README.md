# Basic WebGL chart · Chartlang Lab

Build the first Chartlang Lab screen for the C01 technical-analysis demo: **trend and momentum can disagree on the same day.** Start with indicators on two panes, not a replay engine or backtester.

## Current State

The Lab is a standalone MIT-licensed scaffold with two upstream script seeds and no running app. Read-only inspection of Chartlang at [`9091d63`](https://github.com/outraday-org/chartlang/tree/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec) found the needed real WebGL2 multi-pane adapter, worker-host pattern and an almost exact indicator example. The intended Lab combination has not been run yet.

## Target State

In one React/Vite view, a reproducible synthetic daily series drives a close line and EMA 20/50 in the price pane. RSI (14) and 30/70 guides get their own axis below. Same dates and hover selection, independent value axes. Change the fast EMA once and see its plot and label update without resetting the viewport. The chart and selected values fit at 360 px. No install or runtime dependency on a second checkout.

## Architecture Decisions

| Decision | Rationale |
| --- | --- |
| One upstream WebGL2 adapter instance | It already has real GPU viewports and shared time navigation. Add shared hover, explicit RSI range and close-only mode at the narrowest Lab seams. |
| One precompiled Chartlang study bundle and one worker host | The host has one active runner; combining the studies in a single bundle preserves pane routing and avoids a duplicate indicator implementation. |
| Reuse only the React mount/lifecycle and vendor the private adapter with provenance | No new renderer and no starter database, backend, editor or chart library. Pin compatible dependencies and avoid `workspace:` and machine-local tarballs. |
| Synthetic close-only data first | End-to-end and content-ready without a key or market-data display rights; no invented OHLC chart or trading claim. |

## Dependency Graph

```text
Task 1: standalone WebGL chart → actual EMA/RSI plots → responsive verification
```

## Preflight Gate

**None.** No unimplemented upstream Lab task. The pinned upstream public sources below already exist. WebGL2 availability must be checked when verifying the actual Lab screen.

## Task Summary

| # | Task | Type | Dependencies | Est. Complexity |
| --- | --- | --- | --- | --- |
| 1 | [Build the basic WebGL chart with EMA and RSI](1-webgl-chart-and-indicators.md) | Frontend / Runtime | None | Medium |

## Code Reuse

All upstream links refer to the same pinned revision.

| Upstream source | Use |
| --- | --- |
| [`apps/react-starter/src/components/workspace/ChartPane.tsx`](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/apps/react-starter/src/components/workspace/ChartPane.tsx) and [`activeAdapter.ts`](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/apps/react-starter/src/lib/chart/activeAdapter.ts) | React mount, Worker host and `runWebglLoop` integration, DPR sizing and teardown. Port only what the small screen needs. |
| [`examples/webgl-adapter/src`](https://github.com/outraday-org/chartlang/tree/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/examples/webgl-adapter/src) | Private copy-only adapter. `createWebglAdapter.ts`, `layout.ts` and `buildFrame.ts` provide the GPU viewports, pan/zoom and pane ranges. Use one instance; default candles and auto-fit RSI need small local adaptations. |
| [`explicit-pane-routing.chart.ts`](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/examples/scripts/explicit-pane-routing.chart.ts) and [`idiom-pane-routing.chart.ts`](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/examples/scripts/idiom-pane-routing.chart.ts) | Start with EMA 20/50, RSI 14 and guides already routed into `rsi`; take the close-line plot from the pane-routing idiom. |
| [`packages/create-chartlang/src/createApp.ts`](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/packages/create-chartlang/src/createApp.ts) and [`packages/host-worker/scripts/buildWorkerBoot.ts`](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/packages/host-worker/scripts/buildWorkerBoot.ts) | Adapter vendoring and module Worker asset entry. The local starter manifest contains machine-specific dependencies; do not copy it verbatim. |

## Deferred / Follow-Up Work

- C02: one replay with a simulated day-close alert. C03: compare the same rule across windows with fees and a buy-and-hold baseline. Do not start either during Task 1.
- Licensed market-data connector, chart editing, multiple symbols, recording and publishing are separate work. The initial local graph may use synthetic data for later media only with clear labelling.
