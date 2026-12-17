import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normalizeSupportResistanceOptions } from "./chart-structure.ts";

// The template restates the contract's formation defaults as input literals (a
// chart input needs a literal default). Its bytes are hash-pinned by the agent
// analysis receipt, so it is not rewritten; this cell keeps the literals equal
// to the contract instead.
const TEMPLATE_PATH = new URL("../examples/templates/structure-v1.chart.ts", import.meta.url);
const MODE_BY_INPUT = ["atr", "percent"] as const;

function inputDefaults(source: string): Map<string, number> {
  const defaults = new Map<string, number>();
  for (const match of source.matchAll(/^\s*(\w+): input\.(?:int|float)\((-?[\d.]+)\b/gmu)) {
    defaults.set(match[1], Number(match[2]));
  }
  return defaults;
}

test("structure-v1 template input defaults equal normalizeSupportResistanceOptions() defaults", () => {
  const defaults = inputDefaults(readFileSync(TEMPLATE_PATH, "utf8"));
  const atr = normalizeSupportResistanceOptions();
  const percent = normalizeSupportResistanceOptions({ mode: "percent" });

  const mode = defaults.get("mode");
  assert.ok(mode !== undefined, "template declares a mode input");
  assert.equal(MODE_BY_INPUT[mode], atr.mode);

  const formationKeys = Object.keys(atr).filter((key) => key !== "mode" && key !== "toleranceAtr");
  assert.ok(formationKeys.length > 0);
  for (const key of formationKeys) {
    assert.equal(defaults.get(key), Reflect.get(atr, key), key);
  }
  assert.ok(atr.mode === "atr");
  assert.equal(defaults.get("toleranceAtr"), atr.toleranceAtr);
  assert.ok(percent.mode === "percent");
  assert.equal(defaults.get("tolerancePercent"), percent.tolerancePercent);
});
