import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const BASES = { bin: 2, oct: 8, dec: 10, hex: 16, base36: 36 } as const;
const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";

function parseBig(digits: string, base: number): bigint {
  let n = 0n;
  const b = BigInt(base);
  for (let i = 0; i < digits.length; i++) {
    const d = DIGITS.indexOf((digits[i] as string).toLowerCase());
    if (d < 0 || d >= base)
      throw new ToolError("invalid_digit", `"${digits[i]}" isn't a valid base-${base} digit.`, {
        hint:
          base === 10
            ? "Use 0x, 0b or 0o for hex, binary or octal, or set the input base."
            : `Base ${base} uses ${DIGITS.slice(0, base)}.`,
        column: i + 1,
      });
    n = n * b + BigInt(d);
  }
  return n;
}

const group = (s: string, size: number, sep = " ") => {
  const pad = (size - (s.length % size)) % size;
  return ("0".repeat(pad) + s).match(new RegExp(`.{${size}}`, "g"))?.join(sep) ?? s;
};

export default defineTool({
  id: "number-base",
  name: "Number Base Converter",
  short: "Convert between binary, octal, decimal and hex with BigInt precision and two's complement.",
  category: "encoding",
  keywords: [
    "hex to decimal",
    "decimal to binary",
    "binary to hex",
    "number base converter",
    "two's complement",
    "hex converter",
    "base 36",
  ],
  aliases: ["base", "hex", "radix", "bin2hex"],
  runtime: "pure",
  input: z.object({
    value: z
      .string()
      .describe("Number (prefix 0x, 0b or 0o, or set the base)")
      .meta({ widget: "text", placeholder: "0xff · 255 · 0b1111_1111" }),
    from: z.enum(["auto", "bin", "oct", "dec", "hex", "base36"]).default("auto").describe("Input base"),
    customBase: z.number().int().min(2).max(36).default(36).describe("Also show the value in this base (2–36)"),
    group: z.boolean().default(false).describe("Group digits (binary by 4, hex by 2, decimal by 3)"),
  }),
  output: z.object({
    summary: z.string(),
    decimal: z.string(),
    hex: z.string(),
    binary: z.string(),
    octal: z.string(),
    custom: z.object({ base: z.number(), value: z.string() }),
    bitLength: z.number(),
    widths: z
      .array(z.object({ bits: z.number(), unsigned: z.string(), signed: z.string(), hex: z.string() }))
      .describe("How the value reads in fixed-width integers it fits"),
    warnings: z.array(z.string()),
  }),
  primary: "value",
  async run({ value, from, customBase, group: grouped }) {
    let s = value.trim().replace(/[_\s,']/g, "");
    if (!s) throw new ToolError("empty_input", "Input is empty.", { hint: "Enter a number such as 255, 0xff or 0b11111111." });
    const warnings: string[] = [];
    let neg = false;
    if (/^[-+]/.test(s)) {
      neg = s[0] === "-";
      s = s.slice(1);
    }
    let base: number;
    const prefix = /^0([xbo])/i.exec(s);
    if (prefix) {
      const p = (prefix[1] as string).toLowerCase();
      const pb = p === "x" ? 16 : p === "b" ? 2 : 8;
      if (from !== "auto" && BASES[from] !== pb) warnings.push(`The 0${p} prefix overrides the input base.`);
      base = pb;
      s = s.slice(2);
    } else if (from !== "auto") base = BASES[from];
    else if (/^\d+$/.test(s)) {
      base = 10;
      if (/^0\d/.test(s) && /^[0-7]+$/.test(s))
        warnings.push(
          "Leading zero: read as decimal. In C and older JavaScript a leading 0 means octal; use 0o or set the base.",
        );
    } else if (/^[0-9a-f]+$/i.test(s)) {
      base = 16;
      warnings.push("Read as hex because it contains a–f. Set the base if that's wrong.");
    } else if (/^[0-9a-z]+$/i.test(s)) base = 36;
    else base = 10;
    if (/^#[0-9a-f]+$/i.test(value.trim())) {
      base = 16;
      s = s.slice(1);
    }
    if (!s) throw new ToolError("empty_input", "Nothing after the prefix.", { hint: "Add digits after 0x, 0b or 0o." });

    const mag = parseBig(s, base);
    const n = neg ? -mag : mag;
    const abs = mag;
    const str = (b: number) => (neg && mag !== 0n ? "-" : "") + abs.toString(b);
    const bitLength = abs === 0n ? 0 : abs.toString(2).length;

    const widths: { bits: number; unsigned: string; signed: string; hex: string }[] = [];
    for (const bits of [8, 16, 32, 64, 128]) {
      const B = BigInt(bits);
      const size = 1n << B;
      const fits = neg ? abs <= size / 2n : abs < size;
      if (!fits) continue;
      const u = ((n % size) + size) % size;
      const signed = u >= size / 2n ? u - size : u;
      widths.push({
        bits,
        unsigned: u.toString(),
        signed: signed.toString(),
        hex: `0x${u.toString(16).padStart(bits / 4, "0")}`,
      });
      if (widths.length === 3) break;
    }
    if (abs > BigInt(Number.MAX_SAFE_INTEGER))
      warnings.push("Larger than 2^53 − 1: JavaScript numbers (and JSON.parse) can't hold this exactly. Use BigInt or a string.");

    const g = (v: string, size: number, sep?: string) =>
      grouped ? (v.startsWith("-") ? `-${group(v.slice(1), size, sep)}` : group(v, size, sep)) : v;
    const dec = grouped ? str(10).replace(/\B(?=(\d{3})+(?!\d))/g, ",") : str(10);
    const hex = g(str(16), 2);
    return {
      summary: `${dec} = 0x${hex.replace(/^-/, "")}${neg ? " (negative)" : ""} · ${bitLength} bit${bitLength === 1 ? "" : "s"} · read as base ${base}`,
      decimal: dec,
      hex,
      binary: g(str(2), 4),
      octal: str(8),
      custom: { base: customBase, value: str(customBase) },
      bitLength,
      widths,
      warnings,
    };
  },
  examples: [
    {
      name: "Hex to everything",
      input: { value: "0xff" },
      expect: {
        summary: "255 = 0xff · 8 bits · read as base 16",
        decimal: "255",
        hex: "ff",
        binary: "11111111",
        octal: "377",
        custom: { base: 36, value: "73" },
        bitLength: 8,
        widths: [
          { bits: 8, unsigned: "255", signed: "-1", hex: "0xff" },
          { bits: 16, unsigned: "255", signed: "255", hex: "0x00ff" },
          { bits: 32, unsigned: "255", signed: "255", hex: "0x000000ff" },
        ],
        warnings: [],
      },
    },
    {
      name: "Negative number, two's complement",
      input: { value: "-42", group: true },
      expect: {
        summary: "-42 = 0x2a (negative) · 6 bits · read as base 10",
        decimal: "-42",
        hex: "-2a",
        binary: "-0010 1010",
        octal: "-52",
        custom: { base: 36, value: "-16" },
        bitLength: 6,
        widths: [
          { bits: 8, unsigned: "214", signed: "-42", hex: "0xd6" },
          { bits: 16, unsigned: "65494", signed: "-42", hex: "0xffd6" },
          { bits: 32, unsigned: "4294967254", signed: "-42", hex: "0xffffffd6" },
        ],
        warnings: [],
      },
    },
    {
      name: "Snowflake ID beyond 2^53",
      input: { value: "1541815603606036480", customBase: 2 },
      expect: (o: unknown) => {
        const out = o as { hex: string; warnings: string[]; widths: { bits: number }[] };
        return out.hex === "1565a11f6217a000" && out.warnings[0]?.includes("2^53") === true && out.widths[0]?.bits === 64;
      },
    },
  ],
  related: ["base64", "timestamp-converter", "chmod-calculator", "hash-generator"],
  seo: {
    title: "Number Base Converter — hex, binary, decimal, octal",
    description:
      "Convert numbers between binary, octal, decimal, hex and any base up to 36. Exact BigInt precision, two's complement for 8–128 bit integers, digit grouping.",
    intro:
      "Type a number in any base and see it in binary, octal, decimal, hex and a base of your choice, plus how it reads as a signed or unsigned fixed-width integer.",
    body: `## What this tool does

Enter a number with a prefix (\`0x\` for hex, \`0b\` for binary, \`0o\` for octal) or set the input base, and you get the same value in binary, octal, decimal, hexadecimal and any custom base from 2 to 36. Underscores, spaces, commas and apostrophes are ignored, so \`0b1111_0000\`, \`1,000,000\` and \`0xFF'FF\` all work. A CSS-style \`#ff8800\` is read as hex.

## Arbitrary precision

Everything is calculated with \`BigInt\`, so 64-bit and 128-bit values, database IDs and hashes convert exactly. That matters because JavaScript numbers (and therefore \`JSON.parse\`) lose precision above 2^53 − 1 = 9,007,199,254,740,991. Twitter / Discord snowflake IDs, for example, are already beyond that limit, and the tool warns you when a value is.

## Signed and unsigned widths

For each fixed-width integer the value fits in (8, 16, 32, 64 or 128 bits), the tool shows the unsigned value, the signed (two's complement) value and the hex representation padded to the full width. That answers questions like "what is 0xFFFFFFD6 as an int32?" (−42) and "what are the bytes of −1 as a uint16?" (0xffff). Negative input is shown both as a signed magnitude (\`-2a\`) and in two's complement for each width.

## Auto-detection

Without a prefix, digits only are read as decimal and input containing \`a\`–\`f\` is read as hex, and the tool tells you which it chose. A leading zero is read as decimal with a warning, because C and older JavaScript treat \`0755\` as octal while most other contexts don't. Set the input base explicitly to avoid any guessing.

## Grouping

Turn on grouping to split binary into nibbles (\`1111 0000\`), hex into bytes (\`de ad be ef\`) and decimal into thousands, which makes long values easier to read and compare.

## From the terminal

\`toolshed hex 0xdeadbeef --json\` prints every representation as JSON, and \`toolshed base 0xff --raw\` prints just the decimal value. Negative numbers work as arguments: \`toolshed base -42\`.`,
    faq: [
      {
        q: "How do I convert a negative number to hex?",
        a: "In fixed-width integers negative numbers use two's complement: invert the bits of the magnitude and add one. −42 as an 8-bit value is 0xd6, and as a 32-bit value it's 0xffffffd6. The widths table shows this for every width the value fits in.",
      },
      {
        q: "Why does JavaScript give the wrong value for large hex numbers?",
        a: "Number can only represent integers exactly up to 2^53 − 1. parseInt('1565a11f6217a001', 16) rounds. Use BigInt('0x1565a11f6217a001') instead; this tool uses BigInt throughout.",
      },
      {
        q: "Is 0755 octal or decimal?",
        a: "It depends on the language. In C, Python 2 and sloppy-mode JavaScript a leading 0 means octal, so 0755 is 493. Elsewhere it's decimal 755. Write 0o755 to be explicit; this tool reads a bare 0755 as decimal and warns.",
      },
    ],
  },
  since: "2026-12-05",
});
