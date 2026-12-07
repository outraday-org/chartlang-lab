import { fail } from "./daily-data.ts";
import { hashText, SCREEN_SOURCE, type ScreenConfig } from "./signal-catalog.ts";

export const sourceFile = SCREEN_SOURCE.split("/").at(-1)!;
export type SourceExcerpt = { from: number; through: number; lines: string[] };

/** These are excerpts of the pinned v1 file, not reconstructed explanations. */
export async function selectedSource(config: ScreenConfig, source: string): Promise<SourceExcerpt[]> {
  if (typeof source !== "string" || source.length > 32_000 || await hashText(source) !== config.artifact.sourceHash) fail("capture-source-hash-mismatch");
  const ranges = config.template.family === 1 ? [[46, 50]] : config.template.family === 2 ? [[19, 27], [51, 57]] : [[4, 15], [58, 67]];
  if (config.rvol) ranges.push([68, 70]);
  ranges.push([73, 78]);
  const lines = source.split("\n");
  return ranges.map(([from, through]) => ({ from, through, lines: lines.slice(from - 1, through) }));
}
