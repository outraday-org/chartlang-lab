import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { compile } from "@invinite-org/chartlang-compiler";
import { fail } from "../src/daily-data.ts";
import { findSetups } from "../src/chart-setups.ts";
import { screenClose, screenHistory } from "../src/signal-evaluation.ts";
import { readDailyInput, requirePrivateEntitlement } from "./daily-input.mjs";
import { finalBars } from "./find-setups.mjs";
import { defaultChrome } from "./local-browser.mjs";
import { boundedJson, publicError } from "./local-records.mjs";
import { loopbackHost } from "./screen-host.mjs";

export const shown = 260;
export const size = { width: 1600, height: 900 };

export const money = value => `$${value.toFixed(2)}`;
export const date = (day, options = { month: "short", day: "numeric", year: "numeric" }) =>
  new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
export const escape = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function headline(symbol, setup) {
  const month = date(setup.levelDay, { month: "long" });
  return {
    "low-test": `$${symbol} is back at its ${month} low`,
    "high-test": `$${symbol} is back at its ${month} high`,
    breakout: `$${symbol} broke above its ${month} high`,
    breakdown: `$${symbol} closed below its ${month} low`,
    "range-breakout": `$${symbol} broke out of its 60-day range`,
    "range-breakdown": `$${symbol} fell out of its 60-day range`,
  }[setup.kind];
}

export async function drawLevel(rows, setup) {
  const sourcePath = `examples/templates/${setup.kind.startsWith("range-") ? "range" : "key"}-levels-v1.chart.ts`;
  const source = await readFile(new URL(`../${sourcePath}`, import.meta.url), "utf8");
  const { moduleSource, manifest } = await compile(source, { apiVersion: 1, sourcePath });
  const host = loopbackHost(() => ({ high: setup.side === "high" }));
  try {
    await host.load({ moduleSource, manifest });
    await host.push(screenHistory(rows.slice(0, -1)));
    const warmup = await host.drain();
    await host.push(screenClose(rows.at(-1)));
    const emissions = await host.drain();
    // `bar.point(-252)` has no timestamp until a year of bars exists.
    const early = item => item.code === "malformed-emission";
    if (warmup.diagnostics.some(item => !early(item)) || emissions.diagnostics.length) fail("setup-script-diagnostics");
    const state = kind => emissions.drawings.findLast(item => item.drawingKind === kind)?.state;
    return { source, sourcePath, line: state("horizontal-line"), zone: state("rectangle") };
  } finally { host.dispose(); }
}

export const page = (logo, body) => `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;width:${size.width}px;height:${size.height}px;overflow:hidden;background:#101411;color:#eef4ef;font-family:Inter,-apple-system,system-ui,sans-serif}
svg{display:block}text{font-family:Inter,-apple-system,system-ui,sans-serif}
</style><svg width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">
<image href="${logo}" x="56" y="30" width="230" height="60" preserveAspectRatio="xMinYMid meet"/>
${body}</svg>`;

