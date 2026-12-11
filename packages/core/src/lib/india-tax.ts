/**
 * Indian personal income tax for one tax year. All rules live in RULES so a new Budget is a one-place
 * change. FY 2026-27 is the first year under the Income-tax Act, 2025 (in force from 1 April 2026);
 * the Budget of February 2026 kept the new-regime slabs, rebate and standard deduction from FY 2025-26.
 */

export type Regime = "new" | "old";
export type AgeBand = "below-60" | "60-80" | "80-plus";

interface Slab {
  upTo: number; // inclusive upper bound of taxable income for this rate (Infinity for the top slab)
  rate: number;
}

export const TAX_YEAR = "FY 2026-27";

export const RULES = {
  new: {
    slabs: [
      { upTo: 400_000, rate: 0 },
      { upTo: 800_000, rate: 0.05 },
      { upTo: 1_200_000, rate: 0.1 },
      { upTo: 1_600_000, rate: 0.15 },
      { upTo: 2_000_000, rate: 0.2 },
      { upTo: 2_400_000, rate: 0.25 },
      { upTo: Number.POSITIVE_INFINITY, rate: 0.3 },
    ] as Slab[],
    standardDeduction: 75_000,
    rebateLimit: 1_200_000, // taxable income up to this pays no tax (rebate up to ₹60,000)
    rebateMax: 60_000,
    // Surcharge is capped at 25% in the new regime.
    surcharge: [
      { above: 5_000_000, rate: 0.1 },
      { above: 10_000_000, rate: 0.15 },
      { above: 20_000_000, rate: 0.25 },
    ],
  },
  old: {
    slabsByAge: {
      "below-60": [
        { upTo: 250_000, rate: 0 },
        { upTo: 500_000, rate: 0.05 },
        { upTo: 1_000_000, rate: 0.2 },
        { upTo: Number.POSITIVE_INFINITY, rate: 0.3 },
      ],
      "60-80": [
        { upTo: 300_000, rate: 0 },
        { upTo: 500_000, rate: 0.05 },
        { upTo: 1_000_000, rate: 0.2 },
        { upTo: Number.POSITIVE_INFINITY, rate: 0.3 },
      ],
      "80-plus": [
        { upTo: 500_000, rate: 0 },
        { upTo: 1_000_000, rate: 0.2 },
        { upTo: Number.POSITIVE_INFINITY, rate: 0.3 },
      ],
    } as Record<AgeBand, Slab[]>,
    standardDeduction: 50_000,
    rebateLimit: 500_000,
    rebateMax: 12_500,
    surcharge: [
      { above: 5_000_000, rate: 0.1 },
      { above: 10_000_000, rate: 0.15 },
      { above: 20_000_000, rate: 0.25 },
      { above: 50_000_000, rate: 0.37 },
    ],
    limit80C: 150_000,
    limitHomeLoanInterest: 200_000,
  },
  cess: 0.04,
} as const;

export interface TaxInput {
  /** Gross annual income (salary before deductions, or total income for non-salaried). */
  income: number;
  salaried: boolean;
  age: AgeBand;
  /** Old regime only. */
  deduction80C?: number;
  deduction80D?: number;
  hraExemption?: number;
  homeLoanInterest?: number;
  otherDeductions?: number;
  /** Employer's NPS contribution, deductible in both regimes. */
  employerNps?: number;
}

