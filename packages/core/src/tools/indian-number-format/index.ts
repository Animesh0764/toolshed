import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const ONES = [
  "",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

const UNITS: [RegExp, bigint, number][] = [
  // [pattern, multiplier, decimals of the multiplier's power of ten]
  [/^(k|thousand|thousands)$/i, 1_000n, 3],
  [/^(l|lac|lacs|lakh|lakhs)$/i, 100_000n, 5],
  [/^(cr|crs|crore|crores)$/i, 10_000_000n, 7],
  [/^(m|mn|million|millions)$/i, 1_000_000n, 6],
  [/^(b|bn|billion|billions)$/i, 1_000_000_000n, 9],
];

function below1000(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} hundred`);
    n %= 100;
  }
  if (n >= 20) parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : ""));
  else if (n > 0) parts.push(ONES[n] as string);
  return parts.join(" ");
}

/** Indian-system words: crore, lakh, thousand, hundred (crore part recurses: "one lakh crore"). */
export function words(n: bigint): string {
  if (n === 0n) return "zero";
  const parts: string[] = [];
  const crore = n / 10_000_000n;
  let rest = Number(n % 10_000_000n);
  if (crore > 0n) parts.push(`${words(crore)} crore`);
  const lakh = Math.floor(rest / 100_000);
  rest %= 100_000;
  if (lakh) parts.push(`${below1000(lakh)} lakh`);
  const thousand = Math.floor(rest / 1000);
  rest %= 1000;
  if (thousand) parts.push(`${below1000(thousand)} thousand`);
  if (rest) parts.push(below1000(rest));
  return parts.join(" ");
}

export function groupIndian(intDigits: string): string {
  if (intDigits.length <= 3) return intDigits;
  const last3 = intDigits.slice(-3);
  const rest = intDigits.slice(0, -3);
  return `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}`;
}
const groupIntl = (d: string) => d.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** Parse "12,34,567.89", "1.5 crore", "₹ 2.3 Cr", "-50k" into an exact decimal (digits scaled by 10^scale). */
function parse(raw: string): { value: bigint; scale: number } {
  let s = raw
    .trim()
    .replace(/^(₹|rs\.?|inr)\s*/i, "")
    .replace(/\/-$/, "")
    .trim();
  if (!s) throw new ToolError("empty_input", "Enter a number.", { hint: "For example 1234567.89, 12,34,567 or 1.5 crore." });
  let mult = 1n;
  let multScale = 0;
  const unit = /^(.*?)\s*([a-z]+)\.?$/i.exec(s);
  if (unit && !/^[\d.,\s-]*e\d*$/i.test(s)) {
    const u = UNITS.find(([re]) => re.test(unit[2] as string));
    if (!u)
      throw new ToolError("unknown_unit", `Unknown unit "${unit[2]}".`, {
        hint: "Use thousand (k), lakh (L), crore (Cr), million or billion.",
      });
    mult = u[1];
    multScale = u[2];
    s = (unit[1] as string).trim();
  }
  const m = /^(-?)(\d[\d,\s]*)?(?:\.(\d+))?$/.exec(s.replace(/\s+/g, ""));
  if (!m || (!m[2] && !m[3]))
    throw new ToolError("not_a_number", `"${raw.trim()}" isn't a number.`, {
      hint: "Use digits with optional commas and a decimal point, such as 12,34,567.89.",
    });
  const int = (m[2] ?? "0").replace(/[,\s]/g, "");
  const frac = m[3] ?? "";
  let value = BigInt(int + frac) * mult;
  let scale = frac.length;
  // With a unit, "1.5 crore" is a whole number: drop the decimals the multiplier absorbed.
  while (multScale > 0 && scale > 0 && value % 10n === 0n) {
    value /= 10n;
    scale--;
  }
  if (m[1]) value = -value;
  return { value, scale };
}

const toDigits = (v: bigint, scale: number) => {
  const neg = v < 0n;
  const s = (neg ? -v : v).toString().padStart(scale + 1, "0");
  return { neg, int: scale ? s.slice(0, -scale) : s, frac: scale ? s.slice(-scale) : "" };
};

const title = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

