// Daily chart structure, end to end: find zones, trendlines and channels the
// last close is testing or breaking, keep the strongest few, render each chart
// with the drawing a Chartlang script emits, then (with --review) let a model
// look at every rendered card and delete the ones a person would not post.
import { mkdir, mkdtemp, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { compile } from "@invinite-org/chartlang-compiler";
import { canonicalJson, fail } from "../src/daily-data.ts";
import { findStructures, replayZones, normalizeSupportResistanceOptions, STRUCTURE_REQUIRED_BARS } from "../src/chart-structure.ts";
import { evaluateScopedDisplayRights } from "./case-permissions.mjs";
import { boundedJson, digest, publicError, textDigest } from "./local-records.mjs";
import { screenClose, screenHistory } from "../src/signal-evaluation.ts";
import { readDailyInput, requirePrivateEntitlement } from "./daily-input.mjs";
import { finalBars } from "./find-setups.mjs";
import { codeCard, date, escape, money, page, screenshot, shown } from "./render-setup.mjs";
import { installedScannerClosure, loopbackHost } from "./screen-host.mjs";

const SOURCE_PATH = "examples/templates/structure-v1.chart.ts";
/** Below this the structure is too weak to be worth a picture. */
export const MIN_SCORE = 10;
/** Model verdicts below this delete the card. */
export const MIN_CLARITY = 7;

const months = span => Math.max(1, Math.round(span / 21));

/** Card headline in the strategy's hook voice; every number in it is counted from the bars. */
export function headline(symbol, s) {
  const m = months(s.span);
  const t = `$${symbol}`;
  if (s.kind === "zone") {
    return `${t}: ${s.side} band ${s.event === "break" ? "broke on this close" : "near this close"}`;
  }
  if (s.kind === "trendline") {
    if (s.side === "support") return s.event === "break" ? `${t} broke its ${m}-month uptrend` : `${t} is back on its ${m}-month uptrend`;
    return s.event === "break" ? `${t} broke its ${m}-month downtrend` : `${t} is pushing on its ${m}-month downtrend`;
  }
  if (s.side === "support") return s.event === "break" ? `${t} fell out of its ${m}-month channel` : `${t} is at the bottom of its ${m}-month channel`;
  return s.event === "break" ? `${t} broke out of its ${m}-month channel` : `${t} is at the top of its falling channel`;
}

export function inputsFor(structure, last) {
  if (structure.kind === "zone") {
    if (!structure.zoneEvidence || !structure.zoneOptions) fail("zone-provenance-required");
    return { shape: 0, generation: structure.zoneEvidence.generation, ...structure.zoneOptions,
      mode: structure.zoneOptions.mode === "atr" ? 0 : 1 };
  }
  const { a, b } = structure.line;
  return {
    shape: structure.kind === "channel" ? 2 : 1,
    aAgo: last - a.i, aPrice: a.price, bAgo: last - b.i, bPrice: b.price, offset: structure.channelOffset ?? 0,
  };
}

/** Runs the Chartlang template; the picture is drawn from what it emits. */
export async function drawStructure(rows, structure) {
  const source = await readFile(new URL(`../${SOURCE_PATH}`, import.meta.url), "utf8");
  const { moduleSource, manifest } = await compile(source, { apiVersion: 1, sourcePath: SOURCE_PATH });
  const host = loopbackHost(() => inputsFor(structure, rows.length - 1));
  try {
    await host.load({ moduleSource, manifest });
    await host.push(screenHistory(rows.slice(0, -1)));
    const warmup = await host.drain();
    await host.push(screenClose(rows.at(-1)));
    const emissions = await host.drain();
    const early = item => item.code === "malformed-emission";
    const faults = [...warmup.diagnostics.filter(item => structure.kind === "zone" || !early(item)), ...emissions.diagnostics];
    if (faults.length) fail(`structure-script-diagnostics:${JSON.stringify(faults)}`);
    const live = new Map();
    for (const emission of [...warmup.drawings, ...emissions.drawings]) {
      const key = emission.handleId;
      if (!key) fail("structure-drawing-identity-missing");
      if (emission.op === "remove") live.delete(key);
      else live.set(key, emission);
    }
    const states = kind => [...live.values()].filter(item => item.drawingKind === kind).map(item => item.state);
    const zone = states("rectangle").at(-1);
    const lines = states("line");
    return { source, zone, lines, diagnostics: emissions.diagnostics };
  } finally { host.dispose(); }
}

export function chartCard({ logo, symbol, structure, bars, drawn, attribution = "Source in receipt" }) {
  const view = bars.slice(-shown);
  const offset = bars.length - view.length;
  const last = bars.length - 1;
  const box = { left: 56, right: 1432, top: structure.kind === "zone" ? 310 : 232, bottom: 782 };
  const lineAt = (anchors, i) => {
    const [p, q] = anchors;
    return p.price + (q.price - p.price) * (i - p.i) / (q.i - p.i);
  };
  // Anchors of the emitted lines, mapped back to bar indexes.
  const { a, b } = structure.line ?? {};
  const rails = drawn.lines.map(state => [{ i: a.i, price: state.anchors[0].price }, { i: b.i, price: state.anchors[1].price }]);
  const extra = [
    ...(drawn.zone ? [drawn.zone.anchors[0].price, drawn.zone.anchors[1].price] : []),
    ...rails.flatMap(r => [lineAt(r, Math.max(offset, a.i)), lineAt(r, last)]),
  ];
  const low = Math.min(...view.map(bar => bar.low), ...extra);
  const high = Math.max(...view.map(bar => bar.high), ...extra);
  const pad = (high - low) * 0.05;
  const y = price => box.bottom - (price - low + pad) / (high - low + pad * 2) * (box.bottom - box.top);
  const step = (box.right - box.left) / view.length;
  const x = i => box.left + step * (i - offset + 0.5);
  const parts = [];
  const raw = (high - low) / 5;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const tick = [1, 2, 2.5, 5, 10].map(n => n * unit).find(n => n >= raw);
  for (let price = Math.ceil(low / tick) * tick; price <= high; price += tick) {
    parts.push(`<line x1="${box.left}" x2="${box.right}" y1="${y(price)}" y2="${y(price)}" stroke="#253029"/>`,
      `<text x="1544" y="${y(price) + 8}" font-size="23" fill="#93a398" text-anchor="end">${money(price).replace(".00", "")}</text>`);
  }
  let month = "";
  view.forEach((bar, k) => {
    const label = bar.day.slice(0, 7);
    if (label !== month && Number(bar.day.slice(5, 7)) % 2 === 1 && k > 6) {
      parts.push(`<text x="${x(k + offset)}" y="816" font-size="22" fill="#93a398" text-anchor="middle">${date(bar.day, { month: "short", year: "2-digit" })}</text>`);
    }
    month = label;
  });
  if (drawn.zone) {
    const [top, bottom] = [drawn.zone.anchors[0].price, drawn.zone.anchors[1].price];
    const from = shadedStartIndex(bars, structure, drawn);
    const visibleFrom = Math.max(offset, from);
    parts.push(`<rect data-zone-confirmed-index="${from}" x="${x(visibleFrom) - step / 2}" width="${box.right - x(visibleFrom) + step / 2}" y="${y(top)}" height="${y(bottom) - y(top)}" fill="${drawn.zone.style.fill}" fill-opacity="${drawn.zone.style.fillAlpha}" stroke="${drawn.zone.style.fill}" stroke-opacity="0.55"/>`);
    parts.push(`<text x="${box.left}" y="258" font-size="40" fill="#dbe5de">Band ${money(bottom)}–${money(top)} · Confirmed ${bars[from].day}</text>`);
    parts.push(`<text x="${box.left}" y="292" font-size="27" fill="#a9b8ad">Circles: formation/touch evidence · earlier touches did not make this band available</text>`);
  }
  view.forEach((bar, k) => {
    const i = k + offset;
    const color = bar.close >= bar.open ? "#3dbb78" : "#ee655c";
    parts.push(`<line x1="${x(i)}" x2="${x(i)}" y1="${y(bar.high)}" y2="${y(bar.low)}" stroke="${color}" stroke-width="1.5"/>`,
      `<rect x="${x(i) - step * 0.32}" width="${step * 0.64}" y="${y(Math.max(bar.open, bar.close))}" height="${Math.max(1.5, Math.abs(y(bar.open) - y(bar.close)))}" fill="${color}"/>`);
  });
  rails.forEach((rail, k) => {
    const from = Math.max(offset, a.i);
    const style = drawn.lines[k].style;
    parts.push(`<line x1="${x(from)}" x2="${x(last)}" y1="${y(lineAt(rail, from))}" y2="${y(lineAt(rail, last))}" stroke="${style.color}" stroke-width="${style.lineWidth ?? 2}"${style.lineStyle === "dashed" ? ' stroke-dasharray="14 10"' : ""}/>`);
  });
  for (const touch of structure.touches) {
    if (touch.i >= offset) parts.push(`<circle cx="${x(touch.i)}" cy="${y(touch.price)}" r="15" fill="none" stroke="#ffffff" stroke-width="2.5"/>`);
  }
  const today = view.at(-1);
  parts.push(`<circle cx="${x(last)}" cy="${y(today.close)}" r="19" fill="none" stroke="#f6d77a" stroke-width="3"/>`);
  const tagY = y(structure.level);
  parts.push(`<rect x="1456" y="${tagY - 20}" width="104" height="40" rx="6" fill="#f2c94c"/>`,
    `<text x="1508" y="${tagY + 8}" font-size="23" font-weight="700" fill="#151515" text-anchor="middle">${money(structure.level)}</text>`);
  const what = structure.kind === "zone" ? `${structure.touches.length} touches since ${date(structure.touches[0].day, { month: "short", year: "numeric" })}` : `${structure.touches.length} touches · line from ${date(structure.line.a.day, { month: "short", day: "numeric" })}`;
  const detail = structure.kind === "zone"
    ? `${bars.at(-1).day} close ${money(structure.close)} · ${structure.zoneEvidence.touchCount} pivot touches`
    : `${date(bars.at(-1).day)} close ${money(structure.close)} · ${what}`;
  return page(logo, `<text x="1544" y="69" font-size="25" fill="#a9b8ad" text-anchor="end">DAILY CHART</text>
<text x="56" y="158" font-size="58" font-weight="750" letter-spacing="-1.5" fill="#ffffff">${escape(headline(symbol, structure))}</text>
<text x="56" y="204" font-size="${structure.kind === "zone" ? 40 : 29}" fill="#a9b8ad">${escape(detail)}</text>${parts.join("")}
<line x1="56" x2="1544" y1="838" y2="838" stroke="#2c3930"/>
<text x="56" y="874" font-size="24" fill="#a9b8ad">${escape(`${attribution} · ${structure.kind === "zone" ? "Automatic band, not a range" : "Fixed swing rules"}`)}</text>
<text x="1544" y="874" font-size="24" font-weight="650" fill="#dbe5de" text-anchor="end">Not financial advice</text>`);
}

/** An earlier formation touch is documentary, never the band's first shaded bar. */
export function shadedStartIndex(bars, structure, drawn) {
  const time = drawn.zone?.anchors[0]?.time;
  const index = bars.findIndex(bar => Date.parse(`${bar.day}T00:00:00.000Z`) === time);
  if (index < 0 || time !== structure.zoneEvidence?.confirmedAt) fail("zone-confirmation-anchor-mismatch");
  if (drawn.zone.anchors[0].price !== structure.zoneEvidence.upper ||
    drawn.zone.anchors[1].price !== structure.zoneEvidence.lower) fail("zone-bounds-mismatch");
  return index;
}

/** Deterministic cleanup: one structure per stock, strong ones only, best first. */
export function shortlistStructures(found, { top, minScore = MIN_SCORE }) {
  const best = new Map();
  for (const row of found) {
    if (row.score < minScore) continue;
    const prior = best.get(row.symbol);
    if (!prior || row.score > prior.score) best.set(row.symbol, row);
  }
  // Readers know the big names: a top-50 stock gets two points, a top-150 one point.
  const priority = row => row.score + (row.rank <= 50 ? 2 : row.rank <= 150 ? 1 : 0);
  return [...best.values()].sort((x, y) => priority(y) - priority(x) || x.rank - y.rank).slice(0, top);
}

const REVIEW_PROMPT = `You review a daily stock chart card before it is posted on X by a technical-analysis account.
The yellow drawing (a shaded zone, or a solid trendline with an optional dashed channel rail) was placed by fixed rules; white circles mark the swing points the rule counted as touches; the yellow circle is the last close.
Judge only what you can see:
- Would an experienced chartist draw this same structure by hand, at a glance?
- Do the white circles sit on real turning points that respected the drawing?
- Does the headline say what the picture shows (test vs. break, touches, timespan)?
- Is it cluttered, or does price chop through the drawing so it means little?
Score clarity 1-10 (10 = obvious textbook structure). Set keep=false for anything below 7 or any headline the picture contradicts.
Write "reason" as one short sentence. Write "hook" as an X first line in plain English that asks the holder or trader a question ("Bought the $XYZ dip?"), max 10 words, no price target, no buy/sell call.`;

const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    keep: { type: "boolean" },
    clarity: { type: "integer" },
    reason: { type: "string" },
    hook: { type: "string" },
  },
  required: ["keep", "clarity", "reason", "hook"],
  additionalProperties: false,
};

