# Execution Reality Check (`examples/execution-reality-check/`)

Compares **idealized close-fill signal evaluation** against a **causal next-open execution model** with configurable fees and slippage in basis points, using a clearly marked **synthetic** daily OHLC fixture.

## What it demonstrates

- **Confirmed-close signals only:** The signal evaluator (`createEmaCrossEvaluator` or any `CausalSignalEvaluator`) receives a strictly frozen prefix `bars[0..i]` after bar `i` closes. Future candles cannot be read.
- **Earliest execution at next open:** Signals confirmed at bar `i` close are queued and filled at `bars[i + 1].open`, exposing overnight gap impact relative to the signal bar's close.
- **Configurable bps costs:** Fees (`feeBps`) and adverse slippage (`slippageBps`) are configurable in basis points per fill.
- **Final-bar cutoff:** Any signal triggered on the last candle (`i === bars.length - 1`) has no following candle and remains **unexecuted** (`unexecutedReason: "no-following-bar"`).
- **Deterministic JSON export:** Downloads or previews the full `chartlang-lab.execution-reality-check/1` JSON report containing assumptions, comparison metrics (net return, max drawdown, turnover, total costs), and the complete trade ledger.

## How to run

1. From the `chartlang-lab` repository root, run `pnpm dev`.
2. Either click **Reality Check** in the top-right navigation bar of the Lab, or open `/examples/execution-reality-check/` directly in the local Vite dev server.
3. Run deterministic unit tests (future-data isolation, overnight gaps, bps costs, final bar, and JSON determinism):

```sh
pnpm test
```

## Synthetic fixture notice

`fixture.ts` contains **SYNTHETIC FIXTURE** data (`synthetic: true`) invented specifically for deterministic testing and education. It does not represent real market prices, real liquidity, or trading advice.

## Model limits (Modellgrenzen)

- **Daily bars only:** Signals are evaluated strictly after each daily bar closes; no intrabar order sequencing, stop/limit priority, or tick-level fills are modeled.
- **Fixed bps slippage:** Adverse slippage is applied as a constant basis-point spread around the next bar's raw open. Order-book depth, partial fills, auction imbalances, and size-dependent market impact are not modeled.
- **Long-only integer shares:** Unlevered long-only integer-share sizing is used by default. Short selling, borrow fees, margin requirements, dividends, corporate actions, and taxes are excluded.
- **No market-microstructure halts:** Missing sessions, trading halts, and limit-up/limit-down auction failures are not modeled; a signal on the final bar with no following candle remains unexecuted.
- **Not performance validation:** The comparison illustrates execution-model sensitivity on synthetic data and is not a forecast or recommendation.