function chartCard({ logo, symbol, setup, bars, line, zone }) {
  const view = bars.slice(-shown);
  const box = { left: 56, right: 1432, top: 232, bottom: 782 };
  const low = Math.min(...view.map(bar => bar.low), zone.anchors[1].price);
  const high = Math.max(...view.map(bar => bar.high));
  const pad = (high - low) * 0.05;
  const y = price => box.bottom - (price - low + pad) / (high - low + pad * 2) * (box.bottom - box.top);
  const step = (box.right - box.left) / view.length;
  const x = i => box.left + step * (i + 0.5);
  const parts = [];
  const raw = (high - low) / 5;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const tick = [1, 2, 2.5, 5, 10].map(n => n * unit).find(n => n >= raw);
  for (let price = Math.ceil(low / tick) * tick; price <= high; price += tick) {
    parts.push(`<line x1="${box.left}" x2="${box.right}" y1="${y(price)}" y2="${y(price)}" stroke="#253029"/>`,
      `<text x="1544" y="${y(price) + 8}" font-size="23" fill="#93a398" text-anchor="end">${money(price).replace(".00", "")}</text>`);
  }
  let month = "";
  view.forEach((bar, i) => {
    const label = bar.day.slice(0, 7);
    if (label !== month && Number(bar.day.slice(5, 7)) % 2 === 1 && i > 6) {
      parts.push(`<text x="${x(i)}" y="816" font-size="22" fill="#93a398" text-anchor="middle">${date(bar.day, { month: "short", year: "2-digit" })}</text>`);
    }
    month = label;
  });
  // The zone and the level come from the script's drawing output.
  const [top, bottom] = [zone.anchors[0].price, zone.anchors[1].price];
  parts.push(`<rect x="${box.left}" width="${box.right - box.left}" y="${y(top)}" height="${y(bottom) - y(top)}" fill="${zone.style.fill}" fill-opacity="${zone.style.fillAlpha}"/>`);
  view.forEach((bar, i) => {
    const color = bar.close >= bar.open ? "#3dbb78" : "#ee655c";
    parts.push(`<line x1="${x(i)}" x2="${x(i)}" y1="${y(bar.high)}" y2="${y(bar.low)}" stroke="${color}" stroke-width="1.5"/>`,
      `<rect x="${x(i) - step * 0.32}" width="${step * 0.64}" y="${y(Math.max(bar.open, bar.close))}" height="${Math.max(1.5, Math.abs(y(bar.open) - y(bar.close)))}" fill="${color}"/>`);
  });
  parts.push(`<line x1="${box.left}" x2="${box.right}" y1="${y(line.price)}" y2="${y(line.price)}" stroke="${line.style.color}" stroke-width="3"/>`);
  const circle = (i, price) => `<circle cx="${x(i)}" cy="${y(price)}" r="17" fill="none" stroke="#ffffff" stroke-width="2.5"/>`;
  const levelAt = view.findIndex(bar => bar.day === setup.levelDay);
  if (levelAt >= 0) parts.push(circle(levelAt, setup.level));
  parts.push(circle(view.length - 1, setup.side === "low" ? view.at(-1).low : view.at(-1).high));
  const tagY = y(line.price);
  parts.push(`<rect x="1456" y="${tagY - 20}" width="104" height="40" rx="6" fill="${line.style.color}"/>`,
    `<text x="1508" y="${tagY + 8}" font-size="23" font-weight="700" fill="#151515" text-anchor="middle">${money(line.price)}</text>`);
  if (levelAt >= 0) {
    const labelY = setup.side === "low" ? Math.min(box.bottom - 6, y(bottom) + 30) : Math.max(box.top + 20, y(top) - 14);
    parts.push(`<text x="${x(levelAt)}" y="${labelY}" font-size="24" font-weight="650" fill="#f6d77a" text-anchor="middle">${date(setup.levelDay, { month: "short", day: "numeric" })} ${setup.side}</text>`);
  }
  const detail = `${date(bars.at(-1).day)} close ${money(setup.close)} · Level ${money(setup.level)}`;
  return page(logo, `<text x="1544" y="69" font-size="25" fill="#a9b8ad" text-anchor="end">DAILY CHART</text>
<text x="56" y="158" font-size="58" font-weight="750" letter-spacing="-1.5" fill="#ffffff">${escape(headline(symbol, setup))}</text>
<text x="56" y="204" font-size="29" fill="#a9b8ad">${detail}</text>${parts.join("")}
<line x1="56" x2="1544" y1="838" y2="838" stroke="#2c3930"/>
<text x="56" y="874" font-size="24" fill="#a9b8ad">Level and zone drawn by a Chartlang script</text>
<text x="1544" y="874" font-size="24" font-weight="650" fill="#dbe5de" text-anchor="end">Not financial advice</text>`);
}

// Only the body of compute() is shown, large enough to read in a feed.
function computeBody(source) {
  const rows = source.split("\n");
  const from = rows.findIndex(row => row.trim().startsWith("compute("));
  const to = rows.findIndex((row, i) => i > from && row === "    },");
  if (from < 0 || to < 0) fail("setup-code-excerpt-not-found");
  return rows.slice(from + 1, to).map(row => row.slice(8));
}