async function reviewCard(client, file, row) {
  const image = (await readFile(file)).toString("base64");
  const response = await client.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    output_config: { effort: "medium", format: { type: "json_schema", schema: REVIEW_SCHEMA } },
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/png", data: image } },
        { type: "text", text: `${REVIEW_PROMPT}\n\nRule facts: ${row.kind}, ${row.side}, ${row.event}, ${row.touches.length} touches over ${row.span} sessions, close ${row.close}, level ${row.level.toFixed(2)}.` },
      ],
    }],
  });
  if (response.stop_reason !== "end_turn") return { keep: false, clarity: 0, reason: `review stopped: ${response.stop_reason}`, hook: "" };
  const text = response.content.find(block => block.type === "text")?.text ?? "";
  return JSON.parse(text);
}

export function altText(row, session) {
  if (row.kind !== "zone") return `${row.symbol}, daily candles through ${session}: ${row.kind} ${row.event}; ${row.touches.length} documented swing touches. Not financial advice.`;
  const zone = row.zoneEvidence;
  return `${row.symbol}, daily candles through ${session}, close ${money(row.close)}. Automatic ${row.side} band ${money(zone.lower)}–${money(zone.upper)}, first available ${new Date(zone.confirmedAt).toISOString().slice(0, 10)}. ${zone.touchCount} distinct confirmed pivot touches; circles before confirmation are formation evidence, not earlier availability. ${row.event === "break" ? "This close confirmed a buffered break." : "Editorial proximity within one current Wilder ATR; not an enter/exit alert."} One band, not a two-sided range. Not financial advice.`;
}

