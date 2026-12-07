# Expose replay and its alert feed

> **Status: DONE**

## Goal

Demonstrate the difference between a bar approaching a level and a bar closing through it, without exposing future prices or claiming live delivery.

## Prerequisites

[Task 1](X-1-confirmed-bar-replay.md). The browser can run the shipped WebGL baseline and real study.

## Current Behavior

`ChartView` currently reads the entire input array for the range, selected date and observations. Its chart mount and keyboard navigation do not have a replay boundary.

## Desired Behavior

A learner enters replay from the existing chart, advances one daily bar at a time, sees one local alert row on the crossing and can reset the example.

## Requirements

1. Add an explicit replay entry, `Step one day`, `Reset replay` and `Exit replay`. Start paused on the seeded date. Retain the normal chart separately as a mode, not a second concurrent mount; replay does not edit the normal EMA setting. Public demo labels must distinguish simulated input from simulated delivery. When a private series is active, do not switch it for synthetic data silently; replay uses the demo fixture only in this first cut.
2. Use the same committed prefix for chart data/extents, both panes, date range, hover/touch and keyboard selection, selected values and observation table. At step completion select the new bar. Keep earlier data reviewable without advancing. Forward seek beyond the current prefix is not possible. The local feed uses dated worker events and a plain-language rule; if there is an adapter badge it must represent the same bar/event.
3. Display initialization, ready with empty feed, pending step, end and recoverable error states. Disable a step while pending or at end. Keep keyboard focus visible, status readable, and the panel legible at 360 px without horizontal page scroll. Do not add a competing interval or mount worker effects twice to drive playback.
4. Extend the Lab README with the reproduce sequence and the demo limits. Handoff: capture plan only unless recording is authorized. Start at the quiet bar, step to the crossing, hold the alert and show the next quiet bar. Use the actual app, not fabricated UI. The built-in synthetic series is for deterministic verification; a public real-stock asset is a separate rights gate. No EODHD screenshots in public artifacts.

## Files to Create / Modify

| File | Action | Purpose |
| --- | --- | --- |
| `src/App.tsx`, `src/styles.css` | Extend | Controls, committed view and dated alert feed |
| `README.md` | Extend | Reproduction and data/delivery labels |

## Acceptance Criteria

- Desktop and 360 px browser walkthrough shows April 21 no alert; April 22 exactly one; April 23 still one. Reset clears the alert and restores the original prefix. Exit restores normal inspection.
- Browser walkthrough verifies keyboard End, range/right edge, rows and both indicator panes cannot expose future bars. Rapid click/reset does not duplicate or resurrect an alert.
- No account, webhook, actual order or credentials are required. Public copy cannot imply hosted alert delivery or backtest results.

## Findings

- `pnpm test`: 9 passed. `pnpm study:compile` and `git diff --check`: passed.
- `pnpm dev --port 53247 --strictPort` with isolated headless Chrome/WebGL2 at 1200 px and 360 px: April 21 at 128.40 with no alerts, April 22 at 127.20 with one UTC-dated alert, and April 23 at 126.50 with still one. Reset restored April 20 and an empty feed; exit restored full-history inspection and the selected normal EMA 30. Only one chart canvas was mounted in each mode.
- In both layouts, keyboard Home/End and ArrowRight, pointer inspection in both panes, the chart range/right edge, and the final observation row respected the committed boundary. Focus was visible and the open table and controls did not cause horizontal page overflow at 360 px.
- Rapid repeated Step and immediate Step/Reset did not add duplicate or stale alerts. Forced WebGL context loss on the crossing step stopped progression without publishing the alert; reset recovered. At the final fixture bar, Step was disabled and the end state displayed.
- No account, credentials, notifications or live data were used. The README contains the reproducible sequence and capture plan; nothing was recorded or published.
