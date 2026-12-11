import { describe, expect, it } from "vitest";
import { runTool } from "../../run";
import tool from "./index";

const run = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { base: number; gst: number; total: number; cgst: number; sgst: number; igst: number; warnings: string[] };
};

describe("gst-calculator", () => {
  it("add and remove are inverses", async () => {
    const a = await run({ amount: 2499, rate: 5, mode: "add" });
    const b = await run({ amount: a.total, rate: 5, mode: "remove" });
    expect(b.base).toBeCloseTo(2499, 2);
  });
  it("CGST + SGST always add up to GST, even with an odd paisa", async () => {
    const o = await run({ amount: 99.99, rate: 18 });
    expect(Math.round((o.cgst + o.sgst) * 100)).toBe(Math.round(o.gst * 100));
  });
  it("warns about pre-GST-2.0 slabs", async () => {
    expect((await run({ amount: 100, rate: 28 })).warnings.join(" ")).toMatch(/22 September 2025/);
    expect((await run({ amount: 100, rate: 18 })).warnings).toEqual([]);
  });
});