export function scanStructures(snapshot, { mode = "all", options, symbols } = {}) {
  if (!["all", "zones"].includes(mode)) fail("invalid-structure-mode");
  const canonical = normalizeSupportResistanceOptions(options);
  const byListing = new Map(snapshot.series.map(row => [row.listingId, row]));
  const coverage = { evaluated: [], omitted: [], missingCandles: [], insufficientHistory: [], zeroAtr: [], unsupported: [] };
  const found = [];
  const barsOf = new Map();
  for (const listing of snapshot.selection.ranked) {
    const identity = { listingId: listing.listingId, symbol: listing.symbol, rank: listing.rank };
    if (symbols && !symbols.has(listing.symbol)) { coverage.omitted.push(identity); continue; }
    if (listing.kind !== "common" || listing.usListed !== true || snapshot.basis.currency !== "USD") {
      coverage.unsupported.push(identity); continue;
    }
    const series = byListing.get(listing.listingId);
    const bars = series && finalBars(series, snapshot.request.session, snapshot.calendar.sessions);
    if (!bars) { coverage.missingCandles.push(identity); continue; }
    const replayed = replayZones(bars, canonical);
    if (replayed.frame.status === "insufficient-history" || mode === "all" && bars.length < STRUCTURE_REQUIRED_BARS) {
      coverage.insufficientHistory.push({ ...identity, contiguousBars: bars.length }); continue;
    }
    if (replayed.frame.status === "zero-atr") { coverage.zeroAtr.push(identity); continue; }
    // Reconstruct a prior cutoff before editorial selection. Future bars cannot
    // change the previous closed frame; no winner-dependent sensitivity changes.
    const prefix = replayZones(bars.slice(0, -1), canonical).frame;
    if (canonicalJson(prefix) !== canonicalJson(replayed.previous)) fail("zone-prefix-leakage");
    const structures = findStructures(bars, canonical, mode);
    coverage.evaluated.push({ ...identity, contiguousBars: bars.length, candidates: structures.length });
    barsOf.set(listing.symbol, { bars, listingId: listing.listingId });
    for (const structure of structures) found.push({ symbol: listing.symbol, rank: listing.rank, ...structure });
  }
  for (const group of Object.values(coverage)) group.sort((a, b) => a.rank - b.rank || a.listingId.localeCompare(b.listingId));
  found.sort((a, b) => b.score - a.score || a.rank - b.rank || a.symbol.localeCompare(b.symbol) || a.level - b.level);
  return { found, barsOf, coverage, options: canonical, mode, prefixChecked: true };
}

