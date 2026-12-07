# Build the standalone candle backtest engine

> **Status: DONE**

## Goal

Convert the shared Chartlang signal stream into a reproducible single-instrument simulation with an auditable cash, position, order and equity ledger. The engine is independent of React, the renderer and any broker route.

## Prerequisites

Tasks 1 and 2. Execute after Task 3; the engine does not read scan rank. Read the [plan](README.md).

## Current Behavior

The Lab has local alert events and an `order-ema-cross` teaching source, but no integrated position, execution or accounting engine. The completed sample cannot stand in for the new template rules or position policy.

## Desired Behavior

Given a contiguous, dated OHLC slice, confirmed signal stream and explicit frozen assumptions, return trade and equity rows, net price-only performance and missing-data/pending states. No explicit forward bars means no future marks or fills.

## Requirements

1. **Study windows.** For a current case, run from cash at the open of the first of exactly 252 scheduled sessions ending at signal session D; warm up only on earlier bars. No positions or pending orders carried from warm-up. Refuse insufficient history rather than quietly shortening a current case. Historical forward replay reuses that 252-session pre-signal baseline and separately appends sessions D+1 through an explicit declared session H; show baseline and extension as separately labelled slices, including their starting equity/open position. Never substitute H for D on a current case or optimize parameters/windows on either. As-of cutoff D can have a newly pending intent but cannot contain its next-open fill. Do not fetch later bars to compute current-case stats or scaling. See [Sullivan, Timmermann and White on data snooping in technical trading rules](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=65140) for why a chosen case is not validation evidence.
2. **Policy.** One directional hypothesis per run: long/cash for an up screen, short/cash for its down twin; no pyramiding, reversals, concurrent positions, leverage or portfolio netting. Start with USD 10,000 cash. Enter on the selected template/config's fresh confirmed hit while flat. Exit at the first confirmed opposite base event (modifier does not suppress exits) or at the close of the tenth session held, counting the fill day as one. In either case queue a next-open fill, not a close fill. Repeated entries while held and unmatched exits while flat do nothing. Earliest fill is the open of the immediately next applicable scheduled session; missing or invalid execution bars stop the slice with an incomplete status, never roll the order forward to a convenient bar. No stop/limit fill inference from OHLC. At cutoff, mark any held position to the last completed close without forced liquidation and expose unfilled intents separately. No assumed dividends, one-bar future peek, or external order interface.
3. **Costs and accounting.** Freeze `model v1`: 5 bps adverse slippage and 5 bps fee on each execution notional, assumed short borrow at 3% annualized actual/365 for overnight calendar days (including weekends/holidays), using prior close liability for each elapsed interval and zero overnight charge for an intraday position. Use integer shares and size from available nonnegative equity at fill time with entry costs reserved so gross exposure is no more than 100% of pre-fill equity; skip unaffordable or zero-share fills with a reason. Keep short proceeds restricted from reinvestment, account for the short liability and borrow accrual in equity, and stop new entries if equity is exhausted. This is assumed borrow and execution, not locate/margin/recall availability; label that a real short can lose more than its starting equity. Declare split-only basis and no dividends or interest; dollar results are model USD on that basis, not executable fill claims. Freeze rounding policy (calculate at full precision; round only for display) and validate time order, fees, quantity and inputs. Model strategy P&L from held instruments and costs, never from watchlist rank or market cap.
4. **Results.** Return dates, events, orders (filled/unfilled/dropped reason), side and size, open timestamp, modeled fill/fees, realized and unrealized P&L, borrow and equity including start cash. Compute net return from equity, maximum close-to-close drawdown from peak including starting capital, and closed round trips vs open positions. Provide a same-window buy-and-hold price-only reference from first session open (state explicitly that this reference is unlevered and frictionless; use the same price basis) and call out any incomplete/unavailable comparisons. Mark no trades as such; never fabricate rates for denominators that do not exist. Keep machine values separate from formatted text.

## Files to Create / Modify

| File | Action | Purpose |
| --- | --- | --- |
| `src/backtest.ts`, `src/backtest.test.ts` | Create | Standalone ledger, metrics and exact deterministic test cases |
| `src/signal-evaluation.ts` | Reuse/extend | Shared confirmed signal stream; no duplicate rule math |
| `README.md` | Extend | Replace the old backtest follow-up with the actual method and limitations when implemented |

## Acceptance Criteria

- Hand-worked long and short examples reconcile entry/exit prices, fees, weekend borrow, final equity, return, drawdown and closed trades. An up-close signal fills at the next open with adverse friction, not at either close. Flat/zero-share, duplicate signal and overnight gap cases behave as specified.
- Cases prove that the window/warm-up initializes cash, a cutoff-close event remains pending, missing next sessions do not slide fills, and a held position at cutoff is marked rather than invented as closed.
- Mutating any post-D bar cannot change the D baseline; historical H results and marks can change only within the explicitly exposed forward slice. No live orders or later bars embedded in a current case.

## Findings

- `pnpm test`: 36 passed. Long/short hand-worked cases reconcile cash, friction, borrow, drawdown and closed trades. Tests cover next-open execution, missing sessions, warm-up, zero shares, duplicate input events, held positions, the tenth-close exit, and independent forward evaluation.
- Real Chartlang fixture evaluation through April 22, 2026: USD 10,000 ending model equity, no position, and one pending entry on the golden close. No live orders, price feed or future bars were used for that baseline.
- `git diff --check`: clean.
