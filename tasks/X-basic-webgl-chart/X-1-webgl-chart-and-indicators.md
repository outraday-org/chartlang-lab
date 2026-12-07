# 1 · Build the basic WebGL chart with EMA and RSI

> **Status: DONE** — local implementation and verification complete; no deployment.

## Goal

Build the first runnable Chartlang Lab screen: one daily closing-price chart, two EMA overlays and one genuine RSI subpane. Show that trend and momentum can tell different stories on the same day. Do not start replay or backtesting.

## Prerequisites

No earlier Lab task. The [tasklist overview](README.md) names the upstream Chartlang revision and reuse points. Use a single checked-in synthetic series; no provider credentials, market-data rights or external services are needed to run it. The Chartlang checkout is a source reference, not a runtime or install prerequisite.

## Current Behavior

Lab has an MIT license and two copied `.chart.ts` examples, but no runnable website, installed dependencies or rendered chart. Chartlang upstream has a React starter and a WebGL adapter example. Their end-to-end reuse in Lab is planned, not tested yet.

## Desired Behavior

On launch the chart fills the screen. The main pane shows the daily close line and EMA 20/50; a visibly separate, shorter RSI (14) pane shows its own scale and guides at 30 and 70. Hover or touch selects the same day in both panes, with the day's three indicator values and close readable without relying on color. Changing the fast EMA once updates that overlay and its label without changing the others or resetting the date range. “Simulated data” is visible in the chart itself.

## Requirements

1. **Start from the upstream code, not from scratch.** At the revision in the overview, reuse the smallest useful React/Vite shell and the browser-host-to-WebGL-adapter wiring. Pin mutually compatible Chartlang package versions and lock them; if the upstream adapter is available only as an example, vendor the minimal MIT-licensed source or build an isolated, reproducible artifact from the pinned public revision. Keep a provenance notice and the MIT copyright. No sibling `file:`/workspace dependencies, private Invinite renderer, database, key-required provider or editor scaffold. The screen must start in a clean Lab checkout from the README commands; document runtime, install and dev commands separately. Do not run lint, typecheck or production build unless explicitly requested during execution.
2. **Feed one deterministic series.** Use a small, checked-in synthetic daily dataset with enough pre-roll for EMA 50 and one visibly interesting range to use in the first demo. Normalize ascending unique day keys without timezone drift. Reject invalid, unordered or duplicate dates and non-finite closes before drawing; show an empty/invalid-series message, and do not invent bars or candles. If the runtime requires an OHLCV shape, adapt close-only input at that boundary, keep public rendering close-only, and prevent any high/low/volume interpretive claim. Explain synthetic data in the UI and not just in a README.
3. **Run one real Chartlang study bundle.** Adapt upstream `examples/scripts/explicit-pane-routing.chart.ts`: preserve `overlay: true` and route RSI and its 30/70 guides to `pane: "rsi"`. Add the Close plot pattern from `idiom-pane-routing.chart.ts`. One Worker host loads one active bundle; a second `load()` is not additive. Compile trusted checked-in source with the Chartlang Node compiler, and serve the emitted `.chart.js` as text plus its manifest to the browser host. Wire the module Worker asset with Vite as upstream does; no browser compiler, dynamic user code, or runtime backend. Plot actual emissions, including warm-up gaps where emitted. Expose one fast EMA input (e.g. 10/20/30; default 20), retain fixed slow EMA 50 and RSI 14, and restart/reload only the study as needed. Ensure the final selection wins rapid edits, retain the date range, and do not compute EMA or RSI in application code.
4. **Use one real WebGL2 adapter with its existing multipane layout.** Keep its shared x view and defaults for linked pan/zoom/reset, not two independently synchronized charts. Reuse its viewport boundaries for a thin shared-date hover/touch layer and a selected-day readout; the upstream adapter does not provide linked hover. Keep the date domain shared, prohibit x shifts in this demo, and translate each interaction to an existing day key rather than fabricating a date. The adapter defaults to OHLC candles and auto-fit y-scales; add only the narrow Lab-side adapter options needed to hide candle rendering for the close-only series and pin the RSI pane to 0–100 without forcing the price scale. Resize for the container and DPR; clean up subscriptions, WebGL resources and the Worker on unmount. If WebGL2 is unavailable or lost, show an explicit error. The upstream no-draw ingestion fallback does not qualify as success, and neither does a Canvas 2D chart fallback.
5. **Make it readable enough for a clip without recording it.** Use one restrained dark chart layout with clear series names, units, date range and data label, distinct line styles where needed, labeled readouts, and a focusable control. Make the chart usable at 360 px and desktop width without horizontal overflow (including the cursor/readouts); hide decorative details before useful data. A small screen-readable selected-day row can serve as the nonvisual equivalent of the hover labels. No autoplay, brokerage, signals, alert feed, replay toolbar or returns panel.
6. **Verify the visible behavior.** Co-locate tests for date handling, empty/invalid input and changing EMA length through the actual Chartlang path (including unchanged RSI and slow EMA). Drive the running page in WebGL-capable Chromium at desktop and 360 px: check that both actual WebGL plots draw, hovering either pane selects the same date, a pan/zoom keeps alignment, the parameter genuinely changes plotted values, and no context/worker leak occurs after a remount. Test the unsupported-WebGL message separately. Record the browser/renderer, commands and screenshots or local proof in findings. Distinguish software GL from hardware; do not claim performance based on this foundational demo.

