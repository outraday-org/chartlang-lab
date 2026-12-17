import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { findSetups, SETUP_REQUIRED_BARS } from "../src/chart-setups.ts";
import { fail } from "../src/daily-data.ts";
import { readDailyInput, requirePrivateEntitlement } from "./daily-input.mjs";
import { boundedJson, publicError } from "./local-records.mjs";

// Only an unbroken run of final bars up to the snapshot session is comparable.
export function finalBars(series, session, sessions) {
  const days = sessions.map(row => row.day).filter(day => day <= session);
  const bars = series.bars.filter(bar => bar.state === "final" && bar.day <= session);
  if (bars.at(-1)?.day !== session) return null;
  let start = bars.length - 1;
  let cursor = days.lastIndexOf(session);
  while (start > 0 && bars[start - 1].day === days[cursor - 1]) { start -= 1; cursor -= 1; }
  return bars.slice(start);
}

export function shortlist(snapshot) {
  const session = snapshot.request.session;
  const bySymbol = new Map(snapshot.series.map(row => [row.listingId, row]));
  const found = [];
  let evaluated = 0;
  for (const listing of snapshot.selection.ranked) {
    const series = bySymbol.get(listing.listingId);
    const bars = series && finalBars(series, session, snapshot.calendar.sessions);
    if (!bars || bars.length < SETUP_REQUIRED_BARS) continue;
    evaluated += 1;
    for (const setup of findSetups(bars)) found.push({ symbol: listing.symbol, rank: listing.rank, ...setup });
  }
  return { session, expected: snapshot.selection.ranked.length, evaluated, setups: found.sort((a, b) => a.rank - b.rank) };
}

async function main(args) {
  const { values } = parseArgs({ args, options: { dataset: { type: "string" }, rights: { type: "string" }, limit: { type: "string", default: "6" }, json: { type: "boolean" } } });
  if (!values.dataset || !values.rights) fail("usage: pnpm setups --dataset <id> --rights <file> [--limit n] [--json]");
  const snapshot = (await readDailyInput(values.dataset)).payload;
  requirePrivateEntitlement(snapshot.source, await boundedJson(resolve(values.rights), 16_384));
  const result = shortlist(snapshot);
  if (values.json) return console.log(JSON.stringify(result));
  console.log(`Chart setups for ${result.session}: ${result.setups.length} in ${result.evaluated} of ${result.expected} stocks`);
  for (const kind of ["low-test", "high-test", "breakout", "breakdown", "range-breakout", "range-breakdown"]) {
    const rows = result.setups.filter(row => row.kind === kind);
    console.log(`\n${kind} (${rows.length})`);
    for (const row of rows.slice(0, Number(values.limit))) {
      console.log(`  ${row.symbol.padEnd(6)} #${String(row.rank).padEnd(4)} close ${row.close.toFixed(2).padStart(9)}  level ${row.level.toFixed(2).padStart(9)} from ${row.levelDay} (${row.age} sessions)  ${row.distanceAtr.toFixed(2)} ATR  swing ${(row.swing * 100).toFixed(0)}%  rvol ${row.rvol?.toFixed(2) ?? "-"}`);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(publicError(error)); process.exitCode = 1; });
}
