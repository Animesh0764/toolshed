import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { bytesToHex } from "../../lib/base64url";

const ALPHABETS = {
  rfc4648: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",
  base32hex: "0123456789ABCDEFGHIJKLMNOPQRSTUV",
  crockford: "0123456789ABCDEFGHJKMNPQRSTVWXYZ",
} as const;
type Variant = keyof typeof ALPHABETS;

export function encode32(bytes: Uint8Array, v: Variant, padding: boolean): string {
  const A = ALPHABETS[v];
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += A[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += A[(value << (5 - bits)) & 31];
  if (padding && v !== "crockford") while (out.length % 8) out += "=";
  return out;
}

export function decode32(text: string, v: Variant): Uint8Array {
  let s = text.toUpperCase().replace(/[\s-]/g, "").replace(/=+$/, "");
  // Crockford: I/L → 1, O → 0, and U isn't used.
  if (v === "crockford") s = s.replace(/[IL]/g, "1").replace(/O/g, "0");
  const A = ALPHABETS[v];
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (let i = 0; i < s.length; i++) {
    const idx = A.indexOf(s[i] as string);
    if (idx < 0)
      throw new ToolError("invalid_base32", `"${s[i]}" isn't in the ${v} alphabet.`, {
        hint:
          v === "rfc4648" && /[01890]/.test(s[i] as string)
            ? "Standard base32 has no 0, 1, 8 or 9; try the base32hex or Crockford variant."
            : `The ${v} alphabet is ${A}.`,
        column: i + 1,
      });
    value = ((value << 5) | idx) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

export default defineTool({
  id: "base32",
  name: "Base32 Encode & Decode",
  short: "Encode and decode base32: RFC 4648, base32hex and Crockford, as UTF-8 text or hex bytes.",
  category: "encoding",
  keywords: [
    "base32 decode",
    "base32 encode",
    "base32 online",
    "crockford base32",
    "base32hex",
    "rfc 4648 base32",
    "totp secret base32",
  ],
  aliases: ["b32"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("Text to encode, or base32 to decode")
      .meta({ widget: "textarea", placeholder: "foobar · MZXW6YTBOI======" }),
    mode: z.enum(["encode", "decode"]).default("encode").describe("Mode"),
    variant: z.enum(["rfc4648", "base32hex", "crockford"]).default("rfc4648").describe("Alphabet"),
    padding: z.boolean().default(true).describe("= padding (RFC 4648 variants)"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    hex: z.string().describe("Decoded bytes as hex"),
    binary: z.boolean(),
  }),
  primary: "text",
  async run({ text, mode, variant, padding }) {
    if (!text) throw new ToolError("empty_input", "Input is empty.", { hint: "Type text to encode, or paste base32 to decode." });
    if (mode === "encode") {
      const bytes = new TextEncoder().encode(text);
      const result = encode32(bytes, variant, padding);
      return {
        summary: `Encoded ${bytes.length} bytes → ${result.length} characters (${variant})`,
        result,
        hex: bytesToHex(bytes),
        binary: false,
      };
    }
    const bytes = decode32(text, variant);
    let result: string;
    let binary = false;
    try {
      result = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      // biome-ignore lint/suspicious/noControlCharactersInRegex: detecting binary data
      if (/[\u0000-\u0008\u000e-\u001f]/.test(result)) throw new Error("binary");
    } catch {
      result = bytesToHex(bytes);
      binary = true;
    }
    return {
      summary: `Decoded ${bytes.length} bytes${binary ? " of binary data (shown as hex)" : " of UTF-8 text"}`,
      result,
      hex: bytesToHex(bytes),
      binary,
    };
  },
  examples: [
    {
      name: "Encode",
      input: { text: "foobar" },
      expect: {
        summary: "Encoded 6 bytes → 16 characters (rfc4648)",
        result: "MZXW6YTBOI======",
        hex: "666f6f626172",
        binary: false,
      },
    },
    {
      name: "Decode a TOTP secret",
      input: { text: "JBSW Y3DP EHPK 3PXP", mode: "decode" },
      expect: {
        summary: "Decoded 10 bytes of binary data (shown as hex)",
        result: "48656c6c6f21deadbeef",
        hex: "48656c6c6f21deadbeef",
        binary: true,
      },
    },
    {
      name: "Crockford",
      input: { text: "foobar", variant: "crockford" },
      expect: (o: unknown) => (o as { result: string }).result === "CSQPYRK1E8",
    },
  ],
  related: ["base64", "hex-encoder", "totp-generator", "uuid-generator", "number-base"],
  references: [
    { label: "RFC 4648: Base16, Base32 and Base64", url: "https://www.rfc-editor.org/rfc/rfc4648" },
    { label: "Crockford base32", url: "https://www.crockford.com/base32.html" },
  ],
  seo: {
    title: "Base32 Encode & Decode - RFC 4648, base32hex, Crockford",
    description:
      "Encode and decode base32 in your browser: standard RFC 4648 (TOTP secrets), base32hex and Crockford base32 (ULIDs). Handles UTF-8 and shows binary as hex.",
    intro:
      "Type text to encode it as base32, or paste base32 such as a 2FA secret to decode it. Standard, base32hex and Crockford alphabets are supported, and spaces and lowercase are accepted.",
    body: `## What this tool does

Base32 represents bytes with 32 characters: every 5 bytes become 8 characters, so it's longer than base64 but uses only letters and digits that are hard to confuse and safe in case-insensitive places like DNS names, file names and things people type. This tool encodes UTF-8 text to base32 and decodes base32 back to text, or to hex when the bytes aren't text.

## Three alphabets

- **RFC 4648 base32** (\`A–Z\`, \`2–7\`, \`=\` padding): the standard, used for TOTP/2FA secrets, onion addresses and many APIs. Its test vectors (\`foobar\` → \`MZXW6YTBOI======\`) are part of the test suite.
- **base32hex** (\`0–9\`, \`A–V\`): RFC 4648 §7, which keeps the sort order of the encoded bytes; used by DNSSEC NSEC3 records.
- **Crockford base32** (\`0–9\` and letters without I, L, O and U): designed for humans. Decoding treats I and L as 1 and O as 0, so typos don't break it. ULIDs use this alphabet.

## Decoding is forgiving

Spaces, hyphens, lowercase letters and missing padding are all accepted, because base32 is usually copied from screens and printed documents (2FA secrets are often shown in groups of four). An invalid character is reported with its position and, for the common case of digits in a standard secret, a hint to try another alphabet.

## Binary output

Decoded data that isn't valid UTF-8 text, such as a TOTP secret's random bytes, is shown as hex instead of garbled characters. The hex is always available too.

## Padding

RFC 4648 pads the output with \`=\` to a multiple of 8 characters. Many systems drop it (TOTP URIs, onion addresses), so padding is optional when encoding and ignored when decoding. Crockford base32 never uses padding.

## From the terminal

\`toolshed b32 "JBSWY3DPEHPK3PXP" --mode decode --json\` decodes a secret; \`echo -n hello | toolshed b32 -\` encodes from stdin.`,
    faq: [
      {
        q: "What is base32 used for?",
        a: "Places that need case-insensitive, unambiguous text: TOTP/2FA secrets, Tor onion addresses, DNS records and IDs people read aloud or type, such as ULIDs (Crockford base32).",
      },
      {
        q: "Base32 vs base64?",
        a: "Base64 is more compact (4 characters per 3 bytes vs 8 per 5) but mixes upper and lower case and uses + and /. Base32 is longer but survives case changes and is easier to read and type.",
      },
      {
        q: "Why does my 2FA secret decode to strange characters?",
        a: "TOTP secrets are random bytes, not text, so they're shown as hex. That's expected; the authenticator app uses the bytes directly.",
      },
    ],
  },
  since: "2026-12-05",
});
