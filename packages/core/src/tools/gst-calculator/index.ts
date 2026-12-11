import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

type Out = { base: number; gst: number; total: number; cgst: number; sgst: number; igst: number };
const r2 = (n: number) => Math.round(n * 100) / 100;

export default defineTool({
  id: "gst-calculator",
  name: "GST Calculator (Add or Remove GST)",
  short: "Add GST to a price or remove it from an inclusive one, with the CGST, SGST or IGST split.",
  category: "india",
  keywords: [
    "gst calculator",
    "gst calculator india",
    "remove gst from price",
    "add gst",
    "cgst sgst calculator",
    "igst calculator",
    "gst inclusive price",
    "reverse gst",
  ],
  aliases: ["gst-calc"],
  runtime: "pure",
  input: z.object({
    amount: z.number().min(0).default(10_000).describe("Amount in ₹"),
    rate: z.number().min(0).max(100).default(18).describe("GST rate in % (slabs: 0, 5, 18, 40; gold and silver 3)"),
    mode: z.enum(["add", "remove"]).default("add").describe("add: amount excludes GST · remove: amount already includes GST"),
    supply: z
      .enum(["intra-state", "inter-state"])
      .default("intra-state")
      .describe("intra-state: CGST + SGST (or UTGST) · inter-state: IGST"),
  }),
  output: z.object({
    summary: z.string(),
    base: z.number().describe("Taxable value, before GST"),
    gst: z.number().describe("Total GST"),
    total: z.number().describe("Price including GST"),
    cgst: z.number(),
    sgst: z.number().describe("SGST, or UTGST in a union territory"),
    igst: z.number(),
    warnings: z.array(z.string()),
  }),
  primary: "amount",
  run({ amount, rate, mode, supply }) {
    if (!Number.isFinite(amount)) throw new ToolError("bad_amount", "Enter an amount in rupees.");
    const warnings: string[] = [];
    if (rate === 12 || rate === 28)
      warnings.push(
        `${rate}% was a GST slab until 21 September 2025. Since GST 2.0 (22 September 2025) most goods are taxed at 5%, 18% or 40%; check the current rate for your item.`,
      );
    const base = mode === "add" ? amount : amount / (1 + rate / 100);
    const gst = mode === "add" ? (amount * rate) / 100 : amount - base;
    const total = base + gst;
    const half = r2(gst / 2);
    const inter = supply === "inter-state";
    const o = {
      base: r2(base),
      gst: r2(gst),
      total: r2(total),
      cgst: inter ? 0 : half,
      sgst: inter ? 0 : r2(r2(gst) - half),
      igst: inter ? r2(gst) : 0,
    };
    const split = inter ? `IGST ${formatInrPaise(o.igst)}` : `CGST ${formatInrPaise(o.cgst)} + SGST ${formatInrPaise(o.sgst)}`;
    return {
      summary:
        mode === "add"
          ? `${formatInrPaise(o.base)} + ${rate}% GST (${split}) = ${formatInrPaise(o.total)}`
          : `${formatInrPaise(o.total)} includes ${formatInrPaise(o.gst)} GST at ${rate}% (${split}); the price before GST is ${formatInrPaise(o.base)}`,
      ...o,
      warnings,
    };
  },
  examples: [
    {
      name: "Add 18% GST to ₹10,000 (same state)",
      input: { amount: 10_000, rate: 18, mode: "add", supply: "intra-state" },
      expect: (o: unknown) => {
        const r = o as Out;
        return r.total === 11_800 && r.cgst === 900 && r.sgst === 900 && r.igst === 0;
      },
    },
    {
      name: "Remove 18% GST from ₹1,180 (other state)",
      input: { amount: 1180, rate: 18, mode: "remove", supply: "inter-state" },
      expect: (o: unknown) => (o as Out).base === 1000 && (o as Out).igst === 180,
    },
    {
      name: "Gold jewellery at 3%",
      input: { amount: 75_000, rate: 3, mode: "add" },
      expect: (o: unknown) => (o as Out).total === 77_250,
    },
  ],
  related: ["gstin-validator", "indian-number-format", "income-tax-calculator", "upi-link-generator"],
  seo: {
    title: "GST Calculator - add or remove GST, CGST/SGST/IGST",
    description:
      "Add GST to a price or remove it from a GST-inclusive amount at 5%, 18%, 40% or any rate, with the CGST + SGST or IGST split. Free, runs in your browser.",
    intro:
      "Enter an amount and a GST rate to add GST or take it out of an inclusive price, with the CGST, SGST and IGST amounts for your invoice.",
    body: `## How GST is calculated

**Adding GST** (the amount excludes tax): GST = amount × rate ÷ 100, and the price including GST is amount + GST. ₹10,000 at 18% is ₹1,800 GST, ₹11,800 in total.

**Removing GST** (the amount already includes tax): the taxable value is amount ÷ (1 + rate ÷ 100), and GST is the difference. ₹1,180 at 18% is ₹1,000 plus ₹180 GST. A common mistake is to take 18% of ₹1,180 (₹212.40), which overstates the tax: GST is 18% of the *taxable value*, not of the total.

## CGST, SGST and IGST

- **Intra-state supply** (seller and place of supply in the same state): GST is split equally into **CGST** (central) and **SGST** (state), or **UTGST** in a union territory without a legislature. 18% becomes 9% + 9%.
- **Inter-state supply** (different states, and imports): the whole amount is **IGST**, collected by the centre.

The split doesn't change the total, but your invoice and GSTR-1 must show the right components, and input tax credit is set off in a fixed order (IGST first).

## GST rates after GST 2.0

From **22 September 2025**, the GST Council's reform replaced the four main slabs (5%, 12%, 18%, 28%) with two, **5% and 18%**, plus a **40%** rate for luxury and sin goods. Essentials remain at 0%, and a few items keep special rates, such as 3% on gold, silver and jewellery and 0.25% on rough diamonds. If you enter 12% or 28%, the tool calculates it but reminds you to check the current rate for the item, since most goods in those slabs moved.

Amounts are rounded to the paisa, with CGST and SGST each half of the GST; where the GST has an odd paisa, SGST takes the remainder so the parts always add up to the total.

## Before you file

This calculator does the arithmetic. Which rate applies depends on the HSN or SAC code of your goods or services, and place-of-supply rules decide whether a sale is intra- or inter-state. Check the current rate notification or the CBIC rate finder for your item, and validate your customer's GSTIN with the [GSTIN validator](/tools/gstin-validator/) before raising an invoice.`,
    faq: [
      {
        q: "How do I remove 18% GST from a price?",
        a: "Divide the price by 1.18 to get the value before GST; the difference is the GST. For ₹1,180 that's ₹1,000 plus ₹180 GST.",
      },
      {
        q: "When do I charge CGST and SGST instead of IGST?",
        a: "CGST + SGST for supplies within the same state (or UTGST in a union territory), IGST for supplies between states and for imports.",
      },
      {
        q: "What are the GST slabs now?",
        a: "Since 22 September 2025, mainly 5% and 18%, with 40% for luxury and sin goods, 0% for essentials, and special rates such as 3% for gold and silver.",
      },
      { q: "Is anything uploaded?", a: "No. The calculation runs in your browser." },
    ],
  },
  references: [
    { label: "CBIC: GST rates for goods and services", url: "https://cbic-gst.gov.in/gst-goods-services-rates.html" },
    { label: "GST Council", url: "https://gstcouncil.gov.in/" },
  ],
  since: "2026-12-11",
});

function formatInrPaise(n: number): string {
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}
