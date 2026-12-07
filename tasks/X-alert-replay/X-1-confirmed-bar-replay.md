# Evaluate and render a confirmed daily bar

> **Status: DONE**

## Goal

One committed replay step consists of one daily close consumed by the real Chartlang worker and drawn by the existing WebGL renderer. Its simulated alert appears only on the confirmed crossing bar.

## Prerequisites

[Implemented WebGL baseline](../X-basic-webgl-chart/README.md). Read the [program scope and branch note](README.md) first.

## Current Behavior

Source inspection: `mountChart` loads and pushes a full history event; the replacement path is history-only. The vendored adapter also has an ordinary event path that appends close events and receives worker emissions. `readStudy` projects whole history arrays. Neither path currently exposes a replay controller to the app.

## Desired Behavior

An explicit replay session loads the earlier history once, then consumes a single confirmed `close` event per step. The session owns the prefix and dated simulated alerts. Normal chart behavior stays unchanged.

## Requirements

1. Reuse the chart fixture, candle conversion and study compilation flow. Set a fixed EMA 20 in replay. Add a narrow Chartlang rule to the compiled study, or compile a replay variant without mounting another active study in the same chart. Use a threshold of 128 and derive `ta.crossunder(bar.close, 128).current` on every bar, including warm-up; gate `alert()` on `barstate.isconfirmed`, not the computation of the series. Use the actual pinned worker API and pattern in [`examples/ema-cross.chart.ts`](../../examples/ema-cross.chart.ts); never compute a substitute signal in React. Any alert emitted outside the active replay session must not create visible badges or feed entries. No delivery hooks, network callbacks or orders.
2. Start on April 20, 2025 using the existing synthetic fixture's earlier history, inclusive. Confirm the fixture sequence against the real worker: Apr 21 close 128.40, no event; Apr 22 close 127.20, one event; Apr 23 close 126.50, no additional event. Date bars by their source UTC day, not the wall time of clicking. A short/empty fixture or a missing seed dates sequence refuses visibly instead of guessing.
3. A step uses the existing append path, not history replacement disguised as a live close. Reuse the same bar mapping as `historyFrom` and push/drain once. Project incremental plots into the prefix readings by bar time (do not overwrite existing history readings with the last emission batch). Confirm host/adapter callback ordering and expose one coherent snapshot to the UI only after the step settles. Warm-up alerts never enter the feed. Keep event identity scoped to run, rule and bar time; a duplicated emission must not create a second row.
4. Allow at most one step in flight. Exhaustion is a no-op; reset reinitializes the prefix and clears alert/readout state. Dispose/recreate through the existing mount lifecycle if the worker has changed but the renderer cannot finish an update. Discard stale completions on reset or unmount. An error stops progression and provides a recoverable reset; do not mark a failed step committed.

## Files to Create / Modify

| File | Action | Purpose |
| --- | --- | --- |
| `examples/trend-and-momentum.chart.ts` | Extend | Confirmed chart rule; reuse existing compile entry |
| `src/mount-chart.ts`, `src/study.ts` | Extend | Run-scoped replay plus prefix projection |
| `src/study.test.ts` | Extend | Compile and drive the real worker with fixture prefixes and close events |

## Acceptance Criteria

- Real worker test proves exactly one alert on April 22, none on warm-up, April 21 or April 23; test the event's bar time, not merely its message.
- Worker prefix and projected readings at each step exclude all later bars. Mutating a later input bar cannot change an earlier committed replay snapshot.
- Tests cover duplicate/in-flight steps, reset and exhaustion; a stale result cannot appear in a new run.
- The original trend/momentum path still works without a replay alert feed.

## Findings

- `pnpm test`: 9 passed. The pinned real worker emits nothing during history warm-up or on Apr 21/23 and exactly one alert at midnight UTC Apr 22. Tests check prefix isolation, mutation of an unrevealed bar, duplicate emissions and in-flight calls, exhaustion, rejected seeds, and failed or stale completions across reset.
- `pnpm study:compile` and `git diff --check`: passed.
- With `pnpm dev --port 53247 --strictPort`, a local headless Chrome/WebGL2 probe drove the replay mount through Apr 20–23. Both pane right edges advanced by one index per close, and the sole simulated alert matched Apr 22. Normal trend/momentum rendered separately in the test. The browser check used an isolated profile and made no recording.
- Optional `pnpm exec vite build` remains outside the dev-demo acceptance: it failed both here and without the replay changes because the pinned adapter-kit's canvas mock imports `node:crypto` (`createHash` is not exported by `__vite-browser-external`).