/** Hash of the actual built public engine; never pretends local code is published. */
export async function engineIdentity() {
  const location = import.meta.resolve("@invinite-org/chartlang-runtime/structures");
  const runtimePackage = new URL("../../package.json", location);
  const pkg = JSON.parse(await readFile(runtimePackage, "utf8"));
  const artifacts = await Promise.all(["structures.js", "transition.js", "options.js", "snapshot.js", "decisions.js"]
    .map(name => readFile(new URL(name, location), "utf8")));
  const coreEntry = import.meta.resolve("@invinite-org/chartlang-core");
  const coreContract = await readFile(new URL("ta/support-resistance.js", coreEntry), "utf8");
  return { package: pkg.name, version: pkg.version, artifactHash: textDigest([...artifacts, coreContract].join("\n")),
    availability: "installed-artifact; version alone does not prove publication" };
}

export function structureDisplayPayload(snapshot, datasetId, listing, bars) {
  return { source: snapshot.source, datasetId, listing: { id: listing.listingId, symbol: listing.symbol },
    basis: snapshot.basis ?? snapshot.series.find(row => row.listingId === listing.listingId)?.basis,
    data: { sessions: bars.map(bar => ({ day: bar.day })) } };
}

const USAGE = "usage: pnpm structures --dataset <id> --rights <file> --out <dir> [--mode zones] [--zone-options <json>] [--scan-only]";
const STRUCTURE_OPTIONS = {
  dataset: { type: "string" }, rights: { type: "string" }, out: { type: "string" },
  symbols: { type: "string" }, top: { type: "string", default: "8" }, review: { type: "boolean" },
  "allow-paid-review": { type: "boolean" }, "scan-only": { type: "boolean" }, mode: { type: "string", default: "all" },
  "zone-options": { type: "string" }, preset: { type: "string", default: "default" }, approvals: { type: "string" }, "confirm-display": { type: "boolean" },
  audience: { type: "string", default: "private" }, channel: { type: "string", default: "local" },
  territory: { type: "string", default: "local" }, purpose: { type: "string", default: "structure-review" },
};

