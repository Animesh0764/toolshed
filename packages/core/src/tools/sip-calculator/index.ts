import { z } from "zod";
import { defineTool } from "../../define";
import { formatInr } from "../../lib/india-tax";

type Out = { invested: number; maturity: number; returns: number; yearly: { year: number }[] };

export default defineTool({
  id: "sip-calculator",
  name: "SIP Calculator (with Annual Step-up)",
  short: "Future value of a monthly SIP at an expected return, with an optional yearly step-up.",
  category: "india",
  keywords: [
    "sip calculator",
    "mutual fund sip calculator",
    "step up sip calculator",
    "sip returns",
    "systematic investment plan",
    "sip maturity",
    "monthly investment calculator",
  ],
  aliases: ["sip"],
  runtime: "pure",
  input: z.object({
    monthly: z.number().min(1).default(10_000).describe("Monthly investment in ₹"),
    annualReturn: z.number().min(0).max(50).default(12).describe("Expected return, % per year"),
    years: z.number().int().min(1).max(50).default(10).describe("Investment period in years"),
    stepUp: z.number().min(0).max(100).default(0).describe("Increase the SIP by this % every year (0 for a flat SIP)"),
  }),
  output: z.object({
    summary: z.string(),
    invested: z.number(),
    returns: z.number().describe("Estimated gains"),
    maturity: z.number().describe("Estimated value at the end"),
    yearly: z.array(z.object({ year: z.number().int(), monthlySip: z.number(), invested: z.number(), value: z.number() })),
    notes: z.array(z.string()),
  }),
  primary: "monthly",
  run({ monthly, annualReturn, years, stepUp }) {
    // Monthly compounding at r/12, each instalment invested at the start of the month (as AMC calculators assume).
    const i = annualReturn / 12 / 100;
    let value = 0;
    let invested = 0;
    let sip = monthly;
    const yearly = [];
    for (let y = 1; y <= years; y++) {
      for (let m = 0; m < 12; m++) {
        value = (value + sip) * (1 + i);
        invested += sip;
      }
      yearly.push({ year: y, monthlySip: Math.round(sip), invested: Math.round(invested), value: Math.round(value) });
      sip *= 1 + stepUp / 100;
    }
    const maturity = Math.round(value);
    return {
      summary: `${formatInr(invested)} invested over ${years} years could grow to about ${formatInr(maturity)} at ${annualReturn}% a year (${formatInr(maturity - invested)} in returns).`,
      invested: Math.round(invested),
      returns: Math.round(maturity - invested),
      maturity,
      yearly,
      notes: [
        "Mutual fund returns aren't guaranteed: this assumes the same return every year, which real markets never deliver.",
        "Before tax: equity fund gains above ₹1.25 lakh a year are taxed at 12.5% when held over a year (LTCG).",
      ],
    };
  },
  examples: [
    {
      name: "₹10,000 a month for 10 years at 12%",
      input: { monthly: 10_000, annualReturn: 12, years: 10 },
      expect: (o: unknown) => (o as Out).invested === 1_200_000 && (o as Out).maturity === 2_323_391,
    },
    {
      name: "₹5,000 a month, 10% step-up, 15 years at 12%",
      input: { monthly: 5_000, annualReturn: 12, years: 15, stepUp: 10 },
      expect: (o: unknown) => (o as Out).yearly.length === 15 && (o as Out).invested === 1_906_349,
    },
  ],
  related: ["ppf-calculator", "fd-rd-calculator", "emi-calculator", "indian-number-format"],
  seo: {
    title: "SIP Calculator with step-up - mutual fund returns",
    description:
      "Estimate the future value of a monthly SIP from amount, expected return and years, with an optional annual step-up and a yearly table. Runs in your browser.",
    intro:
      "Enter your monthly SIP, expected annual return and period to see what it could grow to, with an optional yearly increase.",
    body: `## How SIP value is calculated

A SIP invests a fixed amount every month, and each instalment compounds for the time it stays invested. With a monthly rate i = annual return ÷ 12 and n monthly instalments of P, invested at the start of each month:

\`FV = P × ((1 + i)^n − 1) ÷ i × (1 + i)\`

₹10,000 a month for 10 years at 12% is ₹12 lakh invested and about **₹23.2 lakh** at the end. This is the same convention fund houses and most Indian SIP calculators use; calculators that assume end-of-month investing show a slightly lower figure.

## Step-up SIPs

A step-up (or top-up) SIP raises the monthly amount by a fixed percentage each year, usually in line with salary increases. ₹5,000 a month stepped up by 10% a year for 15 years invests about ₹19.1 lakh in total, much more than a flat ₹5,000 SIP (₹9 lakh), and the later, larger instalments have less time to compound. The table shows the monthly amount, total invested and estimated value for each year.

## Reading the result honestly

- **Returns aren't fixed.** Equity funds have returned roughly 10-14% a year over long periods in India, but with years of losses along the way. Try a few rates, such as 8%, 10% and 12%, to see the range.
- **Inflation** reduces what the final amount buys. At 6% inflation, ₹23 lakh in 10 years is worth about ₹13 lakh today.
- **Tax:** equity fund gains held over 12 months are long-term capital gains, taxed at 12.5% above ₹1.25 lakh a year; shorter holdings are taxed at 20%. Debt fund gains are taxed at your slab rate.

## SIP or lump sum?

Investing monthly spreads your purchases over many prices, which is called rupee cost averaging: you buy more units when prices are low and fewer when they're high. A lump sum invested at the start compounds for longer and usually ends higher in a rising market, but a SIP removes the risk of investing everything just before a fall, and it fits a monthly salary.

For guaranteed-return comparisons, see the [PPF calculator](/tools/ppf-calculator/) and the [FD and RD calculator](/tools/fd-rd-calculator/).`,
    faq: [
      {
        q: "What return should I assume for a SIP?",
        a: "Nobody knows future returns. Many planners use 10-12% for diversified equity funds over 10+ years and 6-7% for debt; try several rates to see the range.",
      },
      {
        q: "What is a step-up SIP?",
        a: "A SIP whose monthly amount increases by a fixed percentage every year, for example 10%, so your investing keeps pace with income.",
      },
      {
        q: "Why does another calculator show a different value?",
        a: "Some assume each instalment is invested at the end of the month instead of the start, or compound annually. The difference is small but grows with time.",
      },
      { q: "Is anything uploaded?", a: "No. The calculation runs in your browser." },
    ],
  },
  references: [{ label: "AMFI: SIP information for investors", url: "https://www.amfiindia.com/" }],
  since: "2026-12-11",
});
