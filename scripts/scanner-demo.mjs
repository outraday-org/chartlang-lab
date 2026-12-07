import { fixtureSnapshot } from "./daily-input.mjs";
import { digest } from "./local-records.mjs";
import { configsFor, scanDaily } from "./scan-daily.mjs";
import { createCurrentCase } from "./select-scanner-case.mjs";
import { FIXTURE_DAY } from "../src/scanner-fixture.ts";

// Only the checked-in fictional source can reach the default browser bundle.
export async function buildScannerDemo(compiled) {
  const snapshot = fixtureSnapshot();
  const dataset = { id: digest(snapshot), payload: snapshot };
  const ledger = await scanDaily(snapshot, FIXTURE_DAY, configsFor(), { compiled });
  const scan = { id: digest(ledger), payload: ledger };
  const cases = await Promise.all(ledger.hits.map(({ event }) => createCurrentCase({ scan, dataset, signalId: event.id,
    reason: "Synthetic example for comparing the confirmed rule with its replay.", decidedAt: ledger.asOf, compiled })));
  return { schema: 1, scan, cases };
}
