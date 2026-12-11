import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { formatInr } from "../../lib/india-tax";

type Out = { emi: number; totalInterest: number; totalPayment: number; months: number; schedule: { year: number }[] };

/** Standard reducing-balance EMI: P·r·(1+r)^n / ((1+r)^n − 1), r = monthly rate. */
export function emiFor(principal: number, annualRate: number, months: number): number {
  const r = annualRate / 12 / 100;
  if (r === 0) return principal / months;
  const f = (1 + r) ** months;
  return (principal * r * f) / (f - 1);
}

export default defineTool({
  id: "emi-calculator",
  name: "EMI Calculator (Home, Car, Personal Loan)",
  short: "Monthly EMI, total interest and a year-by-year amortisation schedule for any loan.",
  category: "india",
  keywords: [
    "emi calculator",
    "home loan emi calculator",
    "car loan emi",
    "personal loan emi",
    "loan amortization schedule",
    "emi formula",
    "loan calculator india",
  ],
  aliases: ["emi", "loan-emi"],
  runtime: "pure",
  input: z.object({
    principal: z.number().min(1).default(5_000_000).describe("Loan amount in ₹"),
    rate: z.number().min(0).max(50).default(8.5).describe("Interest rate, % per year"),
    tenure: z.number().min(1).max(600).default(20).describe("Tenure"),
    tenureUnit: z.enum(["years", "months"]).default("years").describe("Tenure in years or months"),
  }),
  output: z.object({
    summary: z.string(),
    emi: z.number().describe("Monthly instalment, rounded to the rupee"),
    months: z.number().int(),
    totalInterest: z.number(),
    totalPayment: z.number(),
    interestShare: z.number().describe("Interest as % of total payment"),
    schedule: z
      .array(
        z.object({ year: z.number().int(), principalPaid: z.number(), interestPaid: z.number(), closingBalance: z.number() }),
      )
      .describe("Year-by-year amortisation"),
  }),
  primary: "principal",
  run({ principal, rate, tenure, tenureUnit }) {
    const months = Math.round(tenureUnit === "years" ? tenure * 12 : tenure);
    if (months < 1 || months > 600) throw new ToolError("bad_tenure", "Tenure must be between 1 month and 50 years.");
    const exact = emiFor(principal, rate, months);
    const r = rate / 12 / 100;
    const schedule: { year: number; principalPaid: number; interestPaid: number; closingBalance: number }[] = [];
    let balance = principal;
    let totalInterest = 0;
    for (let m = 1; m <= months; m++) {
      const interest = balance * r;
      const toPrincipal = Math.min(exact - interest, balance);
      balance -= toPrincipal;
      totalInterest += interest;
      const y = Math.ceil(m / 12);
      const row = schedule[y - 1] ?? { year: y, principalPaid: 0, interestPaid: 0, closingBalance: 0 };
      row.principalPaid += toPrincipal;
      row.interestPaid += interest;
      row.closingBalance = Math.max(0, balance);
      schedule[y - 1] = row;
    }
    const emi = Math.round(exact);
    const totalPayment = Math.round(exact * months);
    return {
      summary: `EMI ${formatInr(emi)} for ${months} months. Total interest ${formatInr(totalInterest)}, total payment ${formatInr(totalPayment)}.`,
      emi,
      months,
      totalInterest: Math.round(totalInterest),
      totalPayment,
      interestShare: Math.round((totalInterest / (exact * months)) * 1000) / 10,
      schedule: schedule.map((s) => ({
        year: s.year,
        principalPaid: Math.round(s.principalPaid),
        interestPaid: Math.round(s.interestPaid),
        closingBalance: Math.round(s.closingBalance),
      })),
    };
  },
  examples: [
    {
      name: "₹50 lakh home loan, 8.5%, 20 years",
      input: { principal: 5_000_000, rate: 8.5, tenure: 20, tenureUnit: "years" },
      expect: (o: unknown) => (o as Out).emi === 43_391 && (o as Out).schedule.length === 20,
    },
    {
      name: "₹8 lakh car loan, 9.25%, 60 months",
      input: { principal: 800_000, rate: 9.25, tenure: 60, tenureUnit: "months" },
      expect: (o: unknown) => (o as Out).emi === 16_704,
    },
  ],
  related: ["sip-calculator", "fd-rd-calculator", "income-tax-calculator", "indian-number-format"],
  seo: {
    title: "EMI Calculator - home, car and personal loan EMI",
    description:
      "Calculate the monthly EMI, total interest and year-by-year amortisation for a home, car or personal loan from amount, rate and tenure. Runs in your browser.",
    intro:
      "Enter the loan amount, interest rate and tenure to get the EMI, total interest and how each year's payments split between interest and principal.",
    body: `## The EMI formula

Indian banks calculate EMIs on a reducing balance with monthly rests:

\`EMI = P × r × (1 + r)^n ÷ ((1 + r)^n − 1)\`

where **P** is the loan amount, **r** the monthly interest rate (annual rate ÷ 12 ÷ 100) and **n** the number of monthly instalments. A ₹50 lakh home loan at 8.5% for 20 years has r = 0.0070833 and n = 240, which gives an EMI of **₹43,391**. Over 20 years you pay about ₹54.1 lakh in interest, more than the loan itself.

## Where your EMI goes

Each month, interest is charged on the outstanding balance, and the rest of the EMI repays principal. Early on the balance is high, so most of the EMI is interest: in the first year of the example above, about ₹4.2 lakh of the ₹5.2 lakh paid is interest. The year-by-year table shows the shift, which is why **prepaying early** saves far more interest than prepaying late.

## Rate, tenure and total cost

- A longer tenure lowers the EMI but raises the total interest sharply: the same ₹50 lakh at 8.5% costs ₹49,237 a month over 15 years with about ₹38.6 lakh of interest, against ₹43,391 and ₹54.1 lakh over 20 years.
- Most home loans in India are floating-rate, linked to an external benchmark such as the RBI repo rate. When rates change, banks usually change the tenure and keep the EMI, so check your statement after a rate move.

## Notes

Actual EMIs can differ by a rupee or two because of rounding and because some lenders charge interest for broken periods before the first EMI. Processing fees, insurance and GST on fees are not included. For tax, interest on a self-occupied home loan is deductible up to ₹2 lakh a year in the old regime only; compare both regimes with the [income tax calculator](/tools/income-tax-calculator/).`,
    faq: [
      {
        q: "How is EMI calculated?",
        a: "EMI = P × r × (1+r)^n ÷ ((1+r)^n − 1), with r the monthly rate and n the number of months. It keeps the instalment equal while the interest share falls each month.",
      },
      {
        q: "Is it better to reduce EMI or tenure after a prepayment?",
        a: "Reducing the tenure saves more interest; reducing the EMI eases monthly cash flow. The earlier you prepay, the more interest you save either way.",
      },
      { q: "Does the EMI include processing fees or insurance?", a: "No. It covers principal and interest only." },
      { q: "Is anything uploaded?", a: "No. The calculation runs in your browser." },
    ],
  },
  references: [{ label: "RBI: guidelines on floating-rate loans (EMI resetting)", url: "https://www.rbi.org.in/" }],
  since: "2026-12-11",
});
