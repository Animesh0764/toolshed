import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { formatInr } from "../../lib/india-tax";

type Out = { maturity: number; invested: number; interest: number; schedule: { year: number }[] };

/** PPF rate notified for October-December 2026 (unchanged since April 2020). */
export const PPF_RATE = 7.1;

export default defineTool({
  id: "ppf-calculator",
  name: "PPF Calculator",
  short: "Public Provident Fund maturity with yearly deposits, the current 7.1% rate and extensions.",
  category: "india",
  keywords: [
    "ppf calculator",
    "public provident fund calculator",
    "ppf maturity",
    "ppf interest rate",
    "ppf extension",
    "ppf 15 years",
    "tax free investment",
  ],
  aliases: ["ppf"],
  runtime: "pure",
  input: z.object({
    yearly: z.number().min(500).max(150_000).default(150_000).describe("Deposit per financial year in ₹ (₹500 to ₹1.5 lakh)"),
    rate: z.number().min(0).max(15).default(PPF_RATE).describe("Interest rate, % per year (7.1% for Oct-Dec 2026)"),
    years: z.number().int().min(15).max(50).default(15).describe("Years: 15, or more in 5-year extensions"),
  }),
  output: z.object({
    summary: z.string(),
    invested: z.number(),
    interest: z.number(),
    maturity: z.number(),
    schedule: z.array(z.object({ year: z.number().int(), deposit: z.number(), interest: z.number(), balance: z.number() })),
    notes: z.array(z.string()),
  }),
  primary: "yearly",
  run({ yearly, rate, years }) {
    if ((years - 15) % 5 !== 0)
      throw new ToolError("bad_years", "PPF runs for 15 years and can then be extended in blocks of 5.", {
        hint: "Use 15, 20, 25, 30…",
      });
    let balance = 0;
    const schedule = [];
    for (let y = 1; y <= years; y++) {
      // Deposited by 5 April, the whole balance earns interest for the year; interest is credited on 31 March.
      const interest = (balance + yearly) * (rate / 100);
      balance += yearly + interest;
      schedule.push({ year: y, deposit: yearly, interest: Math.round(interest), balance: Math.round(balance) });
    }
    const maturity = Math.round(balance);
    const invested = yearly * years;
    return {
      summary: `${formatInr(yearly)} a year for ${years} years at ${rate}% grows to ${formatInr(maturity)}: ${formatInr(invested)} invested, ${formatInr(maturity - invested)} tax-free interest.`,
      invested,
      interest: maturity - invested,
      maturity,
      schedule,
      notes: [
        "Assumes each year's deposit is made by 5 April, so it earns interest for the full year. Interest is calculated monthly on the lowest balance between the 5th and the month's end, so later deposits earn less.",
        "The rate is reset every quarter by the government; it has been 7.1% since April 2020. Future rates may differ.",
      ],
    };
  },
  examples: [
    {
      name: "₹1.5 lakh a year for 15 years at 7.1%",
      input: { yearly: 150_000, rate: 7.1, years: 15 },
      expect: (o: unknown) => (o as Out).invested === 2_250_000 && (o as Out).maturity === 4_068_209,
    },
    {
      name: "₹50,000 a year, extended to 25 years",
      input: { yearly: 50_000, rate: 7.1, years: 25 },
      expect: (o: unknown) => (o as Out).schedule.length === 25,
    },
  ],
  related: ["fd-rd-calculator", "sip-calculator", "income-tax-calculator", "indian-number-format"],
  seo: {
    title: "PPF Calculator - maturity at 7.1%, with extensions",
    description:
      "Calculate Public Provident Fund maturity and tax-free interest from your yearly deposit at the current 7.1% rate, for 15 years or extended in 5-year blocks.",
    intro:
      "Enter your yearly PPF deposit to see the balance year by year and the tax-free maturity amount, at 7.1% or any rate you choose.",
    body: `## How PPF interest works

The Public Provident Fund is a government savings scheme with a **15-year** lock-in. You can deposit between ₹500 and ₹1.5 lakh in each financial year. Interest is compounded **annually**: it's calculated each month on the lowest balance between the 5th and the last day of the month, and credited on 31 March. If you deposit before 5 April, the deposit earns interest for all 12 months, which is what this calculator assumes.

At the **7.1%** rate notified for October-December 2026 (the rate hasn't changed since April 2020), ₹1.5 lakh a year for 15 years is ₹22.5 lakh invested and about **₹40.68 lakh** at maturity.

## Why PPF is popular

- **EEE tax status:** deposits qualify for the 80C deduction (old regime, within the ₹1.5 lakh limit), the interest is tax-free and the maturity amount is tax-free.
- **Sovereign guarantee:** it's backed by the Government of India.
- **Protection:** a PPF balance can't be attached by a court decree for debts.

In the new tax regime there's no 80C deduction, but the interest and maturity are still tax-free.

## Extensions, loans and withdrawals

After 15 years you can extend the account in **blocks of 5 years**, with or without fresh deposits, as many times as you like. From the 3rd to the 6th year you can take a loan against the balance; from the 7th year one partial withdrawal a year is allowed, up to 50% of the balance at the end of the 4th preceding year (or of the previous year, if that's lower).

## Rates change

The government reviews small-savings rates every quarter, so the rate over 15 years will almost certainly move. Treat the result as an estimate at today's rate, or try a range. Compare with bank deposits using the [FD and RD calculator](/tools/fd-rd-calculator/) and with equity funds using the [SIP calculator](/tools/sip-calculator/).`,
    faq: [
      {
        q: "What is the PPF interest rate now?",
        a: "7.1% a year for October-December 2026, unchanged since April 2020. The government reviews it every quarter.",
      },
      {
        q: "When should I deposit to earn the most interest?",
        a: "Before 5 April each year (or before the 5th of a month for monthly deposits), so the money counts in that month's minimum balance.",
      },
      {
        q: "Is PPF maturity taxable?",
        a: "No. PPF is exempt at all three stages: deposits (80C, old regime), interest and maturity.",
      },
      { q: "Is anything uploaded?", a: "No. The calculation runs in your browser." },
    ],
  },
  references: [
    { label: "National Savings Institute: PPF", url: "https://www.nsiindia.gov.in/" },
    { label: "Department of Economic Affairs: small savings rates", url: "https://dea.gov.in/" },
  ],
  since: "2026-12-11",
});
