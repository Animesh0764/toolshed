import { describe, expect, it } from "vitest";
import { runTool } from "../../run";
import tool, { emiFor } from "./index";

describe("emi-calculator", () => {
  it("the schedule repays the loan exactly", async () => {
    const r = await runTool(tool, { principal: 1_000_000, rate: 10, tenure: 5 });
    if (!r.ok) throw new Error(r.error.message);
    const o = r.output as { schedule: { principalPaid: number; closingBalance: number }[] };
    expect(o.schedule.at(-1)?.closingBalance).toBe(0);
    expect(Math.abs(o.schedule.reduce((n, y) => n + y.principalPaid, 0) - 1_000_000)).toBeLessThanOrEqual(5);
  });
  it("0% interest is principal ÷ months", () => expect(emiFor(120_000, 0, 12)).toBe(10_000));
  it("rejects tenure over 50 years", async () => {
    expect((await runTool(tool, { principal: 100, rate: 8, tenure: 51, tenureUnit: "years" })).ok).toBe(false);
  });
});
