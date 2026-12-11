import { byteOrder, exchangeDay, fail, type Calendar, type DailySnapshot } from "./daily-data.ts";
import { checkedConfig, requiredBars, type ScreenConfig } from "./signal-catalog.ts";
import { isFinal, screenRow, screenScanRows, type ScreenRow, type ScreenStep } from "./signal-evaluation.ts";

type Reason = "missing-d" | "provisional-d" | "lookback" | "volume-unavailable" | "engine-failure" | "unresolved-universe";
type Outcome = "hit" | "no-hit" | Exclude<Reason, "unresolved-universe">;
export type ScanLedger = Awaited<ReturnType<typeof scanSnapshot>>;
export type EvaluateLatest = (listingId: string, config: ScreenConfig, rows: ScreenRow[]) => Promise<ScreenStep>;

export async function scanSnapshot(snapshot: DailySnapshot, datasetId: string, session: string, configs: readonly ScreenConfig[], evaluate: EvaluateLatest) {
  if (snapshot.request.session !== session) fail("dataset-session-mismatch");
  const chosen = Array.from(new Map(configs.map(raw => { const c = checkedConfig(raw); return [c.key, c]; })).values())
    .sort((a, b) => byteOrder(a.key, b.key));
  if (!chosen.length) fail("empty-scan-config");
  const { ranked, expected, scope, issues } = snapshot.selection;
  const hits = [];
  const summary = [];
  const perConfig = chosen.map(config => ({ key: config.key, expected, evaluated: 0, hits: 0,
    reasons: { "missing-d": 0, "provisional-d": 0, lookback: 0, "volume-unavailable": 0, "engine-failure": 0, "unresolved-universe": expected - ranked.length } as Record<Reason, number> }));
  const byListing = new Map(snapshot.series.map(series => [series.listingId, series.bars]));
  const calendar = new Map(snapshot.calendar.sessions.map(s => [s.day, s]));
  const sessions = snapshot.calendar.sessions.filter(s => s.day >= snapshot.request.from && s.day <= session);
  let confirmed = 0, provisional = 0, missing = 0;
  for (const listing of [...ranked].sort((a, b) => a.rank - b.rank || byteOrder(a.listingId, b.listingId))) {
    const slots = new Map(byListing.get(listing.listingId)?.map(row => [row.day, row]));
    const latest = slots.get(session);
    const d = latest?.state ?? "missing";
    if (d === "final") confirmed++;
    else if (d === "provisional") provisional++;
    else missing++;
    const suffix: ScreenRow[] = [];
    if (d === "final") for (let i = sessions.length - 1; i >= 0; i--) {
      const slot = slots.get(sessions[i].day);
      if (!slot || !isFinal(slot)) break;
      suffix.push(screenRow(slot, calendar.get(slot.day)!));
    }
    suffix.reverse();
    const outcomes: { key: string; state: Outcome }[] = [];
    for (const [i, config] of chosen.entries()) {
      const coverage = perConfig[i];
      let state: Outcome;
      const feedRows = screenScanRows(config);
      // Stateless legacy rules can still run with fewer than 21 bars if RVOL is off.
      const minRows = config.template.family === 5 ? feedRows : requiredBars(config);
      if (d !== "final") state = d === "missing" ? "missing-d" : "provisional-d";
      else if (suffix.length < minRows) state = "lookback";
      else {
        try {
          const step = await evaluate(listing.listingId, config, suffix.slice(-feedRows));
          if (step.day !== session) fail("scan-emission-session-mismatch");
          const hit = step.events.find(e => e.hit);
          if (step.eligibility === "eligible") {
            state = hit ? "hit" : "no-hit";
            if (hit) hits.push({ rank: listing.rank, symbol: listing.symbol, event: hit, key: config.key });
          } else state = step.eligibility;
        } catch { state = "engine-failure"; }
      }
      if (state === "hit" || state === "no-hit") coverage.evaluated++;
      else coverage.reasons[state]++;
      if (state === "hit") coverage.hits++;
      outcomes.push({ key: config.key, state });
    }
    summary.push({ listingId: listing.listingId, symbol: listing.symbol, rank: listing.rank, sessionStatus: d, outcomes });
  }
  const evaluated = perConfig.reduce((n, c) => n + c.evaluated, 0);
  const failures = perConfig.reduce((n, c) => n + c.reasons["engine-failure"], 0);
  const status = !evaluated && failures ? "failed" : !issues.length && expected > 0 && evaluated === expected * chosen.length ? "complete" : "partial";
  return { schema: 1 as const, rankPolicy: "universe-config-listing-v1", datasetId, session, asOf: snapshot.request.cutoff,
    universeEffective: snapshot.universe.effectiveSession, universeRevision: snapshot.universe.revision, calendarRevision: snapshot.calendar.revision,
    source: snapshot.source, basis: snapshot.basis, scope, status, configs: chosen, hits, listings: summary,
    coverage: { sessions: { expected, selected: ranked.length, confirmed, provisional, missing, unresolved: expected - ranked.length, issues }, configs: perConfig } };
}

const MINUTE = 60_000;
export function scheduleWindow(calendar: Calendar, now: number) {
  const day = exchangeDay(now);
  if (day < calendar.from || day > calendar.through || Date.parse(calendar.availableAt) > now) return { status: "failed", day, reason: "calendar-unavailable" } as const;
  const session = calendar.sessions.find(s => s.day === day);
  if (!session) return { status: "not-a-session", day, reason: "closed-calendar-day" } as const;
  const close = Date.parse(session.closeAt);
  const first = close + 30 * MINUTE;
  const deadline = close + 120 * MINUTE;
  if (now < first || now >= deadline) return { status: "not-ready", day, reason: now < close ? "before-close" : now < first ? "provider-delay" : "deadline-lapsed" } as const;
  return { status: "ready", day, deadline } as const;
}

type Feed = (day: string, remainingMs: number) => Promise<DailySnapshot | null>;
export async function pollClosingInput(calendar: Calendar, clock: { now(): number; wait(ms: number): Promise<void> }, feed: Feed, interval = 5 * MINUTE) {
  if (!(interval > 0)) fail("invalid-poll-interval");
  const window = scheduleWindow(calendar, clock.now());
  if (window.status !== "ready") return window;
  let partial: DailySnapshot | null = null;
  while (clock.now() < window.deadline) {
    const snapshot = await feed(window.day, window.deadline - clock.now());
    const now = clock.now();
    if (now >= window.deadline) break;
    if (snapshot) {
      if (snapshot.request.session !== window.day || snapshot.request.mode !== "live" ||
        snapshot.calendar.revision !== calendar.revision ||
        snapshot.calendar.sessions.find(s => s.day === window.day)?.closeAt !== calendar.sessions.find(s => s.day === window.day)?.closeAt) fail("scheduler-feed-session-mismatch");
      if (Date.parse(snapshot.request.cutoff) <= now) {
        const finalized = snapshot.series.filter(s => s.bars.at(-1)?.state === "final").length;
        if (finalized > 0) {
          if (finalized === snapshot.series.length) return { status: "ready", day: window.day, snapshot } as const;
          partial = snapshot;
        }
      }
    }
    await clock.wait(Math.min(interval, window.deadline - now));
  }
  if (partial) return { status: "ready", day: window.day, snapshot: partial, reason: "provider-deadline-partial" } as const;
  return { status: "not-ready", day: window.day, reason: "provider-deadline" } as const;
}
