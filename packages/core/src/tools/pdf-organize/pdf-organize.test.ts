import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { SAMPLE_PDF_REPORT } from "../../lib/pdf-samples";
import { runTool } from "../../run";
import tool from "./index";

type Out = { order: number[]; removed: number[]; pageCount: number };
const run = (input: Record<string, unknown>) => runTool(tool, { file: SAMPLE_PDF_REPORT, ...input }, createFixedContext());

describe("pdf-organize", () => {
  it("duplicates pages", async () => {
    const r = await run({ order: "1-last, 1" });
    expect(r.ok && (r.output as Out).order).toEqual([1, 2, 3, 1]);
  });

  it("applies remove after order and reports dropped pages", async () => {
    const r = await run({ order: "3, 2", remove: "2" });
    expect(r.ok && (r.output as Out)).toMatchObject({ order: [3], removed: [1, 2], pageCount: 1 });
  });

  it("refuses to remove every page", async () => {
    const r = await run({ remove: "all" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });
});
