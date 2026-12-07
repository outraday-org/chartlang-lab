# Chartlang Lab · Alert Replay

Build the C02 demo: a Chartlang rule fires only when the bar that crosses its threshold closes. Show the prior bar, the triggering bar and the alert in one short, reproducible sequence.

## Current State

[The WebGL chart baseline](../basic-webgl-chart/README.md) and manual alert replay are implemented. The normal view loads full history and recomputes its EMA/RSI study when an input changes. Replay uses the built-in synthetic series and the same worker and renderer, with a committed prefix and a local alert feed. The in-flight OHLC/import work is not included in the replay branch.

## Target State

The existing Lab offers an explicit replay mode. Warm-up uses only earlier bars; each step reveals one completed daily bar. The existing worker supplies the plots and alert emission; the existing WebGL renderer paints only the committed prefix. A dated local feed shows the same event, labeled simulated alert. A deterministic fixture needs no credentials; a private OHLC import stays private and does not become public X media by default.

## Architecture Decisions

| Decision | Rationale |
| --- | --- |
| One threshold rule: close crosses below 128 | The day before, the cross and the day after make the timing easy to see. |
| Stop at manual step and reset | Enough for the demo without an autoplay clock or scrubber. |
| Reveal a committed prefix, not a CSS mask | Axis extents, indicators, date picker and observation table cannot leak future bars. |
| One worker and renderer for the active view | Keep the example's existing integration; no parallel chart or JS implementation of the signal. |

## Preflight Gate

None. The existing basic chart is implemented; the offline replay does not require the OHLC import branch to land. Before editing, isolate the replay work from the in-flight branch. Preserve any OHLC work and reconcile deliberately if both changes are later brought together.

## Dependency Graph

Implemented WebGL baseline → Task 1 (worker and renderer step) → Task 2 (replay UI and demo handoff)

## Task Summary

| # | Task | Type | Dependencies | Est. Complexity |
| --- | --- | --- | --- | --- |
| 1 | [Evaluate and render a confirmed daily bar](X-1-confirmed-bar-replay.md) — DONE | Runtime | None | Medium |
| 2 | [Expose replay and its alert feed](X-2-replay-controls-and-demo.md) — DONE | Frontend | 1 | Medium |

## Code Reuse

| Existing file | Use |
| --- | --- |
| [`src/mount-chart.ts`](../../src/mount-chart.ts), [`src/study.ts`](../../src/study.ts) | Worker load, bar mapping, study view, atomic chart update |
| [`src/study.test.ts`](../../src/study.test.ts) | Real Chartlang compiler/worker protocol over `MessageChannel` |
| [`src/vendor/webgl/createWebglAdapter.ts`](../../src/vendor/webgl/createWebglAdapter.ts) | Existing incremental close event path and alert emissions |
| [`examples/ema-cross.chart.ts`](../../examples/ema-cross.chart.ts) | The Lab's existing `alert()` example; do not port the rule to React |
| [`src/App.tsx`](../../src/App.tsx) | Existing shared date cursor, indicator readout and observation table |

## Deferred / Follow-Up Work

Autoplay, arbitrary seek, configurable alert rules, hosted delivery, strategy fills, fees and backtesting. Real-stock public media requires a documented display grant for the dataset; the EODHD demo is private-only. Do not silently substitute synthetic data in stock media. Ask before taking the planned recording or publishing.