export function codeCard({ logo, source, sourcePath, title = "THE CODE THAT DRAWS THE LEVEL", lineRange }) {
  const rows = lineRange ? source.split("\n").slice(lineRange.from - 1, lineRange.through).map(row => row.slice(8)) : computeBody(source);
  const lineHeight = Math.min(lineRange ? 60 : 44, Math.floor(660 / rows.length));
  const color = text => escape(text)
    .replace(/(")([^"]*)(")/g, '<tspan fill="#f6d77a">"$2"</tspan>')
    .replace(/\b(const)\b/g, '<tspan fill="#7fb2ff">$1</tspan>')
    .replace(/\b(draw\.[a-zA-Z]+|ta\.[a-zA-Z]+)/g, '<tspan fill="#7fe0a7">$1</tspan>');
  const fontSize = Math.min(Math.round(lineHeight * 0.72), Math.floor(1400 / (Math.max(...rows.map(row => row.length), 1) * 0.62)));
  const code = rows.map((row, i) => {
    const y = 178 + i * lineHeight;
    const body = row.trim().startsWith("//") ? `<tspan fill="#7f9085">${escape(row)}</tspan>` : color(row);
    return `<text x="86" y="${y}" xml:space="preserve" style="font-family:'SF Mono',Menlo,monospace" font-size="${fontSize}" fill="#e6eee8">${body}</text>`;
  }).join("");
  return page(logo, `<text x="1544" y="69" font-size="25" fill="#a9b8ad" text-anchor="end">${title}</text>
<rect x="56" y="118" width="1488" height="716" rx="16" fill="#171d19" stroke="#2c3930"/>${code}
<text x="56" y="874" font-size="24" fill="#a9b8ad">From ${sourcePath.split("/").at(-1)}${lineRange ? ` · exact lines ${lineRange.from}–${lineRange.through} · full source + resolved inputs attached` : ""}</text>`);
}

export async function screenshot(html, file) {
  const dir = await mkdtemp(join(tmpdir(), "setup-card-"));
  try {
    const input = join(dir, "card.html");
    await writeFile(input, html);
    await promisify(execFile)(defaultChrome, ["--headless", "--no-first-run", "--hide-scrollbars", "--force-device-scale-factor=1",
      `--window-size=${size.width},${size.height}`, `--user-data-dir=${join(dir, "profile")}`, `--screenshot=${file}`, `file://${input}`], { timeout: 30_000 });
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}

async function main(args) {
  const { values } = parseArgs({ args, options: { dataset: { type: "string" }, rights: { type: "string" }, symbol: { type: "string" }, kind: { type: "string" }, out: { type: "string" } } });
  if (!values.dataset || !values.rights || !values.symbol || !values.out) fail("usage: pnpm setup-card --dataset <id> --rights <file> --symbol <ticker> --out <dir> [--kind <setup>]");
  const snapshot = (await readDailyInput(values.dataset)).payload;
  requirePrivateEntitlement(snapshot.source, await boundedJson(resolve(values.rights), 16_384));
  const series = snapshot.series.find(row => row.listingId === values.symbol);
  const bars = series && finalBars(series, snapshot.request.session, snapshot.calendar.sessions);
  const setup = bars && findSetups(bars).find(row => !values.kind || row.kind === values.kind);
  if (!setup) fail("no-setup-for-symbol");
  const closeAt = new Map(snapshot.calendar.sessions.map(row => [row.day, row.closeAt]));
  const { source, sourcePath, line, zone } = await drawLevel(bars.map(bar => ({ ...bar, closeAt: closeAt.get(bar.day) })), setup);
  if (!line || !zone) fail("setup-script-drew-nothing");
  // The picture must show the level the scanner found.
  if (Math.abs(line.price - setup.level) > 1e-9) fail("setup-level-differs-from-script");
  const logo = `data:image/png;base64,${(await readFile(new URL("../public/chartlang-logo.png", import.meta.url))).toString("base64")}`;
  const out = resolve(values.out);
  await mkdir(out, { recursive: true });
  const files = { chart: join(out, `${values.symbol.toLowerCase()}-chart.png`), code: join(out, "chartlang-key-level-code.png") };
  await screenshot(chartCard({ logo, symbol: values.symbol, setup, bars, line, zone }), files.chart);
  await screenshot(codeCard({ logo, source, sourcePath }), files.code);
  console.log(JSON.stringify({ setup, files }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(publicError(error)); process.exitCode = 1; });
}
