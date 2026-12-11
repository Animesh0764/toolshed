import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { formatInr } from "../../lib/india-tax";

type Out = { maturity: number; interest: number; deposited: number; effectiveYield: number };

const PER_YEAR = { monthly: 12, quarterly: 4, "half-yearly": 2, yearly: 1 } as const;

export default defineTool({
  id: "fd-rd-calculator",
  name: "FD and RD Calculator",
  short: "FD and RD maturity value with quarterly compounding, the way Indian banks calculate it.",
  category: "india",
  keywords: [
    "fd calculator",
    "fixed deposit calculator",
    "rd calculator",
    "recurring deposit calculator",
    "fd maturity calculator",
    "fd interest calculator",
    "post office rd calculator",
  ],
  aliases: ["fd", "rd"],
  runtime: "pure",
  input: z.object({
    type: z.enum(["fd", "rd"]).default("fd").describe("fd: one lump sum · rd: the same amount every month"),
    amount: z.number().min(1).default(100_000).describe("Deposit in ₹ (for RD: the monthly instalment)"),
    rate: z.number().min(0).max(20).default(7).describe("Interest rate, % per year"),
    months: z.number().int().min(1).max(240).default(12).describe("Tenure in months"),
    compounding: z
      .enum(["quarterly", "monthly", "half-yearly", "yearly"])
      .default("quarterly")
      .describe("How often interest is compounded (Indian banks: quarterly)"),
  }),
  output: z.object({
    summary: z.string(),
    deposited: z.number(),
    interest: z.number(),
    maturity: z.number(),
    effectiveYield: z.number().describe("Annual yield after compounding, %"),
    notes: z.array(z.string()),
  }),
  primary: "amount",
  run({ type, amount, rate, months, compounding }) {
    if (!Number.isFinite(amount)) throw new ToolError("bad_amount", "Enter an amount in rupees.");
    const k = PER_YEAR[compounding];
    const growth = (m: number) => (1 + rate / 100 / k) ** ((k * m) / 12);
    let maturity: number;
    let deposited: number;
    if (type === "fd") {
      deposited = amount;
      maturity = amount * growth(months);
    } else {
      // Instalment j (paid at the start of month j) earns interest for the months that remain.
      deposited = amount * months;
      maturity = 0;
      for (let j = 1; j <= months; j++) maturity += amount * growth(months - j + 1);
    }
    const effectiveYield = Math.round(((1 + rate / 100 / k) ** k - 1) * 10_000) / 100;
    const m = Math.round(maturity);
    return {
      summary: `${type === "fd" ? "FD" : "RD"} of ${formatInr(amount)}${type === "rd" ? " a month" : ""} for ${months} months at ${rate}% matures at ${formatInr(m)} (${formatInr(m - deposited)} interest).`,
      deposited,
      interest: m - deposited,
      maturity: m,
      effectiveYield,
      notes: [
        "Interest is taxed at your slab rate. Banks deduct 10% TDS when a year's interest from one bank exceeds ₹50,000 (₹1 lakh for senior citizens), unless you submit Form 15G/15H.",
        "Banks round and may credit interest slightly differently; small differences from your bank's figure are normal.",
      ],
    };
  },
  examples: [
    {
      name: "₹1 lakh FD for 1 year at 7% (quarterly)",
      input: { type: "fd", amount: 100_000, rate: 7, months: 12 },
      expect: (o: unknown) => (o as Out).maturity === 107_186 && (o as Out).effectiveYield === 7.19,
    },
    {
      name: "₹5,000 a month RD for 5 years at 6.7%",
      input: { type: "rd", amount: 5_000, rate: 6.7, months: 60 },
      expect: (o: unknown) => (o as Out).deposited === 300_000 && (o as Out).maturity === 356_829,
    },
  ],
  related: ["ppf-calculator", "sip-calculator", "emi-calculator", "income-tax-calculator"],
  seo: {
    title: "FD and RD Calculator - maturity and interest",
    description:
      "Calculate the maturity value and interest of a fixed deposit or recurring deposit with quarterly compounding, the way Indian banks and post offices do it.",
    intro:
      "Enter the deposit, rate and tenure to get the maturity amount and interest for an FD or a monthly RD, with quarterly compounding.",
    body: `## Fixed deposit maturity

Indian banks compound FD interest **quarterly** for deposits of six months or more:

\`A = P × (1 + r ÷ 4)^(4t)\`

where P is the deposit, r the annual rate as a decimal and t the time in years. ₹1,00,000 for one year at 7% matures at **₹1,07,186**, slightly more than 7% simple interest because each quarter's interest earns interest too. That's why a 7% FD has an effective annual yield of about 7.19%.

## Recurring deposit maturity

An RD invests the same amount every month. Each instalment compounds quarterly for the time it stays in the account: the first for the full tenure, the last for one month. The maturity is the sum of all of them. ₹5,000 a month for 5 years at 6.7% (the post office RD rate) is ₹3,00,000 deposited and about **₹3,56,829** at maturity. That's the standard quarterly-compounding RD formula banks use; a bank's own figure can differ by a rupee or two because of how it rounds each quarter's interest.

## Compounding and payout options

Choose monthly, half-yearly or yearly compounding to match other products. If you take interest out every month or quarter (a non-cumulative FD), there is no compounding: each payout is simply principal × rate ÷ 12 or ÷ 4, and the maturity is the original deposit.

## Tax and TDS

FD and RD interest is added to your income and taxed at your slab rate in either regime. A bank deducts 10% TDS if your interest from it in a year exceeds ₹50,000 (₹1 lakh for senior citizens), or 20% without a PAN. If your total income is below the taxable limit, submit Form 15G (or 15H if you're 60 or older) to avoid TDS. Interest is taxable every year as it accrues, even in a cumulative FD that only pays at maturity.

For a tax-free government alternative, compare the [PPF calculator](/tools/ppf-calculator/); for market-linked investing, the [SIP calculator](/tools/sip-calculator/).`,
    faq: [
      {
        q: "How do banks calculate FD interest in India?",
        a: "With quarterly compounding: A = P × (1 + r/4)^(4t). Some banks use simple interest for deposits under six months.",
      },
      {
        q: "Is RD interest compounded?",
        a: "Yes, quarterly. Each monthly instalment earns compound interest for the months it stays deposited.",
      },
      {
        q: "Is FD interest taxable?",
        a: "Yes, at your slab rate, each year. Banks deduct TDS above ₹50,000 of interest a year (₹1 lakh for seniors) unless you submit Form 15G or 15H.",
      },
      { q: "Is anything uploaded?", a: "No. The calculation runs in your browser." },
    ],
  },
  references: [{ label: "RBI: interest rates on deposits", url: "https://www.rbi.org.in/" }],
  since: "2026-12-11",
});
