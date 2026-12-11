// Daily chart structure, end to end: find zones, trendlines and channels the
// last close is testing or breaking, keep the strongest few, render each chart
// with the drawing a Chartlang script emits, then (with --review) let a model
// look at every rendered card and delete the ones a person would not post.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { compile } from "@invinite-org/chartlang-compiler";
import { fail } from "../src/daily-data.ts";
import { findStructures } from "../src/chart-structure.ts";
import { screenClose, screenHistory } from "../src/signal-evaluation.ts";
import { readDailyInput, requirePrivateEntitlement } from "./daily-input.mjs";
import { finalBars } from "./find-setups.mjs";
import { boundedJson, publicError } from "./local-records.mjs";
import { codeCard, date, escape, money, page, screenshot, shown } from "./render-setup.mjs";
import { loopbackHost } from "./screen-host.mjs";

const SOURCE_PATH = "examples/templates/structure-v1.chart.ts";
/** Below this the structure is too weak to be worth a picture. */
export const MIN_SCORE = 10;
/** Model verdicts below this delete the card. */
export const MIN_CLARITY = 7;

const months = span => Math.max(1, Math.round(span / 21));
const ordinal = n => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/** Card headline in the strategy's hook voice; every number in it is counted from the bars. */
export function headline(symbol, s) {
  const n = s.touches.length;
  const m = months(s.span);
  const t = `$${symbol}`;
  if (s.kind === "zone") {
    // "Held" only when no close ever went through the zone.
    const held = !s.crossings;
    if (s.side === "support") {
      if (s.event === "break") return held ? `${t}: a floor that held ${n} times just broke` : `${t} just lost a level it bounced from ${n} times`;
      return held ? `${t} is back at a floor that held ${n} times` : `${t} is back at a level it bounced from ${n} times`;
    }
    return s.event === "break" ? `${t} just broke a ceiling it hit ${n} times` : `${t}: ${ordinal(n + 1)} try at this ceiling`;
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
    return { shape: 0, fromAgo: last - structure.touches[0].i, top: structure.zone.top, bottom: structure.zone.bottom, aAgo: 1, aPrice: 0, bAgo: 1, bPrice: 0, offset: 0 };
  }
  const { a, b } = structure.line;
  return {
    shape: structure.kind === "channel" ? 2 : 1, fromAgo: 1, top: 0, bottom: 0,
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
    if (warmup.diagnostics.some(item => !early(item)) || emissions.diagnostics.length) fail("structure-script-diagnostics");
    const states = kind => emissions.drawings.filter(item => item.drawingKind === kind).map(item => item.state);
    const zone = states("rectangle").at(-1);
    const lines = [...new Map(emissions.drawings.filter(d => d.drawingKind === "line").map(d => [d.id ?? d.slotId ?? JSON.stringify(d.state.style), d.state])).values()];
    return { source, zone, lines };
  } finally { host.dispose(); }
}

