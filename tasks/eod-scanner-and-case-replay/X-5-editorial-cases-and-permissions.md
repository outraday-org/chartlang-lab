# Freeze human-selected cases and apply the publication permission gate

> **Status: DONE**

## Goal

Turn one manually chosen dated scan hit into an immutable case. A case may be inspected locally under its internal-use terms; it is not permission to display market data publicly.

## Prerequisites

Tasks 3 and 4. Read the [plan](README.md) and [existing publication guidance](../../README.md#daily-data-and-publication-rights).

## Current Behavior

The Lab warns that its private example data and screenshots are not for public use. There is no case format, editorial selection command, formal permission record or export guard.

## Desired Behavior

A person chooses an actual hit from today's or an earlier dated ledger. A single immutable case records the input/selection/rule/run binding; it either supplies a reproducible current or historical cut or names what is missing. Synthetic cases work offline and are visibly synthetic in all outputs.

## Requirements

1. **Manual choice.** Provide a local command accepting explicit ledger and signal IDs, case mode and a short editorial reason. No auto-selecting the top hit, post-hoc filtering by return, or turning a partial run into a full claim. Today uses today's present finalized ledger. An older example must come from an earlier *dated* scan ledger, with point-in-time evidence and provenance; do not time-travel a current roster. Preserve each retained ledger's scope and diagnostics. Incomplete scan/history may be inspected privately with a visible status; it is not eligible for public case export in v1. No task creates a mechanism that submits or drafts posts on behalf of the operator.
2. **Freeze the case.** Include a schema version and stable case/scan/signal IDs, dataset and calendar revisions, listing/display symbol, timestamp/session labels, normalized immutable bar bounds, rule source/config hashes, signal evidence, effective simulation assumptions, coverage, dates, source/attribution, and rights decision reference. Hash the reproducible case payload and ship only the exact pinned local bars/outputs needed for inspection; never include another listing, source credentials or arbitrary HTML/code from an import. A current case physically excludes post-D input; a consumer rejects mismatched IDs/hashes instead of regenerating against newer data. Keep selection metadata local by default; only the required factual credit/source string may be repeated in media.
3. **Historical replay boundary.** Record signal choice, reason, and exact forward cutoff session H before access to forward data in this workflow; create an auditable selection record from a cutoff-truncated input, then open a separately labelled D+1…H replay slice. H is fixed by the selection (e.g. ten subsequent exchange sessions) and never extended just because an outcome is interesting. Record time/provenance of the decision; the software cannot verify an operator's prior knowledge. If a valid pre-outcome selection cannot be demonstrated, do not pass it off as an unbiased forward case or export its real forward outcome under that claim. Prefer a D-only earlier find, with no forward section. Do not mix simulated forward totals into the current-case panel.
4. **Permission record.** Record internal ingestion/cache/compute entitlement separately from public display rights. A local operator go/no-go for real output binds provider, feed/dataset revision or reviewed coverage, ticker/date scope, adjustments, channel/territory, purpose, attribution, approval basis/reference and validity dates. Evaluate disclosure types independently: rendered still, video frames, textual market values/derived statistics, and raw bars/downloads or public interactive replay if ever contemplated. A code still must use trusted code; if it includes real evidence in a label it also needs approval for that disclosure. Absence, expiry, incomplete/unclear scope, data revision mismatch, or disallowance is no-go; do not assume computed stats, thumbnails, screenshots or video frames are exempt. Store agreements/approval materials only locally; a checkbox, imported manifest flag, free feed or public URL is not permission. Recheck at export and require operator confirmation against intended rights before external sharing; no external publishing is implemented. No real data in `public/`, bundled fixtures, screenshots committed to Git, logs or default capture output. A synthetic case requires verified synthetic provenance, not a relabelled private import.

## Files to Create / Modify

| File | Action | Purpose |
| --- | --- | --- |
| `src/scanner-case.ts`, `src/scanner-case.test.ts` | Create | Case validation, binding and shared display record |
| `scripts/select-scanner-case.mjs`, `scripts/case-permissions.mjs` and colocated Node tests | Create | Explicit selection, immutable file writer and local permission check |
| `README.md`, `package.json` | Extend | Current/historical commands, private/public boundaries and operator checklist |

## Acceptance Criteria

- Exact dated hit → immutable case and simulation bound to the source rule; wrong ID/hash, missing point-in-time ledger, missing next-session history and partial-public requests refuse by name. Public-safe fixture output needs no keys.
- D-only input cannot leak post-D stats or bars. The historical case requires a separately recorded selection and H before that path releases the forward segment; old outcomes cannot rewrite the already frozen D record.
- Tests exercise private-only, unknown, expired and wrong-scope rights, the exact approved use, and attempted relabeling of real input. A lack of real public permission never blocks the default synthetic path.

## Findings

- `pnpm test`: 39 passed (repeated with `NODE_OPTIONS=--test-reporter=dot`). Tested digest and binding refusal, synthetic provenance, selection before forward load, exact H, frozen D accounting, and scope/expiry/disclosure refusals. The directly passed `pnpm test --test-reporter=dot` invocation was rejected by pnpm before running tests; the environment flag worked.
- `pnpm scanner-case --scan <fixture-ledger-id> --signal <channel-20-up-event-id> --mode current --reason 'First 20-session upside breakout in the fixture window'`: complete D-only case `ea827181f4890846aa25832652f73940ad3ad37043d9ab83bcc2362cf05f2407` with the pending entry bound to the scan event.
- `git diff --check`: clean. Rights tests use local test grants only; no real records were authorized, displayed publicly or sent anywhere.
