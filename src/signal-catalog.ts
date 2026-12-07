import { canonicalJson, fail } from "./daily-data.ts";

export const SCREEN_SOURCE = "examples/templates/daily-screens-v1.chart.ts";
export const SCREEN_ARTIFACT = Object.freeze({ sourceHash: "a4a959a93724597cc2e2a4e5773bb67c3dcacb1d5f3ee3b3c2a74c7f63401eb5",
  moduleHash: "41c32fe90796284481b78525da690d41801436031a2b330318863ea7e42212ac",
  compiler: "1.16.1", core: "1.15.0", runtime: "1.15.0", host: "1.7.1", apiVersion: 1 });
export type Direction = "up" | "down";

const families = [
  { id: "channel-20", label: "20-session", family: 1, length: 20, slow: 50, coverage: 22 },
  { id: "channel-55", label: "55-session", family: 1, length: 55, slow: 50, coverage: 57 },
  { id: "sma-20-50", label: "20/50 SMA cross", family: 2, length: 20, slow: 50, coverage: 51 },
  { id: "sma-50-200", label: "50/200 SMA cross", family: 2, length: 50, slow: 200, coverage: 201 },
  { id: "gap", label: "2% gap continuation", family: 3, length: 20, slow: 50, coverage: 2 },
] as const;

export const CATALOG = Object.freeze(families.flatMap(({ id, label, family, length, slow, coverage }) => (["up", "down"] as const).map(direction =>
  Object.freeze({ id: `${id}-${direction}`, version: 1 as const, family, length, slow, coverage, direction,
    label: family === 1 ? `${label} ${direction === "up" ? "upside breakout" : "downside breakdown"}` : `${label} ${direction}` }))));
export const GOLDEN_TEMPLATE = "channel-20-up";

export function resolveConfig(templateId: string, rvol = false) {
  const template = CATALOG.find(entry => entry.id === templateId);
  if (!template || typeof rvol !== "boolean") fail("unknown-template-or-modifier");
  const inputs = { family: template.family, length: template.length, slow: template.slow, down: template.direction === "down", useRvol: rvol };
  return { template, rvol, inputs, key: `${template.id}@${template.version}${rvol ? "+rvol20-v1" : ""}`, artifact: SCREEN_ARTIFACT };
}
export type ScreenConfig = ReturnType<typeof resolveConfig>;

export function checkedConfig(value: unknown): ScreenConfig {
  const received = value as ScreenConfig | null;
  if (!received?.template?.id || typeof received.rvol !== "boolean") fail("invalid-screen-config");
  const expected = resolveConfig(received.template.id, received.rvol);
  if (canonicalJson(received) !== canonicalJson(expected)) fail("screen-config-drift");
  return expected;
}

export async function hashText(value: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), b => b.toString(16).padStart(2, "0")).join("");
}
export const configDigest = (config: ScreenConfig) => hashText(canonicalJson(checkedConfig(config)));
export const requiredBars = (config: ScreenConfig) => Math.max(config.template.coverage, config.rvol ? 21 : 0);
export const ruleOverlay = (config: ScreenConfig) => config.template.family === 2 ? ["Rule level", "Fast SMA"] : ["Rule level"];
