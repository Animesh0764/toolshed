import { describe, expect, it } from "vitest";
import { computeTax } from "./india-tax";

const t = (regime: "new" | "old", income: number, extra: Record<string, unknown> = {}) =>
  computeTax(regime, { income, salaried: true, age: "below-60", ...extra });

describe("india-tax FY 2026-27", () => {
  it.each([
    [1_275_000, 0],
    [1_300_000, 26_000], // marginal relief: tax limited to income above ₹12 lakh (25,000) + cess
    [1_500_000, 97_500],
    [2_000_000, 192_400],
    [2_475_000, 312_000], // taxable ₹24 lakh: 20k + 40k + 60k + 80k + 1L = 3,00,000, plus 4% cess
  ])("new regime, salary %i → %i", (income, tax) => {
    expect(t("new", income).totalTax).toBe(tax);
  });

  it("marginal relief never makes an extra rupee cost more than a rupee", () => {
    for (let income = 1_275_000; income < 1_350_000; income += 5_000) {
      const a = t("new", income).totalTax;
      const b = t("new", income + 5_000).totalTax;
      expect(b - a).toBeLessThanOrEqual(5_000 * 1.04 + 1);
    }
  });

  it("old regime with deductions and age bands", () => {
    expect(t("old", 1_000_000).totalTax).toBe(106_600);
    expect(t("old", 550_000).totalTax).toBe(0); // rebate up to ₹5 lakh taxable
    // Senior: nil up to 3 lakh. Taxable 9.5 lakh: 5% of 2L + 20% of 4.5L = 1,00,000 + cess.
    expect(computeTax("old", { income: 1_000_000, salaried: true, age: "60-80" }).totalTax).toBe(104_000);
    // 80C is capped at 1.5 lakh.
    expect(t("old", 1_000_000, { deduction80C: 300_000 }).taxableIncome).toBe(800_000);
  });

  it("surcharge with marginal relief just above ₹50 lakh", () => {
    const r = computeTax("new", { income: 5_100_000, salaried: false, age: "below-60" });
    expect(r.surcharge).toBe(70_000);
    expect(r.totalTax).toBe(1_227_200);
  });

  it("non-salaried income gets no standard deduction", () => {
    expect(computeTax("new", { income: 1_250_000, salaried: false, age: "below-60" }).taxableIncome).toBe(1_250_000);
  });
});
