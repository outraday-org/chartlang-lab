# Chartlang Lab

An open-source home for chart experiments you can replay: write an indicator in TypeScript, watch it run one day at a time, and see what changes when you turn its signals into a strategy.

**Status:** the local candle demo, private JSON import, alert replay and scanner-to-case workflow run. A Node-only Massive adapter is optional; no market data or provider keys are included. The Chartlang Daily Signal series is for real stocks only. Synthetic fixtures are for local testing, development and reproduction, not a substitute for an editorial case. Use no-fee sources whose terms actually permit the intended use; free access alone does not grant public display or redistribution rights.

## Install and run the Lab

- **Runtime:** Node.js 24+ and a browser with WebGL2. Use pnpm 9.12.0 (pinned in `package.json`).
- **Install:** `pnpm install --frozen-lockfile`
- **Develop:** `pnpm dev` and open the printed localhost address. On each start, the Node compiler writes the trusted study, scanner rules and synthetic demo bundle to `public/study/`. If you change source while Vite is running, rerun `pnpm study:compile` and refresh.
- **Test:** `pnpm test` runs the fixture validation and real Chartlang compiler/host tests without a browser.

No keys, sibling checkout, external runtime requests or service are required for the local demo. The browser only reads local study assets and runs their code in a dedicated module Worker.

### Optional: real stock data with Massive

