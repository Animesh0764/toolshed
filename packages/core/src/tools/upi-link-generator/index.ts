import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const VPA = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,63}$/;

/** Percent-encode a UPI parameter value; @ stays literal in the VPA, as UPI apps expect. */
const enc = (v: string, keepAt = false) => {
  const e = encodeURIComponent(v);
  return keepAt ? e.replace(/%40/g, "@") : e;
};

export default defineTool({
  id: "upi-link-generator",
  name: "UPI Payment Link & QR Generator",
  short: "Build upi://pay payment links and QR codes from a UPI ID, amount and note.",
  category: "india",
  keywords: [
    "upi link generator",
    "upi qr code generator",
    "upi payment link",
    "upi://pay",
    "upi deep link",
    "create upi qr",
    "upi intent link",
  ],
  aliases: ["upi", "upi-qr"],
  runtime: "pure",
  input: z.object({
    vpa: z.string().describe("Payee UPI ID (VPA)").meta({ widget: "text", placeholder: "shop@okicici" }),
    name: z.string().default("").describe("Payee name").meta({ widget: "text", placeholder: "Asha Stores" }),
    amount: z
      .string()
      .default("")
      .describe("Amount in ₹ (leave empty to let the payer enter it)")
      .meta({ widget: "text", placeholder: "499.00" }),
    note: z.string().max(80).default("").describe("Note shown to the payer").meta({ widget: "text", placeholder: "Order #1042" }),
    reference: z.string().max(35).default("").describe("Transaction reference (tr), for merchants").meta({ widget: "text" }),
    merchantCode: z.string().default("").describe("Merchant category code (mc), 4 digits").meta({ widget: "text" }),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean(),
    link: z.string(),
    qrSvg: z.string().describe("QR code for the link, as SVG"),
    params: z.array(z.object({ param: z.string(), value: z.string(), meaning: z.string() })),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "vpa",
  async run({ vpa: rawVpa, name, amount, note, reference, merchantCode }) {
    const vpa = rawVpa.trim();
    if (!vpa)
      throw new ToolError("empty_input", "Enter the payee's UPI ID.", {
        hint: "A UPI ID looks like name@bank, for example shop@okicici.",
      });
    const reasons: string[] = [];
    const warnings: string[] = [];
    if (!VPA.test(vpa))
      reasons.push(
        "That doesn't look like a UPI ID: it should be handle@provider, such as shop@okicici, using letters, digits, . - and _.",
      );
    if (vpa !== vpa.toLowerCase()) warnings.push("UPI IDs are case-insensitive; most apps show them in lowercase.");

    let am = "";
    if (amount.trim()) {
      const a = amount.trim().replace(/^₹\s*/, "").replace(/,/g, "");
      if (!/^\d+(\.\d{1,2})?$/.test(a))
        reasons.push("The amount must be a number with at most 2 decimal places, such as 499 or 499.50.");
      else if (Number(a) <= 0) reasons.push("The amount must be greater than zero.");
      else {
        am = Number(a).toFixed(2);
        if (Number(a) > 100000)
          warnings.push(
            "Above ₹1,00,000: the standard UPI per-transaction limit. Some categories (tax, hospitals, education, IPOs) allow more, but many payers' apps will refuse.",
          );
      }
    }
    if (merchantCode && !/^\d{4}$/.test(merchantCode))
      reasons.push("The merchant category code (mc) must be 4 digits, such as 5411 for grocery stores.");
    if (merchantCode && !reference)
      warnings.push("Merchant payments (with mc) normally also carry a transaction reference (tr).");
    if (!name.trim())
      warnings.push(
        "Add the payee name (pn): apps show it on the confirmation screen, and payers may not trust a payment without it.",
      );
    if (/\b(otp|pin|password)\b/i.test(note))
      warnings.push("Never ask for a UPI PIN or OTP in a payment note: receiving money never requires a PIN.");

    const params: { param: string; value: string; meaning: string }[] = [];
    const add = (param: string, value: string, meaning: string) => {
      if (value) params.push({ param, value, meaning });
    };
    add("pa", vpa, "payee address (UPI ID)");
    add("pn", name.trim(), "payee name");
    add("am", am, "amount in rupees");
    add("cu", "INR", "currency");
    add("tn", note.trim(), "transaction note");
    add("tr", reference.trim(), "transaction reference");
    add("mc", merchantCode.trim(), "merchant category code");
    const link = `upi://pay?${params.map((p) => `${p.param}=${enc(p.value, p.param === "pa")}`).join("&")}`;

    const { renderSVG } = await import("uqr");
    const qrSvg = renderSVG(link, { ecc: "M", border: 2, pixelSize: 8 });
    const valid = reasons.length === 0;
    return {
      summary: valid ? `Pay ${name.trim() || vpa}${am ? ` ₹${am}` : " (payer enters amount)"}` : `Invalid: ${reasons[0]}`,
      valid,
      link,
      qrSvg,
      params,
      reasons,
      warnings,
    };
  },
  examples: [
    {
      name: "Shop payment with amount",
      input: { vpa: "ashastores@okicici", name: "Asha Stores", amount: "499.5", note: "Order #1042" },
      expect: (o: unknown) => {
        const out = o as { valid: boolean; link: string; qrSvg: string };
        return (
          out.valid &&
          out.link === "upi://pay?pa=ashastores@okicici&pn=Asha%20Stores&am=499.50&cu=INR&tn=Order%20%231042" &&
          out.qrSvg.startsWith("<svg")
        );
      },
    },
    {
      name: "Open amount (payer types it)",
      input: { vpa: "ravi.k@ybl", name: "Ravi Kumar" },
      expect: (o: unknown) => (o as { link: string }).link === "upi://pay?pa=ravi.k@ybl&pn=Ravi%20Kumar&cu=INR",
    },
  ],
  related: ["gstin-validator", "indian-number-format", "url-encoder", "query-string-parser"],
  references: [{ label: "NPCI: UPI Linking Specifications", url: "https://www.npci.org.in/what-we-do/upi/upi-ecosystem" }],
  seo: {
    title: "UPI Payment Link & QR Code Generator",
    description:
      "Create a upi://pay link and a scannable QR code from a UPI ID, name, amount and note. Works with GPay, PhonePe, Paytm and BHIM. Generated in your browser.",
    intro:
      "Enter a UPI ID, and optionally a name, amount and note, to get a UPI payment link and a QR code customers can scan with any UPI app. Nothing is sent to a server.",
    body: `## What this tool does

UPI apps understand a standard payment URI, \`upi://pay?…\`, defined in NPCI's UPI linking specification. Opening the link on a phone (or scanning it as a QR code) launches the payer's UPI app with the payee, amount and note already filled in; the payer only confirms with their UPI PIN. This tool builds that link from your inputs, validates them, and renders a QR code as an SVG you can download, print or embed.

## Parameters

| Parameter | Meaning | Notes |
| --- | --- | --- |
| \`pa\` | Payee UPI ID | Required, such as \`shop@okicici\` |
| \`pn\` | Payee name | Shown on the confirmation screen |
| \`am\` | Amount | Two decimals; omit it to let the payer type the amount |
| \`cu\` | Currency | Always \`INR\` |
| \`tn\` | Note | Shown to the payer and in both parties' history |
| \`tr\` | Transaction reference | Your order or invoice ID, used by merchants to reconcile |
| \`mc\` | Merchant category code | Four digits, for registered merchants |

Values are percent-encoded so spaces, \`#\` and \`&\` in names and notes can't break the link, and the \`@\` in the UPI ID is left as is, which every UPI app accepts.

## Using it on a website

On Android and iOS, a plain HTML link with this \`href\` opens the installed UPI app. On a desktop there's no UPI app to open, so show the QR code instead and let the customer scan it with their phone. For a shop counter, print the QR without an amount so customers enter their own.

## Checks

The tool validates the UPI ID format, the amount (positive, at most two decimals) and the merchant code, and warns when the amount exceeds the usual ₹1 lakh per-transaction limit, when the payee name is missing, or when a note mentions a PIN or OTP, a hallmark of payment scams: receiving money never requires a PIN.

## What it doesn't do

A link can't prove the UPI ID exists or belongs to the name you typed. The payer's app shows the registered name of the VPA before they pay, which is the real check. For collecting payments with confirmation webhooks, use a payment gateway.`,
    faq: [
      {
        q: "Does the UPI link work in GPay, PhonePe and Paytm?",
        a: "Yes. upi://pay is the NPCI standard, so any UPI app that handles payment intents opens it, and all of them can scan the QR code.",
      },
      {
        q: "Can I make a UPI QR code without a fixed amount?",
        a: "Yes. Leave the amount empty; the payer's app will ask them to enter it. That's the usual setup for a shop counter QR.",
      },
      {
        q: "Is it safe to share a UPI payment link?",
        a: "A link only lets people pay you; it can't take money from you. Never share your UPI PIN, and be wary of anyone asking you to scan a QR code or enter a PIN to receive money.",
      },
    ],
  },
  since: "2026-12-05",
});