export default defineTool({
  id: "indian-number-format",
  name: "Indian Number Format (Lakh & Crore)",
  short: "Format numbers in lakh/crore (12,34,567), convert them to words, and read 1.5 crore back.",
  category: "india",
  keywords: [
    "lakh crore converter",
    "indian number format",
    "number to words in rupees",
    "crore to million",
    "amount in words",
    "12,34,567 format",
    "cheque amount in words",
  ],
  aliases: ["lakh", "crore", "inr", "amount-words"],
  runtime: "pure",
  input: z.object({
    value: z
      .string()
      .describe("Number, with optional ₹, commas or unit")
      .meta({ widget: "text", placeholder: "12345678.5 · 1.5 crore · ₹ 2,50,000" }),
    currency: z.boolean().default(true).describe("Rupees and paise in words"),
  }),
  output: z.object({
    summary: z.string(),
    indian: z.string().describe("Lakh/crore grouping"),
    international: z.string().describe("Thousand/million grouping"),
    words: z.string(),
    cheque: z.string().describe("Cheque style: Title Case, ending in Only"),
    short: z.string().describe("Short form in Cr / L / K"),
    internationalSize: z.string().describe("Approximate size in millions/billions"),
    warnings: z.array(z.string()),
  }),
  primary: "value",
  async run({ value: raw, currency }) {
    const { value, scale } = parse(raw);
    const warnings: string[] = [];
    const { neg, int, frac } = toDigits(value, scale);
    const sign = neg ? "-" : "";
    const indian = `${sign}${groupIndian(int)}${frac ? `.${frac}` : ""}`;
    const international = `${sign}${groupIntl(int)}${frac ? `.${frac}` : ""}`;

    // Words: rupees + paise (rounded half up to 2 decimals) or plain decimal digits.
    let rupees = BigInt(int);
    let paise = 0;
    if (currency && frac) {
      const p = Number(`${frac.padEnd(3, "0").slice(0, 3)}`);
      paise = Math.round(p / 10);
      if (frac.length > 2) warnings.push("Rounded to 2 decimal places (paise) for words.");
      if (paise === 100) {
        rupees += 1n;
        paise = 0;
      }
    }
    let w: string;
    if (currency) {
      w = `${words(rupees)} rupee${rupees === 1n ? "" : "s"}${paise ? ` and ${below1000(paise)} paise` : ""}`;
    } else {
      w = words(rupees) + (frac ? ` point ${[...frac].map((d) => (d === "0" ? "zero" : ONES[Number(d)])).join(" ")}` : "");
    }
    if (neg) w = `minus ${w}`;
    const cheque = currency
      ? `${title(`rupees ${words(rupees)}`)}${paise ? ` and ${title(below1000(paise))} Paise` : ""} Only`
      : title(w);

    const abs = Number(`${int}.${frac || "0"}`);
    const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
    const short =
      abs >= 1e7
        ? `${sign}₹${fmt(abs / 1e7)} Cr`
        : abs >= 1e5
          ? `${sign}₹${fmt(abs / 1e5)} L`
          : abs >= 1e3
            ? `${sign}₹${fmt(abs / 1e3)}K`
            : `${sign}₹${fmt(abs)}`;
    const intl =
      abs >= 1e12
        ? `${fmt(abs / 1e12)} trillion`
        : abs >= 1e9
          ? `${fmt(abs / 1e9)} billion`
          : abs >= 1e6
            ? `${fmt(abs / 1e6)} million`
            : abs >= 1e3
              ? `${fmt(abs / 1e3)} thousand`
              : fmt(abs);
    if (int.length > 15)
      warnings.push("Short forms are approximate for numbers this large; the grouped digits and words are exact.");
    return {
      summary: `${currency ? "₹" : ""}${indian} · ${short.replace(/^-?₹/, (m) => (currency ? m : m.replace("₹", "")))}`,
      indian,
      international,
      words: w.charAt(0).toUpperCase() + w.slice(1),
      cheque,
      short: currency ? short : short.replace("₹", ""),
      internationalSize: `${sign}${intl}`,
      warnings,
    };
  },
  examples: [
    {
      name: "Amount in words",
      input: { value: "123456789.50" },
      expect: {
        summary: "₹12,34,56,789.50 · ₹12.35 Cr",
        indian: "12,34,56,789.50",
        international: "123,456,789.50",
        words: "Twelve crore thirty four lakh fifty six thousand seven hundred eighty nine rupees and fifty paise",
        cheque: "Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine and Fifty Paise Only",
        short: "₹12.35 Cr",
        internationalSize: "123.46 million",
        warnings: [],
      },
    },
    {
      name: "1.5 crore",
      input: { value: "1.5 crore" },
      expect: {
        summary: "₹1,50,00,000 · ₹1.5 Cr",
        indian: "1,50,00,000",
        international: "15,000,000",
        words: "One crore fifty lakh rupees",
        cheque: "Rupees One Crore Fifty Lakh Only",
        short: "₹1.5 Cr",
        internationalSize: "15 million",
        warnings: [],
      },
    },
    {
      name: "Lakh crore (no currency)",
      input: { value: "2500000000000", currency: false },
      expect: (o: unknown) =>
        (o as { words: string; indian: string }).words === "Two lakh fifty thousand crore" &&
        (o as { indian: string }).indian === "25,00,00,00,00,000",
    },
  ],
  related: ["gstin-validator", "upi-link-generator", "number-base", "timestamp-converter"],
  seo: {
    title: "Lakh & Crore Converter - Indian number format in words",
    description:
      "Format numbers the Indian way (12,34,56,789), write rupee amounts in words for cheques and invoices, and convert lakh and crore to million and billion.",
    intro:
      "Type an amount to see it with lakh and crore commas, in words (rupees and paise), in cheque style and as Cr / L short forms. You can also type 1.5 crore or 25 lakh to get the full number.",
    body: `## What this tool does

India groups digits differently from most of the world: the last three digits form one group, and every two digits after that form another. 123,456,789 becomes **12,34,56,789**: 12 crore, 34 lakh, 56 thousand, 789. This tool converts any number to that format and back, and writes it in words.

- **Indian grouping**: \`12,34,56,789.50\`
- **International grouping**: \`123,456,789.50\`
- **Words**: twelve crore thirty four lakh … and fifty paise
- **Cheque style**: "Rupees Twelve Crore … Only", as written on cheques, invoices and agreements
- **Short form**: ₹12.35 Cr, ₹4.5 L, ₹12K
- **International size**: 123.46 million

## Lakh and crore

| Indian | Number | International |
| --- | --- | --- |
| 1 thousand | 1,000 | 1 thousand |
| 1 lakh | 1,00,000 | 100 thousand |
| 10 lakh | 10,00,000 | 1 million |
| 1 crore | 1,00,00,000 | 10 million |
| 100 crore | 1,00,00,00,000 | 1 billion |
| 1 lakh crore | 1,00,00,00,00,000 | 1 trillion |

Above a crore, the count of crores is itself written the Indian way, so 2.5 trillion is "two lakh fifty thousand crore", the form used in Union Budget figures.

## Input you can paste

Digits with or without commas, a leading \`₹\`, \`Rs.\` or \`INR\`, a trailing \`/-\`, and units: \`k\` / thousand, \`L\` / lakh / lac, \`Cr\` / crore, million and billion. \`1.5 crore\`, \`₹ 2,50,000/-\` and \`45L\` all work. Arithmetic is exact (BigInt), so large amounts and paise never pick up floating-point errors.

## Rupees and paise

With currency on, decimals are rounded half-up to two places and written as paise ("and fifty paise"), as banks expect. Turn it off to read decimals digit by digit ("point five zero").

## Common mistakes

- **Mixing systems**: 10,000,000 and 1,00,00,000 are the same number. Writing 1,000,000 and calling it "10 lakh" is right; calling it "1 crore" is off by ten.
- **Million vs crore**: a crore is ten million, not one million, so "₹5 crore" is ₹50 million, roughly $600,000, not $60,000.
- **Lakh spellings**: "lac", "lacs" and "lakhs" all appear on documents; they mean the same thing, and the tool accepts each of them.
- **Words on cheques**: banks expect the amount in words to match the figures exactly, so generate them rather than typing them by hand.

## For developers

\`Intl.NumberFormat("en-IN")\` gives the grouping in JavaScript, and Python's \`babel\` library supports \`locale="en_IN"\`. For words, this tool's CLI is handy in scripts: \`toolshed lakh 2500000 --json\`.`,
    faq: [
      {
        q: "How many lakhs make a crore?",
        a: "100 lakh = 1 crore = 1,00,00,000 = 10 million.",
      },
      {
        q: "How do I write an amount in words on a cheque?",
        a: "Start with 'Rupees', write the amount in the Indian system (crore, lakh, thousand), add paise if any, and end with 'Only', for example 'Rupees Twelve Lakh Fifty Thousand Only'. The cheque style output does this for you.",
      },
      {
        q: "How do I convert crore to million?",
        a: "Multiply by 10: 1 crore = 10 million, so 1.5 crore = 15 million. 100 crore is 1 billion.",
      },
    ],
  },
  since: "2026-12-05",
});