## Files to Create / Modify

Paths are relative to the Lab root; adapt names if the reused starter provides a convention. Do not create a second renderer implementation.

| Path | Action | Purpose |
| --- | --- | --- |
| `package.json`, one lockfile and minimal React/Vite entry/config | Create | Standalone app and offline fixture commands |
| `src/` chart, dataset, runtime/adapter integration and co-located tests | Create | Two synced panes, local daily series, controls and tested error states |
| `examples/` | Extend | Lab-owned overlay and RSI `.chart.ts` sources, retaining copied upstream examples and notices |
| `README.md` and this task's `## Findings` | Update | Reproducible usage, dependencies/provenance and observed verification |

## Acceptance Criteria

- Fresh Lab checkout opens without a sibling checkout, secrets or a market-data request. Actual Chartlang plot emissions appear through WebGL on both panes.
- Main pane shows close and EMA 20/50; the subpane shows RSI (14) and 30/70 with an independent axis. Shared date cursor and date range align in both directions. EMA adjustment changes its rendered output and leaves the other studies intact.
- Simulation label, date range and indicator values read at 360 px. Invalid input and unsupported WebGL fail visibly. Renderer verification is documented, not inferred from jsdom.
- No replay, backtest, recording, upload, commit or release as part of this task unless separately requested.

## Findings

- **Standalone:** installed the pinned dependencies in the Lab. In a separate scratch checkout containing only the app files, `pnpm install --offline --frozen-lockfile`, `pnpm study:compile` and `pnpm test` worked without the upstream checkout, credentials or market data. All six offline tests passed. The compiler/host test reloads the same study through the upstream Worker protocol and checks exact close values, pane IDs, guides, RSI warm-up, and unchanged slow EMA/RSI across fast EMA inputs.
- **Real render:** ran `pnpm dev --port 5187 --strictPort` and drove Google Chrome 158.0.8127.108 at 1360×850 and 360×800, both DPR 2, using ANGLE Vulkan **SwiftShader (software WebGL2)**. Draw-call instrumentation observed three multi-point line strips in the price viewport and one in RSI. At desktop the backbuffer was 2532×882 for a 1266×441 CSS canvas. These are rendering checks, not hardware or performance claims.
- **Interactions:** either pane selected the same UTC day before and after wheel zoom and drag pan. Both touch taps selected April 7 at 360 px, with no horizontal overflow. Keyboard arrows selected a different day and double-click restored the initial range. At March 19, EMA 20→10 changed 114.23→115.67 and moved its plotted marker; close 117.40, EMA 50 at 110.90 and RSI 79.56 did not change. The selected day and the panned February 3–April 24 range stayed put. Rapid 20→10→30 edits settled on 30. The default April 27 readout shows the fast EMA above the slow EMA and RSI below its midpoint.
- **Failure and cleanup:** empty and invalid fixtures showed named errors and created no canvas or Worker. Chrome with `--disable-webgl` showed the WebGL2-unavailable message. Forced context loss showed the retry message, terminated the active Worker and released its renderer; Retry opened one fresh context with one live Worker. Normal React unmount after a drawn frame also removed both canvases, terminated both Worker instances (including the Strict Mode probe), and released the program, buffers and both contexts. The harness saw Vite HMR WebSocket access noise in intercepted HTML cases, not application errors.
- **Local proof:** A local browser harness recorded the draw calls, interaction results, desktop and 360 px screenshots and the WebGL-unavailable state. The proof files are intentionally not committed. No recording, deployment, lint, typecheck or production build was performed.
