import { describe, expect, it } from "vitest";
import { runTool } from "../../run";
import tool from "./index";

const run = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as {
    annualInHand: number;
    incomeTax: number;
    employeePf: number;
    grossSalary: number;
    breakdown: { item: string; yearly: number }[];
  };
};

describe("salary-calculator", () => {
  it("in-hand = gross − employee PF − PT − tax", async () => {
    const o = await run({ ctc: 3_000_000, pf: "12-percent-of-basic", professionalTax: 2500 });
    expect(o.annualInHand).toBe(Math.round(o.grossSalary - o.employeePf - 2500 - o.incomeTax));
  });
  it("capped PF is ₹21,600 a year", async () => {
    expect((await run({ ctc: 2_000_000 })).employeePf).toBe(21_600);
  });
  it("old regime counts employee PF toward 80C", async () => {
    const n = await run({ ctc: 1_800_000, regime: "old", pf: "12-percent-of-basic" });
    const m = await run({ ctc: 1_800_000, regime: "old", pf: "none" });
    expect(n.incomeTax).toBeLessThan(m.incomeTax);
  });
});