1. Copy `.env.example` to `.env` and set `MASSIVE_API_KEY` from your own Massive account. `.env` is ignored; never commit it or use a `VITE_` prefix. Only the Node ingestion command loads the key. An already configured process environment also works.
2. Prepare a private schema-1 input JSON with `session` and `calendar` (same calendar object as the [scanner manifest below](#scanner-input-snapshots)). Use the latest session **before the current New York date**. Include the calendar through the current date and at least 252 completed sessions plus the longest rule's warm-up. Leave out `universe` to build it from Massive. The adapter joins the dated active US ticker list to same-session positive market caps, accepts USD common stocks on US exchanges, and groups by CIK. For multiple classes it designates the ticker with the largest reported cap (ties by ticker); it never adds the classes' caps together. The scan takes the 500 largest issuers **with a reported cap and matching listing metadata**. This isn't an independent census of the whole US market. You can still supply an explicit `universe` object from another dated source. A missing cap date is refused, not substituted with today's list.
3. Prepare the private rights record described below for provider `massive`, dataset `us-stocks-daily-adjusted`, revision `adapter-v1`. Record only rights actually granted to your account. Access to the API does not itself permit X charts, videos or derived figures.
4. From the Lab root, freeze the inputs and scan the returned snapshot ID:

   ```sh
   pnpm daily-input --adapter massive --input /private/session-input.json --rights /private/massive-rights.json
   pnpm scan --dataset <snapshot-id> --session YYYY-MM-DD --rights /private/massive-rights.json
   ```

The adapter requests one split-adjusted USD daily history per selected ticker, capped at four concurrent requests and spaced at least 250 ms apart. Missing bars stay missing. When the latest two range timestamps show the observed previous-date shift across a market closure, it relabels them only if date-keyed grouped data uniquely matches both complete OHLCV rows and the closed date has no bars. Ambiguous, mismatched, or unsupported off-calendar dates fail closed. It reads a prior New York session so a still-updating same-day candle is not treated as final; observation and adjustment timestamps describe the fetch, not the historical close. This is a private snapshot workflow, not a reconstruction of what a provider showed at an earlier cutoff. A separately finalized same-day data package can still be passed to `scan --after-close`.

### Connect a different source

No Massive dependency is required to clone or run this repo. Use `daily-input --package` to import any provider's normalized local package. To write a Node adapter, implement `manifest({ signal })` plus either `series(listing, { manifest, signal })` or `bulk(listings, { manifest, signal })` (a `Map` keyed by `listingId`). Pass it to `collectDailyInput` in `scripts/daily-input.mjs`; it validates provenance, permissions, sessions, coverage and price basis independently of the transport. Keep keys, network access and provider-specific mapping in the Node adapter. For a built-in CLI choice, register it in `collectNamedAdapter`. No scanner, replay or browser change is needed.

## First demo: chart and indicators

The [basic WebGL chart](tasks/X-basic-webgl-chart/README.md) shows 140 synthetic daily OHLC candles, including weekends. The upper pane shows candle bodies and wicks with EMA 20/50; the lower pane displays RSI (14) on a 0–100 scale with 30 and 70 guides. Hover or tap either pane to inspect the same UTC date; use left/right arrows with the plot focused, or open the observation table. Drag to pan, scroll to zoom, double-click to reset. The fast EMA control offers 10, 20 and 30 without moving the date window.

The initial date, April 27, illustrates the difference: EMA 20 is above EMA 50 (124.87 vs 121.36), while RSI has dropped below its midpoint (41.74). These are synthetic observations, not market prices or trading recommendations.

## Second demo: confirmed-close alert replay

Click **Enter replay**. The chart starts paused after the April 20, 2025 UTC close, with EMA 20 fixed for replay. Click **Step one day** to commit each completed bar:

| UTC day | Simulated close | Alert feed |
| --- | ---: | --- |
| April 21 | 128.40 | Empty |
| April 22 | 127.20 | One alert: daily close crossed below 128 |
| April 23 | 126.50 | Still one alert; staying below is not another cross |

Hover, tap or use the arrow keys to inspect earlier revealed days without advancing. **Reset replay** restores the April 20 prefix and clears the feed. **Exit replay** returns to the full chart with the normal fast EMA setting intact.

The Chartlang worker evaluates the crossing and emits only on the confirmed close. Each simulated alert adds a downward marker to the triggering candle and a dated entry to the local feed; no notifications are sent. **Play replay** advances through every remaining bar at the selected speed without skipping sessions; **Pause replay** stops progression. The time axis starts at a fixed session width: unrevealed slots are blank and the chart scrolls once the window fills. The built-in fixture is synthetic. There is no arbitrary seek, account, webhook, actual order or backtest.

**Synthetic capture sequence:** Keep the official Chartlang logo in the top-left header in frame. Start paused on April 21 with the empty feed, step to April 22, then step to April 23 to show that no second alert appears. Keep both the simulated-data and simulated-alert labels visible. A real-stock asset requires separate public display rights; EODHD data and screenshots from the private demo are not for public use.

## Chartlang provenance

The Lab vendors the runtime dependency closure of the MIT-licensed [upstream WebGL example](https://github.com/outraday-org/chartlang/tree/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/examples/webgl-adapter/src) at `9091d63882fadcef8f1d41e9d007b3d0fea0d2ec`, with its [original licence](src/vendor/webgl/LICENSE) and source headers. Lab changes are limited to mandatory WebGL2, container resizing and axis observation, atomic history replacement preserving the view, confirmed replay appends, a selectable close-only adapter mode (not used by the candle demo), fixed RSI scale, input capability and legible line/axis styles. The upstream multipane renderer and its pan/zoom/reset controller are reused. The sibling 2D layer draws text labels; it is not a fallback chart.

The mount follows the pinned [React starter adapter seam](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/apps/react-starter/src/lib/chart/activeAdapter.ts) and the [published module Worker convention](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/packages/host-worker/scripts/buildWorkerBoot.ts). The [Lab study](examples/trend-and-momentum.chart.ts) adapts the upstream [explicit pane routing](https://github.com/outraday-org/chartlang/blob/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/examples/scripts/explicit-pane-routing.chart.ts) example. The lockfile pins registry compiler 1.17.1, core 1.17.0, runtime 1.16.1, adapter-kit 1.14.0 and host-worker 1.8.1. Scanner bundles are generated locally from that exact installed closure; their `local-development` provenance describes generation, not unpublished dependency versions. Older case receipts retain the package/artifact identities actually used at their dates.

### Development artifact refresh

The compiler/core/runtime/host-worker/adapter-kit closure comes from exact registry pins only: change a version by editing the dependency and its matching `pnpm.overrides` entry together to a published version, then reinstall (`pnpm install --frozen-lockfile` must reproduce it). Never link a local package directory, edit the pnpm store or relax the package/source/module guards. After a reviewed closure change, run `node scripts/compile-study.mjs --refresh-scanner-artifacts` from the Lab root. This explicit producer regenerates only the catalogue's artifact metadata and ordinary synthetic study/scanner bundles in a fresh module graph; it builds no package, fetches no data and publishes nothing. The generated catalogue records **local-development** provenance, compiler-tool versions and exact manifest/entry/dist hashes for the five-package transitive closure. `compileScreens` refuses any mismatch, even when version numbers stay the same. Existing dated records retain their old identity; they are not silently relabelled. Keep the verified old catalogue/bundle receipt separately before an intentional refresh, then discover a fresh machine capability/config pin. Final release availability is a separate gate.

## Scanner and case replay

Start the Lab, then open **Scanner → Synthetic demo → LAB-SIM-A → Replay case** with the **20-session upside breakout** filter. The replay starts paused at the April 21, 2026 close. **Step one session** reveals the fictional April 22 close of USD 103 over the prior USD 100 level. The marker and simulation appear together; the latest entry is pending. **Reset replay** returns to the pre-signal chart. Mouse, touch and arrow keys inspect committed bars without advancing them.

Use **Open local scanner JSON** to inspect a scan or case `record.json`, or a schema-1 `{scan, cases}` bundle. A scan without its case record shows “Case not loaded”; open the matching case record separately. Partial runs, unavailable lookbacks and failed evaluations are different from no hits. Local real cases remain private; the browser reads the selected file without uploading it or calling a provider. The original **Open local OHLC JSON** on the Study page is still a separate chart-only import.

To verify the walkthrough in an isolated browser, run `pnpm dev --port 4179 --strictPort` and then `pnpm test:browser`. The probe uses an installed Chrome (`CHROME_BIN` overrides the executable), checks 1280 and 360 CSS px, and takes no screenshots, recordings, or outbound requests.

## Scanner simulation

Prefer built-in Chartlang indicators and crossing primitives when they match the strategy definition. If a custom formula changes smoothing or history dependence, name the variant and keep its inputs, baseline and results distinct. For example, the gap replay below uses **simple ATR(14)**, not Chartlang’s Wilder-smoothed `ta.atr(14)`. Do not reuse simple-ATR results for a Wilder variant.

The scanner has fourteen directional templates. The original `rsi-14-up` and `rsi-14-down` use [Cutler RSI(14)](examples/templates/daily-rsi-v1.chart.ts), based on the last 14 price changes (flat window = 50). Their frozen scans and cases keep the original rule.

The [smoothed RSI template](examples/templates/daily-rsi-sma-v1.chart.ts) uses Wilder RSI(14) on Close and a 14-session SMA **of the RSI**, not of price. `rsi-14-sma-14-up` confirms when the smoothed line crosses from ≤30 to >30; `rsi-14-sma-14-down` confirms from ≥70 to <70. Both lines appear in the RSI pane. The Wilder seed depends on prior history, so a scan requires 352 contiguous finalized sessions and uses the same starting bar as its 100-session warm-up plus 252-session replay. Shorter histories are marked as missing lookback, not no hits. Both variants use the same next-open and opposite-event/time-limit rules below.

The standalone backtest starts with model USD 10,000, no positions, and exactly 252 scheduled sessions through the selected signal date, plus earlier rule warm-up. It uses the same confirmed Chartlang events as the scan. Enter long or short on a qualifying close; exit on the opposite base event or the tenth session held. Both fill only at the immediately following scheduled open. A missing execution bar stops the simulation; a new signal at the final close is pending, not a fill.

Model v1 uses integer shares, 5 bps adverse slippage and 5 bps fees on each fill, and 3% annualized actual/365 short borrow on prior close liability. Short proceeds are restricted; real short losses can exceed initial equity, and the model does not establish borrow or execution feasibility. Results are split-only USD price return without dividends or interest. The same-window buy-and-hold reference is frictionless and unlevered. It remains in the simulation data for comparison but is never shown on the replay chart or end card. Historical forward replay, when explicitly selected before opening its later data, is reported separately from the fixed baseline. This is a case study, not validation of performance.

For a private, single-stock smoothed-RSI study, `simulateBacktest` accepts a dated `studyStart` with no forward cutoff. Evaluate the pinned rule on the same calendar slice returned by `backtestWindow`, including its 100 warm-up sessions. The study model records its actual session count and is not accepted as a frozen scanner case. Use verified contiguous data through the cutoff; extending a study does not change the 252-session scan/replay protocol or its publication gate.

### Compare gap exits

Select the same confirmed signal with `pnpm scanner-case --scan <ledger-id> --signal <event-id> --mode current --reason '<fixed comparison rationale>' --exit-policy compare` (add `--rights` for real data). This freezes three cases on the same window and reports net USD, return, drawdown and closed trades. The three individual choices are `opposite-or-time` (default exit policy), `atr-1r` and `atr-2r` (gap templates only). These are in-sample comparisons, not evidence that the winner is optimal or likely to win out of sample. Non-gap templates continue to use their existing exits.

Add `--gap-trade fade` to test long after a gap-down signal, or short after a gap-up. The signal itself and entry filter remain the same; the trade side, stop/target placement and costs are recalculated. Compare both directions and all preset exits when selecting a result for coverage. Label the best result **best in this sample**, not an out-of-sample result.

New gap cases, including all three comparison arms, only enter when the next regular session’s raw open is within the signal candle’s inclusive low–high range. Otherwise the intent is canceled, even if price moves back inside later. This decision never uses the next candle’s high, low or close. Older frozen cases retain their original entry rule.

For both ATR variants, risk distance is the mean of the last 14 true ranges through the **signal close**, fixed at one ATR. The entry fills at the next open; stop and target are placed one and one/two risk distances from that modeled entry. Brackets are active on the entry day. Stop hits use adverse slippage and fill at the worse open if price gaps past the stop. Target fills are at the limit, without credit for favorable opening gaps. All fills pay the same fee. If neither level is crossed at the open and one daily candle touches both, stop wins because intraday order is unknown. A remaining position is closed at the next open after ten held sessions, before checking that day's range. A signal on the cutoff remains pending.

### Record a local case

```sh
pnpm capture-case --case demo:channel-20-up --use private
```

This explicit synthetic selection starts an isolated loopback Lab and records its actual WebGL chart with the logo and overlays. It writes `chart.png` at the signal close, `replay.mp4` with a pause before and at the signal, `source.png` with labelled exact-source excerpts and resolved inputs, and `manifest.json` to a new directory under ignored `captures/`. The command does not upload or overwrite. Use `--case <case-id>` or `--case <record.json>` for an already frozen case. A current clip stops at D; a historical clip steps every session through its declared H but still takes the chart still at D.

The local prerequisites are Chrome with WebGL2 and FFmpeg with `libx264` and FFprobe on `PATH` (`CHROME_BIN`, `FFMPEG_BIN`, and `FFPROBE_BIN` override them). The compact and `--profile regular` presets use 360×1080 and 720×1740 CSS px respectively at 2×. `--width` and `--height` set a fixed viewport within 360–720 and 720–2000 CSS px; pick a taller viewport if a forward panel would clip. The code still fits its excerpt independently. The MP4 uses H.264/yuv420p at 24 fps and a 1/24000 timebase. FFprobe verifies the stream, and the runner decodes frames around the reveal to check labels, candle pixels, marker and still parity before finalizing. `--out <directory>` changes the local output root. A failed attempt leaves no final output; after a hard interruption, confirm the runner stopped before clearing its empty lock or hidden staging directory.

For real data, both `--use private` and `--use public` require an explicit private output directory outside this repository, applicable `--rights` (and `--forward-rights` for an extension), and operator-confirmed `--approvals` and `--confirm-display`. Supply the exact `--channel`, `--territory`, and `--purpose` (defaults describe local case review only). Approval is checked for each disclosure type before the browser opens and again before finalizing; public output cannot use a partial case. An operator can reference an existing standing approval in the scoped records rather than re-seeking approval for each ticker, but that is not a license grant from this repository. Private capture pixels omit the feed name; the case, manifest linkage and rights checks still retain provenance. Public capture retains attribution and does not authorize automatic posting.

## Bounded machine analysis

`pnpm agent-analysis [--config /private/operator-config.json]` is a one-request,
stdin-JSON/stdout-JSON facade, contract `lab-analysis/1`. Run from the Lab root.
First send `{"contract":"lab-analysis/1","command":"capabilities"}`. Its source
witness pins the current commit, canonical source-file digest, installed package
versions/entry hashes, the upstream's complete installed closure hash and existing
frozen scanner bundle. The bundle also passes the upstream transitive-closure guard.
This is explicitly a
**development witness**, not an immutable production release. A release must include
`public/study/daily-screens-v1.json` and the verified full dependency closure; do not
silently rebuild a mismatching module or accept a workspace link as a release pin.

For `analyze` or `simulate`, send the exact discovered `pin`, a frozen `datasetId`,
`listingId` (not ticker), registered `templateId`, its `configHash`, `timeframe:"1d"`,
optional boolean `rvol`, and `contextBars` (1–32, default 5). Each template's
`variants` carries BOTH modifier choices, their exact config hashes and required
history, derived through the existing `configDigest` owner rather than a second
hash scheme. The operator first stages the SAME collected snapshot with
`storeDailyInput(snapshot, inputRoot)`; no analysis command fetches provider data.
All request keys are closed; no source, script path, shell, arbitrary orders,
optimization or future slice is accepted. Request/result limits are 16 KiB/1 MiB.

The launcher-controlled config supplies `inputRoot`, `casesRoot`, `outputRoot`,
current `privateRights`, `approvals`, `confirmed` and `use` (audience, channel,
territory, purpose). Never expose config/roots/rights as model-selected arguments.
The trusted process supervisor enforces deadline, cancellation, output budget,
minimal environment and one-shot execution. No provider/model key is required.
Real compute rights are rechecked; private numeric output is NOT public-display
or derived-data redistribution clearance.

Results bind every observation to dataset/config/listing, USD units, daily session,
cutoff, calendar and split-adjustment basis. They distinguish hit, complete no-hit,
partial input, warmup unavailable, volume unavailable and engine failure. No-hit
context includes actual registered engine plot values and previous values, not
reimplemented indicators. Gap/RVOL are event-only evidence; absent engine values
are explicitly unavailable, not zero. Simulation calls `evaluateBacktest` with the
existing fixed model, reports its costs, losses and pending final signals, and
names incomplete/missing execution refusals. It is historical simulation, not the
portfolio's prospective paper policy or a real fill.

`capture` additionally takes an existing content-addressed `caseId` and discovered
`profile` and must match the same dataset/config/listing/session. It composes the
existing scoped current rights checks, genuine browser/FFmpeg capture and decoded
frame checks, then reopens final files to verify format, dimensions and hashes.
Only safe relative artifact references below the operator output root are returned;
traversal and symlinks refuse. No path-only media success or paid `--review` path
exists. The setup-only still renderer is **not advertised as a machine export**:
it lacks the capture's scoped rights/decoded-frame contract. Optional causal zones
are OFF unless trusted operator config supplies `zones: { enabled: true,
receiptRoot, receiptFile, receiptSha256, closureHash, engineHash, templateHash,
optionsHash }`. These are launcher pins, never model request fields. The facade
checks the pinned upstream receipt, actual installed closure/engine/template,
canonical sensitivity, distinct touches/confirmation anchor, actual source and
all referenced asset hashes, including exact template inputs via the upstream
`inputsFor` owner. Absent, incomplete, stale or mismatched evidence returns named
`zones_unavailable` without affecting base analysis; source changes alone never
enable the option. A matched receipt advertises **local-development-ready only**.
`analyze`/`simulate` then include a same-snapshot zone projection from upstream
`replayZones`: known bounds/IDs/touches/confirmation, canonical options, lifecycle,
coverage/as-of and an independently replayed prefix. It neither adds a `zones`
command nor offers zone media exports. A disappearance is not inferred as exit,
role reversal, range or trading advice. Synthetic tests compare these bounds to
actual compiled primitive drawings and check break/expiry/prefix/sensitivity.
The receipt is prior local render evidence, NOT a new render or renewed licence.
Linux/WebGL/MP4 target-host evidence, current real rights and immutable release
delivery remain separate operational gates, not conclusions from unit tests.

Run `TEST_TMP_ROOT=<private scratch directory> pnpm test:agent-analysis` for the
co-located synthetic contract/engine/filesystem tests. They make no provider/model
requests, publish nothing and grant no posting or portfolio authority.

## Task workflow

Specs live under [`tasks/`](tasks/README.md); repository-root skills provide `/write-tasks`, `/validate-tasklist` and `/execute-tasklist`. Start a session in the Lab root to use them.

## Import daily candles privately

Download a bounded JSON sample for [AAPL.US using the documented free EODHD demo](https://eodhd.com/api/eod/AAPL.US?api_token=demo&fmt=json&from=2025-01-02&to=2025-06-30). In the Lab, choose **Open local OHLC JSON**. The browser reads up to 2,000 ascending, unique `date`/`day` rows with numeric `open`, `high`, `low`, and `close` plus optional `volume`. It uses those exact OHLC fields, ignores `adjusted_close`, and never inserts missing trading days. Files stay in memory in the local browser; the app makes no market-data request. **Reset demo** restores the synthetic candles.

For a private Apple replay, import the sample, enter `AAPL`, choose **Start after** `2025-01-02`, and set **Cross below** to `205`. Click **Replay imported candles**, select a speed and click **Play replay**. The first close is already loaded; playback reveals all 121 remaining trading sessions in order (122 total). With this level, the first alert is April 3, 2025: Apple closed at 203.19 after closing at 223.89 on April 2. Playback continues through June 30. The same setup works with other imported files; starting at a later session preloads only the earlier prefix. Indicators can still be warming up when you start at the first bar.

## Scanner input snapshots

Run `pnpm daily-input --fixture` to freeze the labelled, two-listing synthetic equity fixture through April 22, 2026. Re-running it returns the same SHA-256 ID. Records are immutable and local to `data-cache/daily-input/<id>/record.json`; the old browser-only import is unchanged.

`pnpm daily-input --package <directory> [--rights <local-file>]` reads a schema-1 `manifest.json` and one `series/<listingId>.json` per selected listing. A matching fixture package needs no key or rights file; inspect its normalized record's `source`, `calendar`, `universe`, `request`, and `basis` for the manifest fields. Series files have `{listingId, revision, basis, bars}`; each supplied bar has `day`, numeric USD `open/high/low/close`, volume in shares or `null`, `state` (`final` or `provisional`), UTC `availableAt` and `revision`. Omit missing sessions instead of filling them. A session table attests coverage (`from` through `through`) and explicit New York session dates with UTC `openAt` and `closeAt`. The request pins the slice, session and decision cutoff. Preserve actual availability and split adjustment timing; late revisions do not establish earlier evidence.

Real packages require a local operator rights record with `schema: 1`, exact `provider`, `dataset`, `revision`, `fetch/cache/compute: true`, UTC `validFrom` and `validUntil`, and a local `reference` to the approval basis. These attestations are not a substitute for the licence. Keep packages and rights outside Git and `public/`; there is no built-in provider or public display permission. An incomplete universe or candle slice produces a marked `partial` record (exit 2); invalid input is refused (exit 1). The ordinary chart JSON file is not a scanner package.

### Chart setups

`pnpm setups --dataset <id> --rights <local-file>` lists stocks in a frozen snapshot that test or break a level you'd draw by hand: the past year's low or high (ignoring the last 40 sessions, and only if it was a turning point), or the edge of a 60-session range no wider than 15%. It's a shortlist to look at, not a signal or a backtest.

`pnpm structures --dataset <id> --rights <local-file> --out <new-dir> [--mode zones] [--zone-options '<json>'] [--symbols A,B] [--top n] [--scan-only]` uses the **public causal Chartlang engine** for horizontal support/resistance bands; broad mode also preserves the existing trendline/channel rules. Options normalize through the shared contract (default 252 closed bars, 5/5 pivots, Wilder ATR, three independent touches). ATR and percent clustering plus all advanced sensitivity fields are accepted in `--zone-options`; freeze them before viewing winners. `--preset default` names the shared defaults without copying a second numerical table; other preset names fail closed because this installed shared contract exports no additional presets. Explicit advanced overrides are retained in the receipt, never silently replaced. No private editorial clustering remains. Market-cap rank and proximity within one current Wilder ATR select pictures only, not geometry or exact alert enter/exit events.

The receipt records dataset/session/cutoff, price adjustment, actual installed engine version and artifact hash, canonical options, hashed private compute-rights receipt, actual evaluated listings and separate omitted/missing/unsupported/insufficient-contiguous-history/zero-ATR categories. An isolated last bar after a gap is **not** an evaluated zero. Prior-cutoff replay is checked before ranking. Each selected band retains identity, immutable boundaries, confirmation time, every retained touch's index/day/price and prior-known boundaries for a confirmed buffered break. Expiry or replacement never implies an exit. An incomplete universe cannot prove no setups in excluded names.

Use `--scan-only` for numeric inspection without a browser. Rendering real data additionally requires `--approvals <private-json-array> --confirm-display --audience <private|public> --channel <channel> --territory <territory> --purpose <purpose>` matching an actual scoped approval, separately for **still, market-values and code**. A standing operator approval may be referenced privately; entitlement alone is not export permission. Validation reuses the case licence gate without inventing a backtest. The real template calls `ta.supportResistanceZones`; geometry and first shaded bar must match its emitted confirmation anchor. Earlier formation touches are circles, not backdated availability. One band is not a two-sided range. Outputs are dated chart/code PNGs, the real `.chart.ts`, resolved inputs, sanitized `structures.json` and alt text, never raw candles or private approval references. Public exports retain required provider attribution. Inspect the full and feed-size cards before use; no trading-performance claim is made.

Reuse a compatible cached snapshot and receipt until its session/data/options change, including Sunday reuse of Friday's receipt. Never silently ingest or pay a model for each post. A paid reviewer is optional and requires both `--review --allow-paid-review` plus a separately authorized model budget; deterministic checks and visual inspection suffice. No command publishes. `key-levels-v1.chart.ts` and `range-levels-v1.chart.ts` remain independent scalar setup rules: their ATR shading is **decorative tolerance**, not automatic zone discovery.

**Dated real example, not a live setup:** the EQT receipt prepared on 2026-12-15 uses the cached
2026-12-11 session (snapshot observed 2026-12-12T08:56:47.257Z) and installed
`@invinite-org/chartlang-runtime` 1.15.0, artifact SHA-256
`a63949f10b4aa4ca95036f90d027a0479b28bb33e49042d32305d14f857b59e1`.
Frozen shared defaults found one support band at USD 47.14–49.255 with the dated close at USD 49.23.
The receipt separately records 492 evaluated listings and eight insufficient-history omissions.
It is one historical reaction band, not a two-sided range, current-price statement or trading-edge claim.
The installed version identifies local bytes, not a published release; keep the exact `structures.json`
and verification receipt with any approved media rather than transplanting these figures into a new session.

`pnpm setup-card --dataset <id> --rights <local-file> --symbol <ticker> --out <dir>` runs [key-levels](examples/templates/key-levels-v1.chart.ts) or [range-levels](examples/templates/range-levels-v1.chart.ts), draws the script's line and zone over the candles, and writes a chart PNG and a code PNG. It refuses if the script's level differs from the scanner's. Needs a local Chrome (`CHROME_BIN`).

### Scan a dated session

- `pnpm scan --fixture --session 2026-04-22` evaluates the offline synthetic roster. A real, previously frozen package uses `pnpm scan --dataset <id> --session YYYY-MM-DD --rights <local-file>`. The dataset must cover that exact session and decision cutoff; a later constituent list is not historical evidence. Use repeatable `--template <id>` to narrow the catalog, and `--rvol` to apply the optional modifier.
- Ledgers live under `data-cache/scan-runs/<id>/record.json`. Keep the dated ledger ID rather than treating an old hit as current. Rankings use universe rank, then bytewise template/config and listing IDs, never returns. Exit codes: `0` complete (possibly zero hits), `2` partial, `3` not a session, `4` not ready, `1` fault.
- For an **uninstalled** local timer, run `pnpm scan --after-close --calendar <calendar.json> --feed <staging-root> --rights <local-file>` from the repository root with a private environment/key store if your own feed requires one. Set the timer to run periodically (for example, every 15 minutes); the command derives the day from `America/New_York` and uses the table's exact close, including DST and early closes. Stage each finalized package by atomically moving it into `<staging-root>/YYYY-MM-DD`; polling starts no earlier than close +30 minutes and ends by close +2 hours. A missing feed never falls back to the last ledger. An overlap is refused. After a hard stop, verify no scanner process owns the session before removing only its empty `data-cache/scan-locks/YYYY-MM-DD` directory. No timer is installed and the scanner does not publish or place orders.

- If the latest completed session has no usable case, use `pnpm scan --recent --session YYYY-MM-DD --calendar <calendar.json> --feed <staging-root> --rights <local-file>`. Pass the latest completed New York session. This reads up to five dated real-data packages, newest first. It stops at the first complete Top 500 scan with a hit on that session's final candle. Use the `candidate.id` ledger with `scanner-case`; a `historical` selection must carry its actual date and can use a D-only backtest. The `checked` list distinguishes missing packages, incomplete scans and confirmed zero-hit scans. This command never downloads prices or reconstructs old universes from today's list.

### Freeze a selected case

1. Open a dated scan's `record.json` and choose an exact `hits[].event.id`. Run `pnpm scanner-case --scan <ledger-id> --signal <event-id> --mode current --reason '<editorial reason>'` to create `data-cache/cases/<case-id>/record.json`. For real data also pass `--rights <local-file>`. Current cases contain only the selected listing and only the pinned window through D.
2. For a separately labelled forward slice, first use `--mode historical --through YYYY-MM-DD` instead of `--mode current`. That invocation freezes D and records a selection without reading forward prices. Then run `pnpm scanner-case --selection <selection-id> --forward-dataset <snapshot-id>` (real data also needs `--rights` and `--forward-rights`). Out-of-order dates, unavailable future sessions, changed basis and calendar mismatches refuse. For real data the plan must be recorded before the next session opens; use a D-only case for older finds without that evidence.
3. Keep all real cases private by default. Display approval is a separate operator go/no-go for the exact provider, normalized dataset ID/revision, ticker/date scope, adjustment, audience, channel/territory/purpose, attribution, approval basis/reference and validity. A grant must cover each requested still, video, text/statistic, raw data, interactive display or code disclosure separately. Partial cases cannot be made public. Local rights records are not bundled or uploaded. There is no publishing command.

## Daily data and publication rights

The free demo is for private local testing. Follow the [EODHD terms](https://eodhd.com/financial-apis/terms-conditions); public display in a website, still, or video needs explicit rights for the dataset and plan. Do not commit raw prices or put provider keys in the browser. Confirm source, symbol, session dates, adjustment basis and attribution before producing real-data media. **No verified real-equity source means no Daily Signal post**, not a synthetic replacement. An optional no-key real-data line-chart example could use [ECB daily EUR/USD reference rates](https://data.ecb.europa.eu/help/api/data), with [ECB reuse conditions](https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html) and attribution. They are **reference rates**, not equity OHLC or executable fills.

## Starting examples

- [`examples/ema-cross.chart.ts`](examples/ema-cross.chart.ts) — two overlays plus a crossover alert.
- [`examples/order-ema-cross.chart.ts`](examples/order-ema-cross.chart.ts) — order-emitting strategy seed. Crossover examples are teaching tools, not recommendations.
- [`examples/execution-reality-check/`](examples/execution-reality-check/README.md) — **Execution reality check** (`src/replay/execution-model.ts`): compares idealized same-bar close fills (0 bps) against causal next-bar open execution with configurable bps fees and slippage on a clearly marked synthetic fixture. Signals are evaluated strictly on confirmed closes (`bars[0..i]`), the final bar without a following candle stays unexecuted, and assumptions plus the trade ledger export as deterministic JSON. Accessible via **Reality Check** in the Lab header or `/examples/execution-reality-check/`. Model limits (daily-bar granularity, fixed bps slippage, long-only unlevered sizing, no halts/dividends/taxes) are documented in `examples/execution-reality-check/README.md` and embedded in every exported report.

Both files are copied unmodified from [Chartlang at `9091d63`](https://github.com/outraday-org/chartlang/tree/9091d63882fadcef8f1d41e9d007b3d0fea0d2ec/examples/scripts). See [MIT licence](LICENSE) for code. Third-party market data does not inherit that licence.
