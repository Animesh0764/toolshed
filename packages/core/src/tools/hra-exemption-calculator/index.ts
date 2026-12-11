import { z } from "zod";
import { defineTool } from "../../define";
import { formatInr } from "../../lib/india-tax";

type Out = { exempt: number; taxable: number; limitingRule: string };

export const HRA_50_CITIES = ["Mumbai", "Delhi", "Kolkata", "Chennai", "Bengaluru", "Hyderabad", "Pune", "Ahmedabad"];

export default defineTool({
  id: "hra-exemption-calculator",
  name: "HRA Exemption Calculator",
  short: "Exempt and taxable HRA from basic pay, HRA and rent, with the 2026 list of 50% cities.",
  category: "india",
  keywords: [
    "hra calculator",
    "hra exemption calculator",
    "house rent allowance exemption",
    "hra tax exemption",
    "metro city hra",
    "hra calculation formula",
    "rent receipt hra",
  ],
  aliases: ["hra"],
  runtime: "pure",
  input: z.object({
    basic: z.number().min(0).default(600_000).describe("Basic salary + DA (forming part of retirement benefits), per year in ₹"),
    hraReceived: z.number().min(0).default(300_000).describe("HRA received from your employer, per year in ₹"),
    rentPaid: z.number().min(0).default(240_000).describe("Rent paid, per year in ₹"),
    city: z
      .enum(["50-percent-city", "other"])
      .default("50-percent-city")
      .describe("50-percent-city: Mumbai, Delhi, Kolkata, Chennai, Bengaluru, Hyderabad, Pune, Ahmedabad · other: anywhere else"),
  }),
  output: z.object({
    summary: z.string(),
    exempt: z.number().describe("Tax-exempt HRA (the least of the three amounts)"),
    taxable: z.number().describe("HRA that's added to taxable salary"),
    limitingRule: z.string().describe("Which of the three limits applied"),
    rules: z.array(z.object({ rule: z.string(), amount: z.number() })),
    notes: z.array(z.string()),
  }),
  primary: "basic",
  run({ basic, hraReceived, rentPaid, city }) {
    const pct = city === "50-percent-city" ? 0.5 : 0.4;
    const rules = [
      { rule: "HRA actually received", amount: Math.round(hraReceived) },
      { rule: "Rent paid minus 10% of basic + DA", amount: Math.max(0, Math.round(rentPaid - 0.1 * basic)) },
      { rule: `${pct * 100}% of basic + DA`, amount: Math.round(pct * basic) },
    ];
    const min = rules.reduce((a, b) => (b.amount < a.amount ? b : a));
    const exempt = min.amount;
    const notes = [
      "HRA exemption is available only in the old tax regime. In the new regime, all HRA is taxable.",
      "Rent above ₹1 lakh a year needs the landlord's PAN for your employer to allow the exemption.",
    ];
    if (rentPaid === 0) notes.push("No rent paid means no exemption: you can't claim HRA for a home you own and live in.");
    return {
      summary: `${formatInr(exempt)} of your ${formatInr(hraReceived)} HRA is exempt (limited by "${min.rule}"); ${formatInr(hraReceived - exempt)} is taxable.`,
      exempt,
      taxable: Math.max(0, Math.round(hraReceived - exempt)),
      limitingRule: min.rule,
      rules,
      notes,
    };
  },
  examples: [
    {
      name: "Bengaluru: basic ₹6 lakh, HRA ₹3 lakh, rent ₹2.4 lakh",
      input: { basic: 600_000, hraReceived: 300_000, rentPaid: 240_000, city: "50-percent-city" },
      expect: (o: unknown) => (o as Out).exempt === 180_000 && (o as Out).taxable === 120_000,
    },
    {
      name: "Other city, high rent",
      input: { basic: 500_000, hraReceived: 200_000, rentPaid: 360_000, city: "other" },
      expect: (o: unknown) => (o as Out).exempt === 200_000,
    },
  ],
  related: ["income-tax-calculator", "salary-calculator", "pan-validator", "indian-number-format"],
  seo: {
    title: "HRA Exemption Calculator - 2026 rules, 8 metro cities",
    description:
      "Work out your tax-exempt and taxable HRA from basic pay, HRA received and rent paid, with the 50% rate for Bengaluru, Hyderabad, Pune and Ahmedabad from 2026.",
    intro:
      "Enter your basic pay, HRA and rent to see how much HRA is tax-exempt in the old regime, and which of the three limits applies.",
    body: `## The HRA formula

If you live in rented accommodation and get House Rent Allowance, the exempt part of HRA is the **least** of:

1. the HRA you actually received;
2. rent paid minus 10% of salary (basic + DA that counts for retirement benefits);
3. **50%** of salary if you live in one of the specified cities, or **40%** anywhere else.

The rest of your HRA is taxable. With a basic of ₹6 lakh, HRA of ₹3 lakh and rent of ₹2.4 lakh in Bengaluru, the three amounts are ₹3,00,000, ₹1,80,000 and ₹3,00,000, so **₹1,80,000** is exempt and ₹1,20,000 is taxable. Rent is the limiting factor here: paying more rent (up to ₹3.6 lakh) would raise the exemption.

## Which cities get 50%?

From 1 April 2026, under the Income-tax Rules, 2026 that go with the new Income-tax Act, 2025, the 50% rate applies in **eight cities**: Mumbai, Delhi, Kolkata and Chennai, as before, plus **Bengaluru, Hyderabad, Pune and Ahmedabad**, which were added. Employees in those four cities can claim up to 50% instead of 40% from FY 2026-27. Everywhere else, the limit stays 40%.

## Conditions to remember

- **Old regime only.** The new tax regime doesn't allow the HRA exemption.
- **You must actually pay rent** and not own the home you live in. Paying rent to parents is allowed if they really receive it and declare it as income; paying a spouse is generally not accepted.
- **Landlord's PAN** is needed when annual rent exceeds ₹1 lakh. Keep rent receipts or a rent agreement as proof.
- Salary means basic plus DA that's part of retirement benefits, plus any turnover-based commission; it excludes other allowances.
- If HRA, rent or salary changed during the year, the rule is applied month by month; for a quick estimate this tool uses annual totals.

Feed the exempt amount into the [income tax calculator](/tools/income-tax-calculator/) to compare the two regimes.`,
    faq: [
      {
        q: "Which cities count as metros for HRA from 2026?",
        a: "Mumbai, Delhi, Kolkata, Chennai, Bengaluru, Hyderabad, Pune and Ahmedabad get the 50% limit from 1 April 2026. Other cities get 40%.",
      },
      { q: "Can I claim HRA in the new tax regime?", a: "No. The HRA exemption is available only in the old regime." },
      {
        q: "Can I claim HRA if I pay rent to my parents?",
        a: "Yes, if the rent is genuinely paid, your parents own the house and declare the rent as income. Paying your spouse is generally not accepted.",
      },
      { q: "Is anything uploaded?", a: "No. The calculation runs in your browser." },
    ],
  },
  references: [{ label: "Income Tax Department", url: "https://www.incometax.gov.in/" }],
  since: "2026-12-11",
});
