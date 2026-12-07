import assert from "node:assert/strict";
import { test } from "node:test";
import { authorizeCase, evaluateDisplayRights } from "../scripts/case-permissions.mjs";
import { fixtureSnapshot } from "../scripts/daily-input.mjs";
import { digest } from "../scripts/local-records.mjs";
import { configsFor, scanDaily } from "../scripts/scan-daily.mjs";
import { createCurrentCase, extendSelectedCase, planForward } from "../scripts/select-scanner-case.mjs";
import { FIXTURE_DAY } from "./scanner-fixture.ts";
import { GOLDEN_TEMPLATE } from "./signal-catalog.ts";
import { isVerifiedFixtureCase, validateCase } from "./scanner-case.ts";

const pack = payload => ({ id: digest(payload), payload });
const snapshot = fixtureSnapshot();
const dataset = pack(snapshot);
const d = FIXTURE_DAY, h = "2026-04-24";
const decidedAt = "2026-04-22T21:15:00Z";
const reason = "Shows the first 20-session upside breakout in the evaluation window.";
const selected = (async () => {
  const scan = pack(await scanDaily(snapshot, d, configsFor([GOLDEN_TEMPLATE])));
  const options = { scan, dataset, signalId: scan.payload.hits[0].event.id, reason, decidedAt };
  return { scan, options, current: await createCurrentCase(options) };
})();

test("explicit dated hit binds exact accounting, rule, data and scan identity", async () => {
  const { current, options } = await selected;
  const p = current.payload;
  assert.equal(p.signal.id, options.signalId);
  assert.equal(p.data.bars.at(-1)?.day, d);
  assert.equal(p.data.sessions.at(-1)?.day, d);
  assert.equal(p.forwardData, null);
  assert.equal(p.simulation.baseline.pending?.signalId, p.signal.id);
  assert.equal(p.simulation.baseline.position, null);
  assert.equal(isVerifiedFixtureCase(p), true);
  assert.equal((await createCurrentCase(options)).id, current.id);
  await assert.rejects(createCurrentCase({ ...options, signalId: "missing" }), /case-hit-not-found/);
  await assert.rejects(createCurrentCase({ ...options, scan: pack({ ...options.scan.payload, asOf: "2026-04-22T00:00:00Z" }) }), /case-ledger-dataset-mismatch/);
  await assert.rejects(validateCase({ ...current, id: "f".repeat(64) }), /record-digest-mismatch/);
  await assert.rejects(validateCase(pack({ ...p, forwardData: {} })), /case-future-data-in-current/);
  const relabel = structuredClone(p);
  relabel.data.bars[5].close = 500;
  assert.equal(isVerifiedFixtureCase(relabel), false);
});

test("only a matching prior plan opens forward data; D accounting remains frozen", async () => {
  const { current } = await selected;
  const plan = await planForward(current, { through: h, calendar: snapshot.calendar, decidedAt });
  let loads = 0;
  const loadForwardDataset = async () => { loads++; return pack(fixtureSnapshot(h)); };
  const forged = pack({ ...plan.payload, reason: "different" });
  await assert.rejects(extendSelectedCase(current, forged, { loadForwardDataset }), /forward-selection-baseline-mismatch/);
  assert.equal(loads, 0);
  const next = await extendSelectedCase(current, plan, { loadForwardDataset });
  assert.equal(loads, 1);
  assert.equal(next.payload.selection.ref, plan.id);
  assert.deepEqual(next.payload.forwardData.bars.map(b => b.day), ["2026-04-23", h]);
  assert.deepEqual(next.payload.simulation.baseline, current.payload.simulation.baseline);
  assert.equal(next.payload.simulation.forward.orders[0].fill.day, "2026-04-23");
  await assert.rejects(extendSelectedCase(current, plan, { loadForwardDataset: async () => dataset }), /forward-dataset-mismatch/);
});

test("synthetic export needs no rights grant; private, expired, wrong-scope and partial-public fail closed", async () => {
  const { current } = await selected;
  const use = { audience: "public", channel: "example-site", territory: "US", purpose: "editorial", disclosures: ["still", "market-values"] };
  assert.deepEqual(await authorizeCase(current, use), { kind: "verified-fixture", references: [] });
  const p = current.payload;
  assert.throws(() => evaluateDisplayRights({ ...p, scanStatus: "partial" }, use), /partial-case-not-public/);
  assert.throws(() => evaluateDisplayRights({ ...p, source: { ...p.source, dataset: "other-data" } }, use), /unverified-synthetic-provenance/);
  const real = { ...p, source: { ...p.source, kind: "real" } };
  const approval = { schema: 1, go: true, provider: real.source.provider, dataset: real.source.dataset, revision: real.source.revision,
    datasetId: p.datasetId, listingId: p.listing.id, ticker: p.listing.symbol, from: p.data.sessions[0].day, through: d, adjustment: p.basis.policy,
    channel: use.channel, territory: use.territory, purpose: use.purpose, audience: "public", attribution: p.source.attribution,
    basis: "test approval", reference: "local private approval", validFrom: "2026-01-01T00:00:00Z", validUntil: "2027-01-01T00:00:00Z", disclosures: use.disclosures };
  const now = Date.parse("2026-12-01T00:00:00Z");
  const good = { approvals: [approval], confirmed: true, now };
  assert.throws(() => evaluateDisplayRights(real, use), /operator-display-confirmation-required/);
  assert.throws(() => evaluateDisplayRights(real, use, { ...good, approvals: [] }), /real-display-approval-required/);
  for (const drift of [{ audience: "private" }, { revision: "different" }, { territory: "other" }, { disclosures: ["still"] }, { go: false }, { validUntil: "2026-12-01T00:00:00Z" }]) {
    assert.throws(() => evaluateDisplayRights(real, use, { ...good, approvals: [{ ...approval, ...drift }] }), /real-display-scope-not-approved/);
  }
  assert.equal(evaluateDisplayRights(real, use, good).kind, "licensed-scope");
});