/** Parses and refuses a run before any dataset, rights file or renderer is touched. */
export function parseStructureArgs(args) {
  const { values } = parseArgs({ args, options: STRUCTURE_OPTIONS });
  if (!values.dataset || !values.rights || !values.out) fail(USAGE);
  if (values.preset !== "default") fail("unsupported-zone-preset: shared contract exposes default only; use explicit zone-options");
  if (values.review && !values["allow-paid-review"]) fail("paid-review-needs-explicit-allow-paid-review");
  if (values.review && values["scan-only"]) fail("scan-only-cannot-review-images");
  const top = Number(values.top);
  if (!Number.isSafeInteger(top) || top < 1 || top > 50) fail("invalid-structure-top");
  const wanted = values.symbols ? new Set(values.symbols.split(",").map(s => s.trim().toUpperCase())) : null;
  const use = { audience: values.audience, channel: values.channel, territory: values.territory,
    purpose: values.purpose, disclosures: ["still", "market-values", "code"] };
  return { values, top, wanted, use };
}

const templateHash = async () => textDigest(await readFile(new URL(`../${SOURCE_PATH}`, import.meta.url), "utf8"));

/** Engine, package closure and template identity, captured once and rechecked before the report. */
async function captureProvenance() {
  return { engine: await engineIdentity(), localPackageClosure: await installedScannerClosure(),
    template: { sourcePath: SOURCE_PATH, sourceHash: await templateHash() } };
}

async function assertProvenanceUnchanged({ engine, localPackageClosure, template }) {
  if (canonicalJson(await engineIdentity()) !== canonicalJson(engine)) fail("structure-engine-changed-during-run");
  if ((await installedScannerClosure()).closureHash !== localPackageClosure.closureHash) fail("structure-package-closure-changed-during-run");
  if (await templateHash() !== template.sourceHash) fail("structure-template-changed-during-run");
}

