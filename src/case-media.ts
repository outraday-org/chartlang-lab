import { fail } from "./daily-data.ts";
import { hashText, screenSource, type ScreenConfig } from "./signal-catalog.ts";

export const sourceFile = (config: ScreenConfig) => screenSource(config).split("/").at(-1)!;
export type SourceExcerpt = { from: number; through: number; lines: string[] };

/** These are excerpts of the pinned v1 file, not reconstructed explanations. */
export async function selectedSource(config: ScreenConfig, source: string): Promise<SourceExcerpt[]> {
  if (typeof source !== "string" || source.length > 32_000 || await hashText(source) !== config.artifact.sourceHash) fail("capture-source-hash-mismatch");
  const lines = source.split("\n");
  if (config.template.family === 5) return [{ from: 10, through: 15, lines: lines.slice(9, 15) }, { from: 22, through: 26, lines: lines.slice(21, 26) }];
  if (config.template.family === 4) return [{ from: 30, through: 38, lines: lines.slice(29, 38) }];
  const ranges = config.template.family === 1 ? [[46, 50]] : config.template.family === 2 ? [[19, 27], [51, 57]] : [[4, 15], [58, 67]];
  if (config.rvol) ranges.push([68, 70]);
  ranges.push([73, 78]);
  return ranges.map(([from, through]) => ({ from, through, lines: lines.slice(from - 1, through) }));
}
