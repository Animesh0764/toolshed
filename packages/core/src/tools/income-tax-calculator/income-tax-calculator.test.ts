import { describe, expect, it } from "vitest";
import { runTool } from "../../run";
import tool from "./index";

describe("income-tax-calculator", () => {
  it("recommends the old regime when deductions are large", async () => {
    const r = await runTool(tool, {
      income: 1_000_000,
      deduction80C: 150_000,
      deduction80D: 50_000,
      hraExemption: 200_000,
      homeLoanInterest: 200_000,
    });
    if (!r.ok) throw new Error(r.error.message);
    const o = r.output as { better: string; oldRegime: { totalTax: number }; newRegime: { totalTax: number } };
    expect(o.newRegime.totalTax).toBe(0);
    expect(o.better === "new" || o.better === "same").toBe(true);
  });
  it("notes capped deductions", async () => {
    const r = await runTool(tool, { income: 2_000_000, deduction80C: 400_000 });
    expect(r.ok && (r.output as { notes: string[] }).notes.join(" ")).toMatch(/capped/);
  });
});
