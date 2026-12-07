# Export a real chart still, replay video and exact source still

> **Status: DONE**

## Goal

One local selected-case command creates a signal PNG, ordered MP4 replay, and Chartlang code PNG from the actual Lab render and selected rule source. It never generates a mock chart or posts anything.

## Prerequisites

Tasks 5 and 6. Read the [plan](README.md) and Lab's [existing capture sequence](../../README.md#second-demo-confirmed-close-alert-replay).

## Current Behavior

The Lab documents a manual capture of a synthetic replay and already ships the official logo. Existing `captures/` files are ignored outputs, not a reproducible exporter. The product surface is a WebGL2 canvas with sibling DOM/overlay layers; a bare canvas dump would omit the official logo, case labels and possibly signal annotations.

## Desired Behavior

A no-key capture starts a local isolated browser, opens a frozen synthetic case through the same view as the Lab, captures the actual composed page, and records the exact source that the running case used. It exits loudly and leaves no misleading final files when rendering, permissions, source parity, video encoding or labelling fails.

## Requirements

1. **Capture envelope.** Accept an explicit case ID/path, output directory under the ignored `captures/` root by default, dimensions/profile and destination/use class. Use an isolated local browser profile, controlled localhost origin, bundled assets and no network except the Lab origin. Keep browser/encoder prerequisites and version/output format documented; use a fixed render window, viewport, font readiness and deterministic replay stepping. Apply rights from Task 5 before exposing any real capture frames/files, including intermediates and diagnostic dumps; private run paths remain private and public-intent outputs fail closed. No upload/share invocation or automatic republishing on retries. Stage outputs together and finalize atomically; clean partial files on failure without deleting unrelated captures.
2. **Actual renderer assets.** Use screenshot of the composed Lab view at D for the chart PNG so WebGL candle bodies, plot overlays, signal marker/readout and official logo are all included. For MP4 drive the real Task 6 replay step-by-step, capture only after snapshot+paint agree, dwell before and at the signal, stop at D for current cases (H only for explicitly labelled historical replay). Do not skip sessions, tween future candles into view, use fixed sleeps as readiness, or re-draw the chart for marketing. Encode screen frames with a documented local FFmpeg invocation (e.g. H.264/yuv420p at a fixed frame rate) and verify dimensions/codec/timebase via FFprobe. Capture the code still from the exact selected `.chart.ts` bytes checked against the case's hash, rendered as code, not retyped, generated pseudocode or a different example. Show resolved inputs separately if defaults are parameterized; for long source, label its visible line range and include the actual trigger definition and any relevant modifier, without misrepresenting an excerpt as the whole file.
3. **Legibility and provenance.** Keep the existing [`public/chartlang-logo.png`](../../public/chartlang-logo.png) in the upper-left branding area (including code view), not a typed substitute or another brand. Embed in every medium a readable ticker, session/date or advancing date + case window, source/required attribution, `Synthetic` or `Simulated backtest – <approved source>`, direction/template version, and a distinct forward-replay label when applicable. On price/performance figures, show USD/price-only basis and do not imply live fills. At 360 CSS px (and downscaled media viewed at 360 px wide), the source, mode, marker, rule values and meaningful code remain readable without clipping. Favor an explicit compact layout over shrinking desktop typography. The chart and video are not approved merely because the source still is allowed.
4. **Parity proofs.** Write a capture manifest with case/signal IDs and template/source/config/data digests, timing/mode/dates, right-to-display reference for real output (redacted public metadata), output sizes/hashes, and compact replay frame evidence (committed dates, marker identities and fill/pending state). Derive labels from the same case view. Browser checks compare the rendered marker/evidence to CLI and backtest event identities, assert no pre-D marker for the case signal, and pin the D screenshot to the corresponding replay frame state. Decode video sample frames around D for the rendered logo+labels, signal reveal and absence of future content. Don't claim byte-identical PNGs across machines/GPUs; compare semantic state, inspect the pixels and fingerprint the files actually emitted. Runner errors, unavailable WebGL2, partial case, missing fonts/encoder, source hash mismatch and license refusal have named outcomes.

## Files to Create / Modify

| File | Action | Purpose |
| --- | --- | --- |
| `scripts/capture-scanner-case.mjs` and colocated tests or a registered capture test entry | Create | Local browser, authorization, frame export/encode and parity manifest |
| `src/ScannerView.tsx`, `src/styles.css` | Extend | Capture framing and source view using the existing Lab masthead/design |
| `package.json`, `README.md` | Extend | Capture command, runtime prerequisites and public-export decision instructions |

## Acceptance Criteria

- One synthetic command generates a real renderer PNG, playable MP4 and hashed-source PNG; captions/marker/inputs agree with browser and ledger, and 360 px and regular-size checks show the logo and readable labels. The MP4 progresses from an empty pre-D state to the actual D signal; a current clip never uses a post-D frame or fill.
- Colocated tests cover missing encoder, mismatched source/run/frame, unexpected date advancement and deny-by-default real public export. A failure cannot leave files presented as ready to publish. The product's normal study/replay remains unchanged.
- The default command works without provider network calls, credentials, another checkout, or permission to publish anything. No private prices/captures are committed.

## Findings

- `pnpm capture-case --case demo:channel-20-up --use private --out captures/verified` and the same command with `--profile regular`: both complete. At 360 and 720 CSS px, isolated Chrome 158 used the composed WebGL2 Lab. FFmpeg/FFprobe 9.0.2 verified 72 H.264/yuv420p frames at 24 fps and 1/24000 timebase, at 720×2160 and 1440×3480 respectively. Decoded frame 29 has no signal marker; frame 30 shows the matching CLI signal (USD 103 above USD 100) and is the chart still's input. The final D state is pending, with zero fills. Regular chart and source stills inspected at 360 px were readable. Source PNG text matched pinned bytes for lines 46–50 and 73–78, with resolved inputs shown separately.
- `captureCase` using the selected synthetic D-only record, frozen selection plan and matching April 24 forward snapshot (compact, height 1360 CSS px): 126 frames. It recorded April 21–24 with no skipped session, held the D still at frame 30, and reported the first and only fill on April 23; April 24 was the last frame state. Decoded frame samples, sizes and recomputed SHA-256 asset hashes agreed with all three local manifests.
- `pnpm test`: 47 passed, including missing encoder, source mismatch, stale/advanced frame, partial and unapproved real output refusal, and failure/overlap cleanup. `pnpm test:browser`: 360/1280 px baseline and legacy replays still pass with the shared browser harness. The dev server returned 403 for a direct cache-record URL. `git diff --check`: clean.
- Only the separately authorized synthetic captures were recorded, under ignored `captures/`. No provider request, real-data capture, upload or publication occurred.
