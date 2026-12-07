# EOD Scanner and Case Replay

Build a local Chartlang Lab workflow that finds daily technical signals, lets a person choose one for a case study, and reproduces it in the Lab and in shareable media. A fresh clone runs the entire workflow on labelled synthetic data, without accounts, keys, or another checkout. The real-data workflow is opt-in and private unless a suitable licence explicitly allows the intended display.

## Current State

The Lab already has a WebGL2 candle renderer, vendored adapter, Chartlang compiler/Worker path, a synthetic study, a confirmed-close alert replay and private single-series daily JSON import. It has no dated universe, multi-symbol scanner, backtest ledger or tracked media exporter. The old synthetic fixture includes weekend dates and zero volume, so it remains a teaching demo, not the new scanner's reference fixture. The existing JSON importer accepts a missing volume as zero and ignores `adjusted_close`; that behavior is not a licence, confirmation, or adjustment guarantee.

## Target State

```text
licensed local adapter/package OR checked-in synthetic fixture
  → normalized candle + session/universe/provenance snapshot
  → versioned Chartlang template + confirmed-close signal records
  → dated local scan + coverage, with an opt-in after-close runner
  → human-selected, immutable case + standalone historical simulation
  → existing Lab chart/replay + PNG, MP4, and source PNG from that same case
```

A fresh-clone walkthrough opens **Scanner → Synthetic demo → LAB-SIM-A → 20-session upside breakout**. On April 22, 2026 (invented data), the pre-signal frame has no marker, then the confirmed USD 103 close clears the USD 100 level and lands the same signal as the scan. The current-case P&L panel shows that the new entry has not filled. One capture command creates a marked chart still, a replay clip and a source still. Changing a candle after the case cutoff cannot change the current-case output.

## Architecture Decisions

| Decision | Rationale |
| --- | --- |
| Top 500 eligible US-listed common-stock issuers by point-in-time USD market cap; one designated primary listing per issuer | Avoid duplicate share classes and survivorship leakage; this is not the S&P 500. The fixture and ad-hoc import are explicitly smaller scopes. |
| Node CLI for private ingestion and scheduled scanning; static local browser Lab | Keep credentials and full provider data out of the web bundle. Use a licensed bulk or by-symbol adapter, or import a validated local package. No provider is selected by this plan. |
| Confirmed EOD only, with an explicit as-of exchange session and coverage | No intraday bar, stale fallback, weekend substitution, or silent missing-data pass. |
| Ten versioned directional base screens and an optional reusable 20-session RVOL modifier | The ten count is four price-channel breaks, four SMA crosses, and two gap continuations; the filter is not an eleventh independent signal. Existing RSI is context only; ADX is deferred. |
| Chartlang defines signal math once | CLI, backtest, replay and capture use the same compiled source, inputs and identified events. The backtest owns fills, not signal logic. |
| Rank by universe rank, then stable template/config and listing IDs | Repeatable editorial queue; neither the simulation nor future market outcomes influence rank. |
| Current case: last 252 completed sessions through the signal date, plus earlier warm-up | Fixed ex-ante window, no best-window shopping; a new close signal cannot contribute a fill or P&L that day. |
| A dated scan is a candidate ledger, not a publication queue | A person selects and records a case. Historical forward replay has a predeclared cutoff and separate label; no retrospective winner selection. |
| Public export fails closed for real data | Operator has a separate go/no-go for source, dataset and exact disclosure surfaces. Synthetic remains the public default. |

## Dependency Graph

```text
1. Local data → 2. Template/evaluation → 3. Scan and scheduler
                                      → 4. Backtest (uses 1, 2)
3 + 4 → 5. Case and rights → 6. Scanner/replay UI → 7. Media (also uses 5)
```

Execute in numbered order. No deployment, scheduler registration or publication is part of executing the plan.

## Preflight Gate

None. The shipped Lab is the starting point; there is no cross-tasklist or sibling-repo dependency. Real scanning still requires an appropriate private data entitlement and validated dataset; real public assets also require independent distribution approval. Node 24, pnpm 9.12.0 and WebGL2 are existing Lab requirements; the media task adds a documented local browser/encoder check.

## Task Summary

| # | Task | Type | Dependencies | Complexity |
| --- | --- | --- | --- | --- |
| 1 | [Versioned local daily data and universe](X-1-local-daily-data-and-universe.md) | Data | None | High |
| 2 | [Chartlang template catalog and signal path](X-2-chartlang-template-catalog.md) | Runtime | 1 | High |
| 3 | [Dated CLI scan and after-close setup](X-3-daily-scan-and-scheduling.md) | CLI/Ops | 1, 2 | Medium |
| 4 | [Standalone backtest engine](X-4-standalone-backtest.md) | Simulation | 1, 2 | High |
| 5 | [Editorial cases and permission gate](X-5-editorial-cases-and-permissions.md) | Workflow | 3, 4 | Medium |
| 6 | [Scanner and case replay in the Lab](X-6-scanner-and-case-replay-ui.md) | UI | 5 | Medium |
| 7 | [Renderer-driven stills and replay video](X-7-rendered-case-media.md) | Media | 5, 6 | Medium |

## Code Reuse

| Existing Lab seam | Use |
| --- | --- |
| [`src/daily-ohlc.ts`](../../src/daily-ohlc.ts), [`src/candle-fixture.ts`](../../src/candle-fixture.ts), [`src/App.tsx`](../../src/App.tsx) | Reuse candle/date validators and private file-read pattern; enforce stricter scan provenance and explicit volume availability before the existing normalization can coerce it. |
| [`scripts/compile-study.mjs`](../../scripts/compile-study.mjs), [`examples/trend-and-momentum.chart.ts`](../../examples/trend-and-momentum.chart.ts), [`examples/ema-cross.chart.ts`](../../examples/ema-cross.chart.ts) | Extend the trusted source → compiler → manifest workflow; reuse the alert/plot pattern, not the demo formulas or fixed study lengths. |
| [`src/study.ts`](../../src/study.ts), [`src/study.test.ts`](../../src/study.test.ts) | Share bar/time conversion; use the tested real Chartlang compiler/host over a Node `MessageChannel`. Keep `node:*` imports outside the browser graph. |
| [`src/replay.ts`](../../src/replay.ts), [`src/mount-chart.ts`](../../src/mount-chart.ts), [`src/vendor/webgl/createWebglAdapter.ts`](../../src/vendor/webgl/createWebglAdapter.ts) | Extend the single-run confirmation, append, adapter and coherent snapshot seams. No second chart renderer. |
| [`src/App.tsx`](../../src/App.tsx), [`src/styles.css`](../../src/styles.css), [`public/chartlang-logo.png`](../../public/chartlang-logo.png) | Reuse the Lab's surface, transport, chart styling and official mark. |
| [`.gitignore`](../../.gitignore), [`package.json`](../../package.json) | Keep private data and captures in the existing ignored roots; run colocated Node tests through the current `pnpm test` entry. |

## Deferred / Follow-Up Work

- Provider procurement/contract review, credentials, historical data backfill and actual schedule activation. There is deliberately no built-in provider selection, scraping, cross-repo service, or credentialed browser fetch.
- Public posting and marketing copy, broker/exchange connections or live orders, portfolio simulation, optimization, parameter tuning on the evaluation window, and automated candidate selection/publication.
- RSI/ADX strategy research, independently justified parameter variants, dividend-inclusive total return, real borrow feasibility and any claim of tradeability or predictive performance.
- Hosted deployment/production bundling is not required for this local workflow. Existing capture files are local outputs, not the exporter or public assets.
