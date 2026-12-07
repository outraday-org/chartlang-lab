# Normalize and freeze local daily data and universe membership

> **Status: DONE**

## Goal

Provide one versioned local input contract for a licensed US-equity scan, a no-key package import, and a checked-in synthetic example. Any case can name exactly which bars, calendar and universe were used.

## Prerequisites

None. Read the [plan](README.md) and the Lab's [private import and licensing guidance](../../README.md#import-daily-candles-privately).

## Current Behavior

`normalizeDailyCandles` in [`src/daily-ohlc.ts`](../../src/daily-ohlc.ts) validates bounded per-series JSON and delegates date/order checks to [`src/candle-fixture.ts`](../../src/candle-fixture.ts); missing volume becomes zero. The manual import is one symbol at a time; it does not attest dates as completed sessions, identify issuers, or supply membership and rights metadata. Current demo rows include weekends and lack usable volume.

## Desired Behavior

A checked-in multi-symbol fixture, a validated local multi-symbol package and a future licensed provider feed enter the same normalized snapshot writer. Unknown provenance is not inferred from dates, file names or values. Snapshots are local, immutable, and addressable by digest.

## Requirements

1. **Dated universe.** Eligible issuers are US-listed common stocks, not ETFs, funds, preferreds, ADRs, or OTC listings. Use stable issuer/listing IDs, effective ticker/exchange, and the point-in-time designated primary common-stock listing, not whichever class has a larger volume today. Rank by issuer-level USD market cap (not one class's float cap), descending, tie by stable issuer ID. Preserve both the effective session and availability timestamp of the input snapshot. For the live scan, use a dated universe effective on D or the immediately preceding completed session and known by the actual scan cutoff; record which, never silently stretch farther back. A historical scan uses only membership and market-cap evidence available by its declared historical decision cutoff; a current constituents list may not be repurposed as history. Report unknown, ambiguous or stale eligibility; fewer than 500 canonical, source-supported members is `partial`, not a top-500 claim. Choose the top 500 before loading candles; never backfill a missing member with number 501. No S&P label.
2. **Session and price contract.** Use exchange-session date `YYYY-MM-DD` in `America/New_York`, with a versioned authoritative session table carrying the absolute session-close instant, including observed holidays and early closes. Do not infer completion from midnight bar timestamps, browser timezone or age. Distinguish provider-confirmed final, provisional and missing bars. Candles are ascending, unique, finite, positive USD OHLC with consistent high/low; volume is shares or explicitly unavailable, not fabricated zero. Reuse existing normalizers where compatible, preserving absent-volume information before coercion. No filling data gaps or mixed adjustment (e.g. adjusted close with raw opens); use documented split-only consistent OHLC and a consistent share-volume basis over the frozen slice, without dividends. Provider/import must state corporate-action and adjustment-as-of treatment; missing basis, unsupported symbol changes/delistings/actions, or inconsistent series must be reported, not guessed. Do not claim real USD cash fills from unlabelled normalized prices. Preserve known release/revision timing; a later correction becomes a new snapshot, not historical point-in-time evidence. A plain private JSON file with no attestations stays a chart-only import.
3. **Local source seam.** Define one Node-side adapter contract for dated universe/calendar and confirmed OHLCV history, with bulk reads when supported and a bounded per-symbol path otherwise. The import driver accepts a versioned manifest + series package without a key; the synthetic driver needs no network. Do not implement an unselected paid vendor, provide sample URLs with secrets, or require another repo. Limit sizes, retries, deadlines, concurrency, and backfill span. Store only a whitelisted manifest under `data-cache/`, no bearer token, credentialed URLs, response headers, account identifiers or personal paths. Keep raw/normalized licensed files and local permission evidence outside static assets and Git. Refuse real ingestion until operator records the right to fetch/cache/compute for that exact dataset. Use temp-then-rename publication and canonical hashing; an interrupted run cannot leave a readable complete snapshot.
4. **Fixture.** Use deterministic fictional symbols and a manifest identifying them as synthetic USD equity-like data. Pin the walkthrough to `LAB-SIM-A`, April 22, 2026, exchange session. The prior 20-session high is USD 100, the prior close USD 99 was not itself a breakout, and D's invented OHLC is USD 99.50 / 104 / 99 / 103. Use prior mean daily volume of 1,000,000 shares and D volume of 1,800,000 (RVOL 1.8×). The 20-session upside break is the first entry event for that template in the current window so the golden run is flat, with an unfilled entry at D. Provide enough earlier sessions for 200-day SMA warm-up plus a 252-session evaluation window, and one lower-ranked no-hit listing. Derive compact negative-test inputs from it (missing D, unconfirmed D, weekend/early-close dates, duplicate share class, missing volume). Keep the original synthetic lesson/JSON import available unchanged.

## Files to Create / Modify

| File | Action | Purpose |
| --- | --- | --- |
| `src/daily-data.ts` and `src/daily-data.test.ts` | Create | App-neutral manifest/candle normalization, calendar, universe rank and fixtures/tests |
| `src/daily-ohlc.ts` | Extend if needed | Reuse existing validation without changing the current import's compatibility |
| `scripts/daily-input.mjs`, `src/scanner-fixture.ts` | Create | Node source interface/local import writer and public-safe seed |
| `README.md`, `.gitignore` | Extend as needed | Input contract and private data/secret exclusions |

## Acceptance Criteria

- Colocated tests cover point-in-time caps and membership, stable ties, dual classes, exact top-500 boundary, underfilled universe, holiday/early close, UTC-versus-exchange date, unconfirmed/missing/duplicate/malformed rows and unavailable versus true zero volume.
- Import and offline fixture produce deterministic IDs; a correction changes the input revision and digest, not a prior snapshot.
- Split-basis mismatch and missing provenance refuse; old one-symbol private import still works without becoming eligible for a real top-500 or public-output claim.
- Interrupted/partial input is inspectable by reason without leaking secrets, and cannot be passed off as complete data.

## Findings

- `pnpm test`: 21 passed, including package parity, point-in-time selection and bars, early close/DST, rights refusal, incomplete input, concurrent/failed writes, and the unchanged legacy import and replay.
- `pnpm daily-input --fixture` twice: both complete, 2/2 fictional listings, session 2026-04-22, SHA-256 `7b86659a33f262ec875ece33357cca2a8c2f0954b166d1a41784345374b00e97`.
- `git diff --check`: clean. No external provider, live run or real entitlement was exercised.