/** Reads the entitled snapshot and shortlists the strongest structures. */
async function scanPhase({ values, top, wanted }) {
  const snapshot = (await readDailyInput(values.dataset)).payload;
  const rights = await boundedJson(resolve(values.rights), 16_384);
  requirePrivateEntitlement(snapshot.source, rights);
  const explicitOptions = values["zone-options"] ? JSON.parse(values["zone-options"]) : undefined;
  const scan = scanStructures(snapshot, { mode: values.mode, options: explicitOptions, symbols: wanted });
  const unknownSymbols = wanted ? [...wanted].filter(symbol => !snapshot.selection.ranked.some(row => row.symbol === symbol)).sort() : [];
  const picked = shortlistStructures(scan.found, { top: wanted ? wanted.size : top, minScore: wanted ? 0 : MIN_SCORE });
  for (const row of picked) row.headline = headline(row.symbol, row);
  return { ...scan, snapshot, rights, explicitOptions, unknownSymbols, picked };
}

/** Renders one chart card, its code card and its sidecars into the staging folder. */
async function renderStructureCard({ out, row, bars, closeAt, logo, snapshot, template }) {
  const drawn = await drawStructure(bars.map(bar => ({ ...bar, closeAt: closeAt.get(bar.day) })), row);
  const source = drawn.source;
  if (textDigest(source) !== template.sourceHash) fail("structure-template-changed-during-run");
  if (row.kind === "zone" ? !drawn.zone : drawn.lines.length !== (row.kind === "channel" ? 2 : 1)) fail("structure-script-drew-nothing");
  // The picture must show what the rules found.
  if (row.kind === "zone" && Math.abs(drawn.zone.anchors[0].price - row.zone.top) > 1e-9) fail("structure-zone-differs-from-script");
  if (row.kind !== "zone" && Math.abs(drawn.lines[0].anchors[0].price - row.line.a.price) > 1e-9) fail("structure-line-differs-from-script");
  if (row.kind === "zone") shadedStartIndex(bars, row, drawn);
  row.headline = headline(row.symbol, row);
  const stem = `${snapshot.request.session}-${row.symbol.toLowerCase()}-structure`;
  row.file = `${stem}.png`;
  await screenshot(chartCard({ logo, symbol: row.symbol, structure: row, bars, drawn, attribution: `${snapshot.source.attribution} · ${snapshot.basis.prices}` }), join(out, row.file));
  const sourceLines = source.split("\n");
  const from = sourceLines.findIndex(line => line.includes("const start = {")) + 1;
  const through = sourceLines.findIndex(line => line.includes("if (selected === undefined) rectangle.remove()")) + 1;
  if (row.kind === "zone" && (from < 1 || through < from)) fail("structure-code-excerpt-missing");
  await screenshot(codeCard({ logo, source, sourcePath: SOURCE_PATH,
    title: row.kind === "zone" ? "CONFIRMATION GEOMETRY · EXACT EXCERPT" : "THE CODE THAT DRAWS IT",
    lineRange: row.kind === "zone" ? { from, through } : undefined }), join(out, `${stem}-code.png`));
  await writeFile(join(out, `${stem}.chart.ts`), source, { flag: "wx" });
  await writeFile(join(out, `${stem}-inputs.json`), `${JSON.stringify(inputsFor(row, bars.length - 1), null, 2)}\n`, { flag: "wx" });
  await writeFile(join(out, `${stem}-alt.txt`), `${altText(row, snapshot.request.session)}\n`, { flag: "wx" });
}

async function renderPhase({ out, picked, barsOf, snapshot, template, approve }) {
  const logo = `data:image/png;base64,${(await readFile(new URL("../public/chartlang-logo.png", import.meta.url))).toString("base64")}`;
  const closeAt = new Map(snapshot.calendar.sessions.map(row => [row.day, row.closeAt]));
  for (const row of picked) {
    await renderStructureCard({ out, row, bars: barsOf.get(row.symbol).bars, closeAt, logo, snapshot, template });
    row.display = approve(row);
  }
}

/** Paid, explicitly allowed model review; a rejected card is deleted, not left lying around. */
async function reviewPhase(out, picked) {
  if (!process.env.ANTHROPIC_API_KEY) fail("review needs ANTHROPIC_API_KEY in the environment");
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic();
  const verdicts = await Promise.all(picked.map(row => reviewCard(client, join(out, row.file), row).catch(error => ({ keep: false, clarity: 0, reason: `review failed: ${error.message}`, hook: "" }))));
  picked.forEach((row, k) => { row.review = verdicts[k]; });
  for (const row of picked) {
    if (!row.review.keep || row.review.clarity < MIN_CLARITY) { await rm(join(out, row.file), { force: true }); row.file = null; }
  }
}

