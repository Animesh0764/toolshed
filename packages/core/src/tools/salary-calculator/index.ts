import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { computeTax, formatInr, TAX_YEAR } from "../../lib/india-tax";

type Out = { monthlyInHand: number; annualInHand: number; incomeTax: number; employeePf: number };

const PF_WAGE_CEILING = 15_000; // monthly; EPF contributions may be capped at 12% of this

export default defineTool({
  id: "salary-calculator",
  name: "Salary Calculator (CTC to In-hand)",
  short: "Take-home pay from CTC after PF, professional tax and income tax, new or old regime.",
  category: "india",
  keywords: [
    "salary calculator",
    "ctc to in hand calculator",
    "in hand salary calculator",
    "take home salary calculator india",
    "ctc calculator",
    "net salary calculator",
    "salary breakup",
  ],
  aliases: ["ctc", "in-hand"],
  runtime: "pure",
  input: z.object({
    ctc: z.number().min(0).default(1_200_000).describe("Annual CTC in ₹"),
    basicPercent: z.number().min(10).max(100).default(50).describe("Basic salary as % of CTC"),
    pf: z
      .enum(["12-percent-of-basic", "capped-at-1800", "none"])
      .default("capped-at-1800")
      .describe("Employee and employer PF: 12% of basic, 12% of ₹15,000 (₹1,800/month), or no PF"),
    gratuityInCtc: z.boolean().default(false).describe("CTC includes gratuity (4.81% of basic)"),
    professionalTax: z
      .number()
      .min(0)
      .max(2500)
      .default(2_400)
      .describe("Professional tax per year in ₹ (state-specific; ₹2,500 max)"),
    regime: z.enum(["new", "old"]).default("new").describe("Tax regime"),
    oldRegimeDeductions: z
      .number()
      .min(0)
      .default(0)
      .describe("Old regime: 80C (beyond your PF), 80D, HRA exemption and other deductions, per year")
      .meta({ showWhen: { regime: ["old"] } }),
  }),
  output: z.object({
    summary: z.string(),
    monthlyInHand: z.number(),
    annualInHand: z.number(),
    grossSalary: z.number().describe("CTC minus employer PF and gratuity"),
    basic: z.number(),
    employeePf: z.number(),
    employerPf: z.number(),
    gratuity: z.number(),
    professionalTax: z.number(),
    incomeTax: z.number(),
    breakdown: z.array(z.object({ item: z.string(), yearly: z.number(), monthly: z.number() })),
    notes: z.array(z.string()),
  }),
  primary: "ctc",
  run({ ctc, basicPercent, pf, gratuityInCtc, professionalTax, regime, oldRegimeDeductions }) {
    if (!Number.isFinite(ctc)) throw new ToolError("bad_ctc", "Enter your annual CTC in rupees.");
    const basic = (ctc * basicPercent) / 100;
    const pfMonthly =
      pf === "none" ? 0 : pf === "capped-at-1800" ? Math.min(basic / 12, PF_WAGE_CEILING) * 0.12 : (basic / 12) * 0.12;
    const employerPf = pfMonthly * 12;
    const employeePf = employerPf;
    const gratuity = gratuityInCtc ? basic * 0.0481 : 0;
    const gross = ctc - employerPf - gratuity;
    if (gross <= 0) throw new ToolError("bad_ctc", "CTC is too low for that PF and gratuity setting.");
    // Employee PF counts toward 80C in the old regime (within the ₹1.5 lakh limit).
    const tax = computeTax(regime, {
      income: gross,
      salaried: true,
      age: "below-60",
      ...(regime === "old" ? { deduction80C: employeePf, otherDeductions: oldRegimeDeductions } : {}),
    });
    const inHand = gross - employeePf - professionalTax - tax.totalTax;
    const row = (item: string, yearly: number) => ({ item, yearly: Math.round(yearly), monthly: Math.round(yearly / 12) });
    return {
      summary: `${formatInr(ctc)} CTC → about ${formatInr(inHand / 12)} a month in hand (${regime} regime, ${TAX_YEAR}).`,
      monthlyInHand: Math.round(inHand / 12),
      annualInHand: Math.round(inHand),
      grossSalary: Math.round(gross),
      basic: Math.round(basic),
      employeePf: Math.round(employeePf),
      employerPf: Math.round(employerPf),
      gratuity: Math.round(gratuity),
      professionalTax,
      incomeTax: tax.totalTax,
      breakdown: [
        row("CTC", ctc),
        row("− Employer PF", employerPf),
        ...(gratuity ? [row("− Gratuity", gratuity)] : []),
        row("= Gross salary", gross),
        row("− Employee PF", employeePf),
        row("− Professional tax", professionalTax),
        row("− Income tax", tax.totalTax),
        row("= In-hand", inHand),
      ],
      notes: [
        "Assumes a resident employee under 60 with no other income. Bonuses, variable pay and reimbursements that are part of CTC but paid later reduce the monthly figure.",
        "Professional tax depends on the state: ₹2,500 a year in Maharashtra and Karnataka, nil in Delhi and several other states.",
      ],
    };
  },
  examples: [
    {
      name: "₹12 lakh CTC, new regime",
      input: { ctc: 1_200_000 },
      expect: (o: unknown) => (o as Out).incomeTax === 0 && (o as Out).monthlyInHand === 96_200,
    },
    {
      name: "₹25 lakh CTC, PF on full basic, new regime",
      input: { ctc: 2_500_000, pf: "12-percent-of-basic" },
      expect: (o: unknown) => (o as Out).employeePf === 150_000 && (o as Out).incomeTax > 0,
    },
  ],
  related: ["income-tax-calculator", "hra-exemption-calculator", "emi-calculator", "indian-number-format"],
  seo: {
    title: "Salary Calculator - CTC to in-hand salary India",
    description:
      "Convert your CTC to monthly in-hand salary: basic, employer and employee PF, gratuity, professional tax and income tax for FY 2026-27 in the new or old regime.",
    intro:
      "Enter your annual CTC to see your monthly take-home pay and where the rest goes: PF, professional tax and income tax.",
    body: `## From CTC to in-hand

Cost to Company is everything your employer spends on you, not what reaches your bank account. The calculator works it out in steps:

1. **Remove employer costs** that never reach you as salary: the employer's PF contribution and, if included, gratuity (4.81% of basic). What's left is your **gross salary**.
2. **Subtract your own deductions:** your PF contribution (the same as the employer's), professional tax, and income tax on the gross salary.
3. Divide by 12 for the **monthly in-hand** amount.

A ₹12 lakh CTC with 50% basic and PF capped at ₹1,800 a month has ₹21,600 of employer PF, a gross salary of ₹11,78,400, and no income tax in the new regime, because taxable income after the ₹75,000 standard deduction is under ₹12 lakh. After employee PF and ₹2,400 professional tax, that's about **₹96,200 a month**.

## PF: capped or on full basic?

EPF is 12% of basic + DA from both employee and employer. Many companies contribute only on the statutory wage ceiling of ₹15,000 a month, which caps each side at **₹1,800 a month**; others contribute 12% of the full basic. The second gives a bigger retirement corpus but less take-home pay. Check your offer letter or payslip and pick the matching option.

## Professional tax

Professional tax is a state tax on employment, deducted monthly by your employer, with a maximum of ₹2,500 a year. Maharashtra, Karnataka, West Bengal, Tamil Nadu, Telangana and Gujarat levy it at different slabs; Delhi, Haryana, Uttar Pradesh and Rajasthan don't. Set it to 0 if your state has none.

## Regime and deductions

The new regime is the default from FY 2026-27 and usually gives more take-home pay unless you claim large deductions. In the old regime, your employee PF counts toward the 80C limit, and you can add other deductions such as HRA exemption and insurance. Compare both with the [income tax calculator](/tools/income-tax-calculator/) and work out HRA with the [HRA exemption calculator](/tools/hra-exemption-calculator/).

Bonuses, joining bonuses, variable pay and reimbursements are often part of CTC but paid at other times, so your monthly credit can be lower than this estimate.`,
    faq: [
      {
        q: "What is the in-hand salary for ₹12 lakh CTC?",
        a: "About ₹96,200 a month in the new regime with 50% basic and PF capped at ₹1,800, because income tax is nil below ₹12.75 lakh of salary. It varies with your PF and salary structure.",
      },
      {
        q: "Why is in-hand salary lower than CTC ÷ 12?",
        a: "CTC includes the employer's PF (and sometimes gratuity and variable pay), and your PF, professional tax and income tax are deducted from your salary.",
      },
      {
        q: "Is employer PF part of my salary?",
        a: "It's part of CTC but goes to your EPF account, not your bank account, so it isn't in your monthly in-hand pay.",
      },
      { q: "Is my salary uploaded?", a: "No. The calculation runs in your browser." },
    ],
  },
  references: [
    { label: "EPFO", url: "https://www.epfindia.gov.in/" },
    { label: "Income Tax Department", url: "https://www.incometax.gov.in/" },
  ],
  since: "2026-12-11",
});
