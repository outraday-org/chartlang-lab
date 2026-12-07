# Add the scanner and selected-case replay to the Lab

> **Status: DONE**

## Goal

A person starting the cloned Lab can find, inspect and replay a synthetic screen result without generating keys, learning CLI internals or replacing the existing chart.

## Prerequisites

Task 5's scan/case contracts and rights checks (and Tasks 1–4 transitively). Read the [plan](README.md).

## Current Behavior

[`src/App.tsx`](../../src/App.tsx) hosts the existing study and manual import/replay with a visible source badge, replay transport and local alerts. [`src/replay.ts`](../../src/replay.ts) supports confirmed-close commits, fixed study titles and a fixed-price alert config. [`src/mount-chart.ts`](../../src/mount-chart.ts) mounts the existing trusted Worker and WebGL adapter. There is no scanner or case browser.

## Desired Behavior

**Scanner → Synthetic demo** is visible alongside the existing study. Pick a template or open a hit, see which session and universe were used, then inspect and replay the exact stored signal. Local scan/case imports go through the file picker with explicit private/partial badges; default browser startup never asks for credentials or calls a provider.

## Requirements

1. **Find and inspect.** A named Scanner entry takes the user to the dated synthetic run by default (generated from the same catalog/evaluator at local startup or via the existing worker; never hand-code its hit). Support opening validated local scan/case bundles via the existing local-file pattern. Label source, ticker, exchange session date, adjusted price basis, ranked universe scope, coverage, template/version and direction. Provide native Lab-looking filter/list and accessible selection; use only published config values from the catalog. Keep rank order and distinguish no-hit from missing session, partial/failed evaluation, unavailable case and loading. A raw single-series legacy import still opens in the old study and does not masquerade as a scan. Don't expose keys, query providers, upload files or mutate local real-data permissions from the browser.
2. **Case surface.** Reuse the official Lab masthead, chart shell, labels, transport and observation affordances. Show market basis, chart overlay/rule evidence, direction and marker on D, chosen case mode, window, any pending fill, net price-only results and model assumptions (including short borrow for a short). Keep current totals and optional historical forward extension separate. Before D is revealed, withhold signal marker, fill, statistics and future price scale effects from replay frames; a selected case may label the target session but cannot advertise an outcome before it lands. To offer a plain synthetic replay immediately after choosing a fixture hit, use the same validated synthetic case creation contract, not precomputed text divorced from its snapshot.
3. **Mount/replay.** Extend the existing controller and mount seam with a case template/config and bounded prefix rather than a second controller or renderer. Old demo and import keep their fixed-alert mode. Use the same `CandleEvent` conversion, confirmed step and shared signal normalization; populate overlay/markers from accepted events and mark any divergence from the frozen case as an error. Case starts paused with warm-up/prior rows through the session before D, then steps one session at a time; current case stops on D, historical stops at H. Preserve reset, pause, abort/disposal, single-step lock, stale-run protection, stable chart window and chart readiness only after the actual renderer/overlay settles. Show a meaningful failure for missing Worker/assets/WebGL2; no substitute chart. Add a narrow deterministic case/replay snapshot seam for Task 7 at localhost, not a public upload endpoint.
4. **Natural and keyboard-usable.** Use existing CSS style and controls, readable labels rather than raw IDs, sensible focus on opening/returning/resetting, clear progress and no surprise autoplay. Chart + symbol/date/source/mode labels, transport and numeric summary must remain legible at 360 CSS px with no horizontal page overflow. Markers use shape/text as well as color. Keep existing chart inspect and both old replay paths working. Avoid fixture randomness and fake symbol names that can be mistaken for a verified listing.

## Files to Create / Modify

| File | Action | Purpose |
| --- | --- | --- |
| `src/App.tsx`, `src/styles.css` | Extend | Scanner entry, selected case and Lab chrome |
| `src/ScannerView.tsx` | Create | Dated result browser and case details, sharing existing UI seams |
| `src/mount-chart.ts`, `src/replay.ts`, `src/study.test.ts` | Extend | Shared case mount/replay and real host lifecycle tests |
| `README.md` | Extend | Fresh-clone golden walkthrough and local real-data caveats |

## Acceptance Criteria

- Fresh local browser, no provider keys and no provider requests: open the named fixture, inspect eligible/no-hit/partial states, select the golden case, see an empty pre-D marker/feed and the exact signal on D, and see an unfilled latest intent. Verify the signal ID/evidence against the CLI ledger.
- Browser verification at desktop and 360 px exercises keyboard selection, reset, failed local import and return to existing demos. Colocated replay tests cover end cutoff, repeated step, unmount/reset stale completions and differing future bars not changing earlier visible state.
- A mismatch or renderer failure cannot be reported as a successful capture-ready state. Current-D and historical-H states use separately labelled stats and disclose no later bar.

## Findings

- `pnpm test`: 42 passed. The real worker tests validate the generated bundle and replay history, fail on signal mismatch, stop at D/H, and discard stale/repeated steps. The historical branch reproduces the same pre-D and D rows, level and signal.
- `pnpm dev --port 4179 --strictPort` with `pnpm test:browser`: passed on isolated Chrome 158 at 1280 and 360 CSS px with real WebGL2. Keyboard navigation, no-hit and partial states, invalid files, reset, legacy demo and private JSON replay worked. Before April 22 there was no signal, no stats and no scale contribution from D; at D the painted marker matched the CLI event ID for USD 103 over USD 100, with one pending intent. Historical replay stopped at H with separate stats. A simulated WebGL context loss invalidated readiness. No outbound tab requests, screenshots or video.
- WebGL rule/average line palette passed the dark-surface contrast and color separation checks. `git diff --check`: clean.
- Optional `pnpm exec vite build --outDir <scratch>` failed: the pinned adapter-kit `canvas/mockContext.js` imports `node:crypto` and Vite reports `createHash` is not exported by `__vite-browser-external`. Reproduced unchanged on the `d80f54a` baseline. Production bundling is deferred by the tasklist; the supported localhost workflow above passed.