function chartCard({ logo, symbol, structure, bars, drawn }) {
  const view = bars.slice(-shown);
  const offset = bars.length - view.length;
  const last = bars.length - 1;
  const box = { left: 56, right: 1432, top: 232, bottom: 782 };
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
    const from = Math.max(offset, structure.touches[0].i);
    parts.push(`<rect x="${x(from) - step / 2}" width="${box.right - x(from) + step / 2}" y="${y(top)}" height="${y(bottom) - y(top)}" fill="${drawn.zone.style.fill}" fill-opacity="${drawn.zone.style.fillAlpha}" stroke="${drawn.zone.style.fill}" stroke-opacity="0.55"/>`);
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
  const detail = `${date(bars.at(-1).day)} close ${money(structure.close)} · ${what}`;
  return page(logo, `<text x="1544" y="69" font-size="25" fill="#a9b8ad" text-anchor="end">DAILY CHART</text>
<text x="56" y="158" font-size="58" font-weight="750" letter-spacing="-1.5" fill="#ffffff">${escape(headline(symbol, structure))}</text>
<text x="56" y="204" font-size="29" fill="#a9b8ad">${escape(detail)}</text>${parts.join("")}
<line x1="56" x2="1544" y1="838" y2="838" stroke="#2c3930"/>
<text x="56" y="874" font-size="24" fill="#a9b8ad">Swing points found by fixed rules · drawn by a Chartlang script</text>
<text x="1544" y="874" font-size="24" font-weight="650" fill="#dbe5de" text-anchor="end">Not financial advice</text>`);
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

async function main(args) {
  const { values } = parseArgs({ args, options: {
    dataset: { type: "string" }, rights: { type: "string" }, out: { type: "string" },
    symbols: { type: "string" }, top: { type: "string", default: "8" }, review: { type: "boolean" },
  } });
  if (!values.dataset || !values.rights || !values.out) fail("usage: pnpm structures --dataset <id> --rights <file> --out <dir> [--symbols A,B] [--top n] [--review]");
  const snapshot = (await readDailyInput(values.dataset)).payload;
  requirePrivateEntitlement(snapshot.source, await boundedJson(resolve(values.rights), 16_384));
  const wanted = values.symbols ? new Set(values.symbols.split(",").map(s => s.trim().toUpperCase())) : null;
  const bySymbol = new Map(snapshot.series.map(row => [row.listingId, row]));
  const found = [];
  const barsOf = new Map();
  for (const listing of snapshot.selection.ranked) {
    if (wanted && !wanted.has(listing.symbol)) continue;
    const series = bySymbol.get(listing.listingId);
    const bars = series && finalBars(series, snapshot.request.session, snapshot.calendar.sessions);
    if (!bars) continue;
    barsOf.set(listing.symbol, { bars, listingId: listing.listingId });
    for (const structure of findStructures(bars)) found.push({ symbol: listing.symbol, rank: listing.rank, ...structure });
  }
  // A named list asks for every stock in it; the universe asks for the strongest.
  const picked = shortlistStructures(found, { top: wanted ? wanted.size : Number(values.top), minScore: wanted ? 0 : MIN_SCORE });
  const out = resolve(values.out);
  await mkdir(out, { recursive: true });
  const logo = `data:image/png;base64,${(await readFile(new URL("../public/chartlang-logo.png", import.meta.url))).toString("base64")}`;
  const closeAt = new Map(snapshot.calendar.sessions.map(row => [row.day, row.closeAt]));
  let source = "";
  for (const row of picked) {
    const { bars } = barsOf.get(row.symbol);
    const drawn = await drawStructure(bars.map(bar => ({ ...bar, closeAt: closeAt.get(bar.day) })), row);
    source = drawn.source;
    if (row.kind === "zone" ? !drawn.zone : drawn.lines.length !== (row.kind === "channel" ? 2 : 1)) fail("structure-script-drew-nothing");
    // The picture must show what the rules found.
    if (row.kind === "zone" && Math.abs(drawn.zone.anchors[0].price - row.zone.top) > 1e-9) fail("structure-zone-differs-from-script");
    if (row.kind !== "zone" && Math.abs(drawn.lines[0].anchors[0].price - row.line.a.price) > 1e-9) fail("structure-line-differs-from-script");
    row.headline = headline(row.symbol, row);
    row.file = join(out, `${row.symbol.toLowerCase()}-structure.png`);
    await screenshot(chartCard({ logo, symbol: row.symbol, structure: row, bars, drawn }), row.file);
  }
  if (source) await screenshot(codeCard({ logo, source, sourcePath: SOURCE_PATH, title: "THE CODE THAT DRAWS IT" }), join(out, "chartlang-structure-code.png"));

  if (values.review && picked.length) {
    if (!process.env.ANTHROPIC_API_KEY) fail("review needs ANTHROPIC_API_KEY in the environment");
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic();
    const verdicts = await Promise.all(picked.map(row => reviewCard(client, row.file, row).catch(error => ({ keep: false, clarity: 0, reason: `review failed: ${error.message}`, hook: "" }))));
    picked.forEach((row, k) => { row.review = verdicts[k]; });
    // Cleanup: a card the review rejects is deleted, not left lying around.
    for (const row of picked) {
      if (!row.review.keep || row.review.clarity < MIN_CLARITY) { await rm(row.file, { force: true }); row.file = null; }
    }
  }
  const kept = picked.filter(row => row.file);
  const report = { session: snapshot.request.session, evaluated: barsOf.size, found: found.length, rendered: picked.length, kept: kept.length,
    structures: picked.map(({ touches, ...row }) => ({ ...row, touches: touches.map(t => t.day) })) };
  await writeFile(join(out, "structures.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Structures for ${report.session}: ${report.found} found in ${report.evaluated} stocks, ${report.rendered} rendered, ${report.kept} kept`);
  for (const row of picked) {
    const verdict = row.review ? `  ${row.file ? "KEEP" : "DROP"} ${row.review.clarity}/10 ${row.review.reason}` : "";
    console.log(`  ${row.symbol.padEnd(6)} #${String(row.rank).padEnd(4)} ${row.headline}  (score ${row.score.toFixed(1)})${verdict}`);
    if (row.review?.hook && row.file) console.log(`         hook: ${row.review.hook}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(publicError(error)); process.exitCode = 1; });
}