export function buildStructureReport({ values, scan, provenance, kept }) {
  const { snapshot, rights, explicitOptions, unknownSymbols, picked, found, coverage, options: canonical, mode } = scan;
  return { schema: 1, datasetId: values.dataset, session: snapshot.request.session, asOf: snapshot.request.cutoff,
    source: snapshot.source, adjustment: snapshot.basis, snapshotStatus: snapshot.status,
    engine: provenance.engine, localPackageClosure: provenance.localPackageClosure, template: provenance.template,
    mode, preset: values.preset, explicitOverrides: explicitOptions ?? {}, options: canonical, rightsReceipt: digest(rights),
    expected: snapshot.selection.ranked.length, evaluated: coverage.evaluated.length, coverage, unknownSymbols,
    found: found.length, rendered: picked.filter(row => row.file !== undefined).length, kept: kept.length,
    prefixChecked: true, ranking: "frozen options; engine touch count/span plus market-cap rank; proximity <= one current Wilder ATR; not an enter/exit alert",
    structures: picked.map(row => ({ ...row, headline: headline(row.symbol, row) })) };
}

function printReport(report, picked) {
  console.log(`Structures for ${report.session}: ${report.found} found in ${report.evaluated} stocks, ${report.rendered} rendered, ${report.kept} kept`);
  for (const row of picked) {
    const verdict = row.review ? `  ${row.file ? "KEEP" : "DROP"} ${row.review.clarity}/10 ${row.review.reason}` : "";
    console.log(`  ${row.symbol.padEnd(6)} #${String(row.rank).padEnd(4)} ${row.headline}  (score ${row.score.toFixed(1)})${verdict}`);
    if (row.review?.hook && row.file) console.log(`         hook: ${row.review.hook}`);
  }
}

async function main(args) {
  const parsed = parseStructureArgs(args);
  const { values, use } = parsed;
  const provenance = await captureProvenance();
  const scan = await scanPhase(parsed);
  const { snapshot, rights, picked, barsOf } = scan;
  const approvals = values.approvals ? await boundedJson(resolve(values.approvals), 262_144) : [];
  const approve = row => {
    requirePrivateEntitlement(snapshot.source, rights);
    const { bars, listingId } = barsOf.get(row.symbol);
    if (snapshot.source.kind !== "real") fail("structure-real-export-required");
    const payload = structureDisplayPayload(snapshot, values.dataset, { listingId, symbol: row.symbol }, bars);
    return evaluateScopedDisplayRights(payload, use, { approvals, confirmed: values["confirm-display"] });
  };
  // Every scoped disclosure is checked before opening the renderer, not after a
  // private entitlement has already leaked into an unauthorized public image.
  if (!values["scan-only"]) for (const row of picked) row.display = approve(row);
  const destination = resolve(values.out);
  // Reserve a NEW destination, then keep every pixel pending until the final
  // rights/provenance recheck. No existing output can be overwritten.
  await mkdir(destination, { recursive: false });
  const out = await mkdtemp(join(dirname(destination), `.${basename(destination)}-staging-`));
  let finalized = false;
  try {
    if (!values["scan-only"]) await renderPhase({ out, picked, barsOf, snapshot, template: provenance.template, approve });
    if (values.review && picked.length) await reviewPhase(out, picked);
    const kept = picked.filter(row => row.file);
    requirePrivateEntitlement(snapshot.source, rights);
    for (const row of kept) row.display = approve(row);
    await assertProvenanceUnchanged(provenance);
    const report = buildStructureReport({ values, scan, provenance, kept });
    await writeFile(join(out, "structures.json"), `${JSON.stringify(report, null, 2)}\n`, { flag: "wx" });
    await rename(out, destination);
    finalized = true;
    printReport(report, picked);
  } finally {
    if (!finalized) {
      await rm(out, { recursive: true, force: true });
      // rmdir removes only our empty reservation, never somebody else's files.
      await rmdir(destination).catch(() => undefined);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(publicError(error)); process.exitCode = 1; });
}