export interface TaxResult {
  regime: Regime;
  grossIncome: number;
  deductions: { label: string; amount: number }[];
  taxableIncome: number;
  slabs: { range: string; rate: string; tax: number }[];
  taxOnSlabs: number;
  rebate: number;
  surcharge: number;
  cess: number;
  totalTax: number;
  effectiveRate: number;
  monthlyTax: number;
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const round = (n: number) => Math.round(n);

function slabTax(taxable: number, slabs: Slab[]) {
  let prev = 0;
  let total = 0;
  const rows: TaxResult["slabs"] = [];
  for (const s of slabs) {
    if (taxable <= prev) break;
    const portion = Math.min(taxable, s.upTo) - prev;
    const tax = portion * s.rate;
    total += tax;
    rows.push({
      range: Number.isFinite(s.upTo) ? `${inr(prev)} - ${inr(s.upTo)}` : `above ${inr(prev)}`,
      rate: `${s.rate * 100}%`,
      tax: round(tax),
    });
    prev = s.upTo;
  }
  return { total, rows };
}

/** Surcharge with marginal relief: crossing a threshold can't cost more than the income above it. */
function surchargeWithRelief(taxable: number, tax: number, slabs: Slab[], bands: readonly { above: number; rate: number }[]) {
  const band = [...bands].reverse().find((b) => taxable > b.above);
  if (!band) return 0;
  const surcharge = tax * band.rate;
  // Tax + surcharge at the threshold itself (with the lower band's surcharge rate).
  const lower = [...bands].reverse().find((b) => band.above > b.above);
  const atThreshold = slabTax(band.above, slabs).total;
  const maxTotal = atThreshold * (1 + (lower?.rate ?? 0)) + (taxable - band.above);
  return Math.max(0, Math.min(surcharge, maxTotal - tax));
}

export function computeTax(regime: Regime, input: TaxInput): TaxResult {
  const deductions: { label: string; amount: number }[] = [];
  const add = (label: string, amount: number | undefined, cap = Number.POSITIVE_INFINITY) => {
    const a = Math.max(0, Math.min(amount ?? 0, cap));
    if (a > 0) deductions.push({ label, amount: round(a) });
  };
  if (regime === "new") {
    if (input.salaried) add("Standard deduction", RULES.new.standardDeduction);
    add("Employer NPS contribution", input.employerNps);
  } else {
    if (input.salaried) add("Standard deduction", RULES.old.standardDeduction);
    add("HRA exemption", input.hraExemption);
    add("80C (PF, PPF, ELSS, life insurance…)", input.deduction80C, RULES.old.limit80C);
    add("80D (health insurance)", input.deduction80D);
    add("Home loan interest (self-occupied)", input.homeLoanInterest, RULES.old.limitHomeLoanInterest);
    add("Employer NPS contribution", input.employerNps);
    add("Other deductions", input.otherDeductions);
  }
  const totalDeductions = deductions.reduce((n, d) => n + d.amount, 0);
  const taxable = Math.max(0, Math.floor(input.income - totalDeductions));
  const slabs = regime === "new" ? RULES.new.slabs : RULES.old.slabsByAge[input.age];
  const { total: onSlabs, rows } = slabTax(taxable, slabs);
  const r = regime === "new" ? RULES.new : RULES.old;

  // Rebate for resident individuals; in the new regime marginal relief keeps tax ≤ income above the limit.
  let rebate = 0;
  if (taxable <= r.rebateLimit) rebate = Math.min(onSlabs, r.rebateMax);
  else if (regime === "new" && onSlabs > taxable - r.rebateLimit) rebate = onSlabs - (taxable - r.rebateLimit);
  const afterRebate = onSlabs - rebate;
  const surcharge = afterRebate > 0 ? surchargeWithRelief(taxable, afterRebate, slabs, r.surcharge) : 0;
  const cess = (afterRebate + surcharge) * RULES.cess;
  const total = round(afterRebate + surcharge + cess);
  return {
    regime,
    grossIncome: round(input.income),
    deductions,
    taxableIncome: taxable,
    slabs: rows,
    taxOnSlabs: round(onSlabs),
    rebate: round(rebate),
    surcharge: round(surcharge),
    cess: round(cess),
    totalTax: total,
    effectiveRate: input.income > 0 ? Math.round((total / input.income) * 10_000) / 100 : 0,
    monthlyTax: round(total / 12),
  };
}

export { inr as formatInr };
