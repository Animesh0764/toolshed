import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { computeTax, formatInr, RULES, TAX_YEAR, type TaxResult } from "../../lib/india-tax";

const regimeOut = z.object({
  regime: z.enum(["new", "old"]),
  grossIncome: z.number(),
  deductions: z.array(z.object({ label: z.string(), amount: z.number() })),
  taxableIncome: z.number(),
  slabs: z.array(z.object({ range: z.string(), rate: z.string(), tax: z.number() })),
  taxOnSlabs: z.number(),
  rebate: z.number(),
  surcharge: z.number(),
  cess: z.number(),
  totalTax: z.number(),
  effectiveRate: z.number().describe("Total tax as % of gross income"),
  monthlyTax: z.number(),
});

type Out = { newRegime: TaxResult; oldRegime: TaxResult; better: string; saving: number };

export default defineTool({
  id: "income-tax-calculator",
  name: "Income Tax Calculator India (New vs Old Regime)",
  short: "Compare income tax in the new and old regimes for FY 2026-27, with slabs, rebate and cess.",
  category: "india",
  keywords: [
    "income tax calculator",
    "income tax calculator india",
    "new vs old regime",
    "tax calculator fy 2026-27",
    "salary tax calculator",
    "87a rebate",
    "new tax regime calculator",
  ],
  aliases: ["income-tax", "itax"],
  runtime: "pure",
  input: z.object({
    income: z.number().min(0).default(1_500_000).describe("Gross annual income in ₹ (salary before deductions)"),
    salaried: z.boolean().default(true).describe("Salaried or pensioner (gets the standard deduction)"),
    age: z.enum(["below-60", "60-80", "80-plus"]).default("below-60").describe("Age (changes old-regime slabs only)"),
    deduction80C: z.number().min(0).default(0).describe("Old regime: 80C investments (PF, PPF, ELSS…), up to ₹1.5 lakh"),
    deduction80D: z.number().min(0).default(0).describe("Old regime: 80D health insurance premium"),
    hraExemption: z.number().min(0).default(0).describe("Old regime: exempt HRA (use the HRA exemption calculator)"),
    homeLoanInterest: z.number().min(0).default(0).describe("Old regime: home loan interest, self-occupied, up to ₹2 lakh"),
    otherDeductions: z.number().min(0).default(0).describe("Old regime: other deductions (80E, 80G, 80TTA…)"),
    employerNps: z.number().min(0).default(0).describe("Employer's NPS contribution (deductible in both regimes)"),
  }),
  output: z.object({
    summary: z.string(),
    better: z.enum(["new", "old", "same"]).describe("Regime with the lower tax"),
    saving: z.number().describe("Tax saved by choosing the better regime"),
    newRegime: regimeOut,
    oldRegime: regimeOut,
    notes: z.array(z.string()),
    taxYear: z.string(),
  }),
  primary: "income",
  run(input) {
    if (!Number.isFinite(input.income)) throw new ToolError("bad_income", "Enter your annual income in rupees.");
    const n = computeTax("new", input);
    const o = computeTax("old", input);
    const better: "new" | "old" | "same" = n.totalTax < o.totalTax ? "new" : o.totalTax < n.totalTax ? "old" : "same";
    const saving = Math.abs(n.totalTax - o.totalTax);
    const notes = [
      `${TAX_YEAR} rules: new regime with a ${formatInr(RULES.new.standardDeduction)} standard deduction and no tax up to ${formatInr(RULES.new.rebateLimit)} of taxable income; old regime with a ${formatInr(RULES.old.standardDeduction)} standard deduction.`,
      "Assumes a resident individual with only normal-rate income. Special-rate income such as capital gains is taxed separately and doesn't get the rebate.",
    ];
    if (input.deduction80C > RULES.old.limit80C)
      notes.push(`80C is capped at ${formatInr(RULES.old.limit80C)}; the extra was ignored.`);
    if (input.homeLoanInterest > RULES.old.limitHomeLoanInterest)
      notes.push(`Home loan interest on a self-occupied house is capped at ${formatInr(RULES.old.limitHomeLoanInterest)}.`);
    return {
      summary:
        better === "same"
          ? `Both regimes: ${formatInr(n.totalTax)} tax on ${formatInr(input.income)}.`
          : `${better === "new" ? "New" : "Old"} regime is better: ${formatInr(Math.min(n.totalTax, o.totalTax))} vs ${formatInr(Math.max(n.totalTax, o.totalTax))}, saving ${formatInr(saving)} a year.`,
      better,
      saving,
      newRegime: n,
      oldRegime: o,
      notes,
      taxYear: TAX_YEAR,
    };
  },
  examples: [
    {
      name: "₹15 lakh salary, no deductions",
      input: { income: 1_500_000 },
      expect: (o: unknown) => (o as Out).newRegime.totalTax === 97_500 && (o as Out).better === "new",
    },
    {
      name: "₹12.75 lakh salary pays no tax (new regime)",
      input: { income: 1_275_000 },
      expect: (o: unknown) => (o as Out).newRegime.totalTax === 0,
    },
    {
      name: "₹20 lakh with full old-regime deductions",
      input: { income: 2_000_000, deduction80C: 150_000, deduction80D: 25_000, hraExemption: 240_000, homeLoanInterest: 200_000 },
      expect: (o: unknown) => (o as Out).oldRegime.taxableIncome === 1_335_000,
    },
  ],
  related: ["salary-calculator", "hra-exemption-calculator", "gst-calculator", "indian-number-format"],
  seo: {
    title: "Income Tax Calculator FY 2026-27: New vs Old Regime",
    description:
      "Calculate income tax for FY 2026-27 under the new and old regimes side by side: slabs, ₹75,000 standard deduction, rebate up to ₹12 lakh, surcharge and cess.",
    intro:
      "Enter your annual income and deductions to see your tax under both regimes for FY 2026-27, slab by slab, and which one saves you more.",
    body: `## FY 2026-27 slabs

FY 2026-27 (1 April 2026 to 31 March 2027) is the first tax year under the **Income-tax Act, 2025**. The February 2026 Budget kept the rates from FY 2025-26.

**New regime** (the default):

| Taxable income | Rate |
|---|---|
| up to ₹4,00,000 | nil |
| ₹4,00,001 - ₹8,00,000 | 5% |
| ₹8,00,001 - ₹12,00,000 | 10% |
| ₹12,00,001 - ₹16,00,000 | 15% |
| ₹16,00,001 - ₹20,00,000 | 20% |
| ₹20,00,001 - ₹24,00,000 | 25% |
| above ₹24,00,000 | 30% |

Salaried employees and pensioners get a **₹75,000 standard deduction**, and a rebate of up to ₹60,000 means **no tax if taxable income is ₹12 lakh or less**: a salary of up to ₹12.75 lakh is tax-free. Just above ₹12 lakh, marginal relief caps the tax at the amount by which income exceeds ₹12 lakh, so earning ₹1 more never costs more than ₹1 in tax.

**Old regime** (you opt in): nil up to ₹2.5 lakh (₹3 lakh from age 60, ₹5 lakh from 80), 5% to ₹5 lakh, 20% to ₹10 lakh, 30% above. It has a ₹50,000 standard deduction and a rebate that makes taxable income up to ₹5 lakh tax-free, but allows the deductions the new regime doesn't: 80C (up to ₹1.5 lakh), 80D, HRA, home loan interest and others.

## Surcharge and cess

Above ₹50 lakh a surcharge is added to the tax: 10% above ₹50 lakh, 15% above ₹1 crore, 25% above ₹2 crore, and in the old regime 37% above ₹5 crore (the new regime caps it at 25%). Marginal relief applies at each threshold. Then a 4% Health and Education Cess is added to tax plus surcharge.

## Which regime should you pick?

The new regime wins for most people unless they have large deductions. A rough rule: if your old-regime deductions (beyond the standard deduction) add up to less than about ₹4-5 lakh at middle incomes, the new regime is usually cheaper. This calculator does the exact comparison with your numbers. Salaried employees can choose each year when filing the return; people with business income can switch back to the new regime only once.

## Limits of this calculator

It covers resident individuals with salary or other normally-taxed income. It doesn't handle capital gains at special rates, agricultural income, or the alternative minimum tax. Use it to plan, and confirm with Form 16, AIS and the e-filing portal when you file. To work out HRA first, use the [HRA exemption calculator](/tools/hra-exemption-calculator/); to see monthly take-home pay, use the [salary calculator](/tools/salary-calculator/).`,
    faq: [
      {
        q: "Is income up to ₹12 lakh tax-free in FY 2026-27?",
        a: "In the new regime, yes: taxable income up to ₹12 lakh gets a rebate that brings tax to zero. With the ₹75,000 standard deduction, a salary up to ₹12.75 lakh pays no tax.",
      },
      {
        q: "Which deductions are allowed in the new regime?",
        a: "Mainly the ₹75,000 standard deduction for salaried people and the employer's NPS contribution. 80C, 80D, HRA and home loan interest on a self-occupied house are old-regime only.",
      },
      {
        q: "Did the 2026 Budget change the slabs?",
        a: "No. FY 2026-27 uses the same new-regime slabs, rebate and standard deduction as FY 2025-26, now under the Income-tax Act, 2025.",
      },
      { q: "Is my salary information uploaded?", a: "No. The calculation runs entirely in your browser." },
    ],
  },
  references: [
    { label: "Income Tax Department: e-filing portal", url: "https://www.incometax.gov.in/" },
    { label: "Union Budget 2026-27", url: "https://www.indiabudget.gov.in/" },
  ],
  since: "2026-12-11",
});
