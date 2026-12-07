# Chartlang Lab · Alert Replay

Build the C02 demo: a Chartlang rule fires only when the bar that crosses its threshold closes. Show the prior bar, the triggering bar and the alert in one short, reproducible sequence.

## Current State

[The WebGL chart baseline](../X-basic-webgl-chart/README.md), daily OHLC candles, private JSON import and alert replay are implemented. The normal view loads full history and recomputes its EMA/RSI study when an input changes. Both the synthetic demo and private imports use the same worker and renderer, with a committed prefix and a local alert feed. Imported replay uses an explicit starting session and price level. Playback can speed through every remaining bar without skipping.

## Target State

The existing Lab offers an explicit replay mode. Warm-up uses only earlier bars; each step reveals one completed daily bar. The existing worker supplies the plots and alert emission; the existing WebGL renderer paints only the committed prefix. A dated local feed shows the same event, labeled simulated alert. A deterministic fixture needs no credentials; a private OHLC import stays private and does not become public X media by default.

## Architecture Decisions

| Decision | Rationale |
| --- | --- |
| Configurable close crossing | The synthetic fixture uses 128; imported data uses the selected level in the same worker rule. |
| Manual steps and speed-controlled playback | Both paths reveal a confirmed bar at a time; playback waits for each step to finish. |
| Reveal a committed prefix, not a CSS mask | Axis extents, indicators, date picker and observation table cannot leak future bars. |
| One worker and renderer for the active view | Keep the example's existing integration; no parallel chart or JS implementation of the signal. |

## Preflight Gate

None. Replay was implemented against the WebGL baseline in isolation, then integrated with OHLC candles and private import.

## Verification

- `pnpm test`: 14 passed, including a real worker test for a custom price level and a missing session, plus fixed-width replay window coverage.
- Local Chrome verified the synthetic demo at desktop and 360 px and Apple replay controls at 360 px. The private Apple recording captured all 122 imported sessions in order, from January 2 through June 30, 2025, and ended at 122/122. It checked the fixed 32-slot spacing throughout and matched chart markers to the confirmed closes on April 3, May 5 and May 21 at level 205. No market data or recording was committed or published.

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

Arbitrary seek, rules other than a threshold crossing, hosted delivery, strategy fills, fees and backtesting. Real-stock public media requires a documented display grant for the dataset; the EODHD demo is private-only. Do not silently substitute synthetic data in stock media. Ask before taking the planned recording or publishing.
