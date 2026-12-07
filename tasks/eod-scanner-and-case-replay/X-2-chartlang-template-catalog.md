# Build the versioned Chartlang template catalog and signal path

> **Status: DONE**

## Goal

One trusted Chartlang definition per reusable rule family produces typed, attributable confirmed-close signals for every Lab consumer. Seed ten directional templates without building ten copies of the math.

## Prerequisites

Task 1's normalized input and confirmed session model. Read the [plan](README.md).

## Current Behavior

[`scripts/compile-study.mjs`](../../scripts/compile-study.mjs) builds one trusted author source. [`examples/trend-and-momentum.chart.ts`](../../examples/trend-and-momentum.chart.ts) uses `barstate.isconfirmed` for a single price alert; history warms the Worker without emitting that alert. [`src/study.test.ts`](../../src/study.test.ts) drives the real pinned compiler/host over a Node `MessageChannel`. The existing EMA examples do not implement these SMA templates.

## Desired Behavior

A catalog links stable template IDs and versions to exact source, compiler/runtime versions, typed default parameters, direction, required bar coverage, overlay/readout vocabulary and reusable modifiers. The CLI, UI, replay and simulation consume the same signal identity and numeric evidence; source is available verbatim for captures.

## Requirements

1. **Catalog.** Give each variant a stable ID and explicit immutable version. Canonically hash source plus resolved inputs/config and pin the compile/runtime IDs. An edit to thresholds, semantics or source creates a new revision; a saved case resolves its recorded version/source, or refuses if unavailable or mismatched. Validate inputs and permitted modifier combinations. Multiple configurations of a template are distinct. Compile only trusted checked-in source; imported data or a case cannot inject code. Use shared catalog data, not a second registry in React or the export script.
2. **v1 rules.** Let `D` be a confirmed session, `C` close, `O` open, `H` high and `L` low. Use strict comparisons at the signal bar with no display rounding before evaluation. Non-strict previous comparisons describe the edge; no event while a condition simply stays true.

   | Templates | Rule |
   | --- | --- |
   | 20- and 55-session breakout (2) | `C[D] > max(H[D-N … D-1])` and on `D-1` close was at or below its own strictly prior N-session high. Requires N+2 contiguous sessions including D. |
   | 20- and 55-session breakdown (2) | `C[D] < min(L[D-N … D-1])` and on `D-1` close was at or above its own strictly prior N-session low. Same warm-up. |
   | 20/50 and 50/200 SMA cross up/down (4) | Fast SMA of closes is strictly above/below slow SMA on D, after being at or below/above respectively on D-1. Include D in the current SMA, require `slow + 1` contiguous sessions. |
   | Gap continuation up/down (2) | `O[D]/C[D-1] - 1 ≥ 2%` for up, `≤ -2%` for down; require `C[D] > O[D]` and `L[D] > C[D-1]` for up, `C[D] < O[D]` and `H[D] < C[D-1]` for down. No full fill of the gap on D. Each qualifying gap is its own event. Compute the inclusive gap boundary in a stable precision policy, tested on exact thresholds in both directions. |

   [StockCharts' Price Channels](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays/price-channels) explains the strictly prior window and a 20-period baseline; its [crossover scan examples](https://help.stockcharts.com/scanning-and-alerts/scan-writing-resource-center/scanning-case-studies/scanning-for-crossovers) illustrate edge detection. The variants, thresholds and filters above are Lab defaults, not claims about expected return or optimal settings.

   Optional **RVOL(20) ≥ 1.5×** gates the base event using `volume[D] / mean(volume[D-20 … D-1])`, excluding D from the denominator. The prior 20 volumes and D must be known, denominator positive; unknown or zero denominator is ineligible for the modifier, not a pass and not a fabricated numeric ratio. A real numeric zero on D is not a pass. A filter newly turning true after the base event is not a delayed hit. Default modifier off. The current RSI panel can stay as separately labelled context; RSI is no screen in v1, ADX is deferred.
3. **Run one path.** Reuse `barFrom`/`historyFrom` and the real host, deriving `session` from the exact emitted bar time in the input calendar. Feed warm-up strictly before evaluation then `close` for each evaluated final bar, including the latest scan session. Do not rely on history alerts: the installed runtime exposes `isconfirmed` for `close`, not `history`. Compute series on warm-up as well; guard only actionable emissions. Give evidence a validated typed shape via Chartlang alert metadata and plots (direction, rule values, level or gap/RVOL as relevant), not string parsing. Share emission normalization for Node and browser. Discard history/previews and mismatched or duplicate events; a diagnostic or invalid emission fails the evaluation, not `no hit`. Identity includes dataset revision, canonical listing, D, versioned template, and config; it survives UI reload and renderer changes. Reuse Worker slots across runs only with a proven fresh state per listing/config; no concurrent pushes to the same state.
4. **Parity contract.** All surfaces reference the same inputs, evidence and artifact hash, not a second JavaScript interpretation. The browser may replay the executable template to reproduce evidence but a mismatched hit is a visible parity failure, not a replacement signal. Screen configuration is separate from strategy fill/exits. No `order.*` output, notification delivery or execution integration.

## Files to Create / Modify

| File | Action | Purpose |
| --- | --- | --- |
| `examples/templates/*.chart.ts` | Create | Trusted family definitions reused across directional variants |
| `src/signal-catalog.ts`, `src/signal-evaluation.ts` and colocated tests | Create | Registry, signal normalization and shared lifecycle |
| `scripts/compile-study.mjs`, `src/study.ts`, `src/study.test.ts` | Extend | Trusted compilation, shared conversion and real-host parity tests |

## Acceptance Criteria

- Real compiler/host fixtures pin all ten variants, exact boundaries, event identity, numeric evidence and report no event on warm-up, intraday previews, equality-only/non-edge bars or unavailable lookbacks. Include inclusive RVOL threshold, missing/zero volume and modifier-only crossing cases.
- Batch case evaluation and a fresh prefix-plus-one-close run agree on the same D signal, inputs and values. Altering future bars leaves earlier events unmodified. Version/config drift, bad diagnostics and malformed metadata refuse before a signal enters a consumer.
- Adding a new catalog variant reuses the same validation, compile and runner seams. Existing EMA/RSI and replay lessons still operate.

## Findings

- `pnpm test`: 26 passed. The pinned real host exercises all ten variants, exact decimal gap and RVOL boundaries, unavailable lookback/volume, opposite base events, metadata refusal, fresh prefix/batch parity and the legacy lessons. The pinned runtime mutates its head on tick, so suppression is tested on an isolated host; scanner runs never feed ticks into confirmed state.
- `pnpm study:compile`: passed with exact source and module hashes checked against the catalog and compiler/core/runtime/host package versions pinned. No downloaded or imported code is compiled. Case integration switched SMA/RVOL to fixed-order window sums so decimal evidence cannot depend on the length of the preceding warm-up; the real host and fixture parity tests passed again.
- `git diff --check`: clean.
