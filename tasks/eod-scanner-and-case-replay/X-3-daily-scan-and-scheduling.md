# Scan a dated session and prepare an opt-in after-close runner

> **Status: DONE**

## Goal

One CLI command produces a reproducible local candidate ledger for the requested exchange session, with explicit coverage and a documented, uninstalled schedule.

## Prerequisites

Tasks 1 and 2. Read the [plan](README.md).

## Current Behavior

The Lab has no scan CLI or scheduling process. Its package scripts start the local demo or run source-adjacent Node tests. `data-cache/` is already ignored.

## Desired Behavior

The operator can inspect or rerun one as-of session; the scheduler uses the same invocation and cannot publish or silently switch to yesterday. The no-key command runs on the fixture from a clean clone. Past ledgers remain addressable as past ledgers.

## Requirements

1. **Commands.** Provide documented commands such as `pnpm scan --fixture --session <fixture-day>` and `pnpm scan --dataset <local-id> --session YYYY-MM-DD`, plus an explicit `--after-close` mode for the scheduler. Explicit `--session` never retargets. In after-close mode derive today's exchange session from the stored calendar and an injectable wall clock; skip any non-session or pre-close invocation, do not roll back to the last good scan. Read/freeze the requested session through the configured Task 1 adapter or a locally staged same-session file package; do not pin automation to yesterday's immutable dataset ID, and refuse a missing feed configuration. Start polling for provider readiness no earlier than 30 minutes after scheduled close, retry with bounded delay until close + 2 hours, then stop with a named incomplete outcome. Holiday, early-close and DST behavior must come from the session table, not a Monday–Friday cron assumption. The example setup can be a periodic local timer running this decision, with documented timezone, directory, credentials from private environment/key store and lock; no installation, enabling, workflow runs or calls to a paid feed in development.
2. **Exact eligibility and coverage.** For every selected listing and requested config, evaluate only with confirmed D and the requisite contiguous confirmed lookback, using Task 2. Separate session/listing coverage from template/config coverage: expected (including missing/unresolved universe membership budget), available/confirmed D, evaluated, hit and ineligible by reason, with missing/provisional D, truncated warm-up or gaps, unknown volume for enabled modifiers, and engine failure distinguishable. Make `complete`, `partial`, `not-ready`, `not-a-session`, and failed states machine readable; no clean zero if nothing was eligible. A valid observed hit may be retained on a partial scan, but cannot be represented as a complete-universe result and remains ineligible for a public case in v1. A fixture evaluates its own known roster and reports that denominator, never 500.
3. **Order and persistence.** Rank by canonical universe position ascending, then stable template/config ID and listing ID using a documented bytewise order; preserve all hits (a single listing may trigger multiple rules), no P&L, forward outcome, filtering by later replay success, or wall-clock iteration in the comparator. Record input IDs/digests, requested session, actual as-of and any revision, resolved catalog/config, rank policy version, status and coverage. Store the immutable ledger in the existing ignored cache. Prevent overlapping runs from publishing conflicting outputs; identical input/scope is idempotent and a provider revision makes a separately addressable run. Save atomically only after reporting the entire outcome, never expose half-written files. Give stable exit conventions: complete scan (even zero hits) succeeds, benign calendar skip is distinguishable, not-ready/partial/fault are non-success for a consumer requiring complete data.
4. **Operations.** Retain dated ledgers for later manual selection; do not make a rolling best list. Document local retries, manual backfill (`--session` and that date's input provenance), stopped processes/release of locks, stale ledger labels and truthful elapsed-time/coverage reporting. Redact network errors and secrets by default. Local schedule runner has no capture, posting or trading authority.

## Files to Create / Modify

| File | Action | Purpose |
| --- | --- | --- |
| `scripts/scan-daily.mjs`, `src/daily-scan.ts` and colocated tests | Create | CLI, pure scan/status/rank fold and ledger contract |
| `package.json`, `README.md` | Extend | Working no-key command and opt-in scheduling/runbook examples |

## Acceptance Criteria

- Deterministic fixture run yields the named Task 1 hit on D and zero fixture-network requests; repeat and shuffled read order preserve identity/order. No hit and no eligible rows are different.
- Tests pin no stale fallback, ranking invariant to future price edits, provisional/missing D, differing per-template coverage, deadline/DST/holiday/early close and honest failure exit states.
- Simulated overlap/interruption never finalizes duplicate or half-written ledgers. A lapsed scheduler creates no run for the wrong session. Nothing is scheduled, uploaded or published by implementing this task.

## Findings

- `pnpm test`: 31 passed, including no fallback, missing/provisional D and config coverage, fake-clock deadline/DST/holiday/early close, overlap refusal and atomic writer regression.
- `pnpm scan --fixture --session 2026-04-22` twice: both returned the same complete ledger `78e40da65d3fc171ddd825dd3123a3c0fe5e60a5a8aaf97dfe6c9f7643709d89`, with 2/2 confirmed synthetic listings and 4 hits, including `LAB-SIM-A`’s USD 103/100 breakout. No provider request, real scheduler activation or publication.
- `git diff --check`: clean.
