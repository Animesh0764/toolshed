import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { base64ToBytes, bytesToBase64, bytesToHex } from "../../lib/base64url";

const B64 = /^[A-Za-z0-9+/_-]+={0,2}$/;

/** Decoded bytes as text if they are valid UTF-8 without control characters (tabs and newlines allowed). */
function asText(bytes: Uint8Array): string | undefined {
  try {
    const s = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: detecting control characters is the point
    return /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s) ? undefined : s;
  } catch {
    return undefined;
  }
}

function decode(input: string): Uint8Array {
  const s = input.replace(/\s+/g, "");
  if (!s) throw new ToolError("empty_input", "Input is empty.", { hint: "Paste base64 or base64url text to decode." });
  const bad = /[^A-Za-z0-9+/_=-]/.exec(s);
  if (bad) {
    // Report the position in the original input (whitespace included).
    let seen = 0;
    let pos = 0;
    for (; pos < input.length; pos++) if (!/\s/.test(input[pos] as string) && seen++ === bad.index) break;
    const before = input.slice(0, pos);
    throw new ToolError("invalid_base64", `"${bad[0]}" isn't a base64 character.`, {
      hint: "Base64 uses A–Z, a–z, 0–9, + and / (or - and _ in base64url), with = padding at the end.",
      line: before.split("\n").length,
      column: pos - before.lastIndexOf("\n"),
    });
  }
  if (!B64.test(s))
    throw new ToolError("invalid_base64", "Padding (=) can only appear at the end, at most twice.", {
      hint: "Check for two values pasted together.",
    });
  const body = s.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
  if (body.length % 4 === 1)
    throw new ToolError("invalid_base64", `Length ${body.length} can't be base64 (one character too many or too few).`, {
      hint: "The value may be truncated.",
    });
  return base64ToBytes(body.padEnd(Math.ceil(body.length / 4) * 4, "="));
}

function looksEncoded(text: string): boolean {
  const s = text.replace(/\s+/g, "");
  if (s.length < 4 || !B64.test(s) || s.replace(/=+$/, "").length % 4 === 1) return false;
  try {
    return asText(decode(s)) !== undefined;
  } catch {
    return false;
  }
}

export default defineTool({
  id: "base64",
  name: "Base64 Encode & Decode",
  short: "Encode text to base64 or base64url and decode it back, with correct UTF-8 handling.",
  category: "encoding",
  keywords: [
    "base64 decode",
    "base64 encode",
    "base64url",
    "base64 to text",
    "text to base64",
    "decode base64 online",
    "base64 utf-8",
  ],
  aliases: ["b64", "base64url"],
  runtime: "pure",
  input: z.object({
    text: z.string().describe("Text to encode, or base64 to decode").meta({ widget: "textarea", placeholder: "Hello, World!" }),
    mode: z.enum(["auto", "encode", "decode"]).default("auto").describe("Mode (auto decodes valid base64 text)"),
    urlSafe: z.boolean().default(false).describe("base64url alphabet (- and _ instead of + and /)"),
    padding: z.boolean().default(true).describe("Keep = padding when encoding"),
    wrap: z.enum(["none", "64", "76"]).default("none").describe("Wrap encoded lines (64 = PEM, 76 = MIME)"),
  }),
  output: z.object({
    summary: z.string(),
    mode: z.enum(["encode", "decode"]),
    result: z.string(),
    binary: z.boolean().describe("Decoded bytes aren't UTF-8 text, so result is hex"),
    inputBytes: z.number(),
    outputBytes: z.number(),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, mode, urlSafe, padding, wrap }) {
    if (!text) throw new ToolError("empty_input", "Input is empty.", { hint: "Paste text to encode or base64 to decode." });
    const warnings: string[] = [];
    const m = mode === "auto" ? (looksEncoded(text) ? "decode" : "encode") : mode;

    if (m === "decode") {
      const bytes = decode(text);
      const s = asText(bytes);
      const compact = text.replace(/\s+/g, "");
      if (/[-_]/.test(compact)) warnings.push("Input uses the base64url alphabet (- and _).");
      if (compact.split(".").length === 3) warnings.push("This looks like a JWT. Use the JWT decoder to read each part.");
      return {
        summary:
          s === undefined
            ? `Decoded ${bytes.length} bytes of binary data (shown as hex)`
            : `Decoded ${bytes.length} bytes of UTF-8 text`,
        mode: "decode" as const,
        result: s ?? bytesToHex(bytes),
        binary: s === undefined,
        inputBytes: compact.length,
        outputBytes: bytes.length,
        warnings,
      };
    }

    const bytes = new TextEncoder().encode(text);
    let out = bytesToBase64(bytes);
    if (urlSafe) out = out.replace(/\+/g, "-").replace(/\//g, "_");
    if (!padding) out = out.replace(/=+$/, "");
    if (wrap !== "none") out = out.replace(new RegExp(`(.{${wrap}})(?=.)`, "g"), "$1\n");
    if (mode === "auto" && text.length >= 4 && B64.test(text.trim()))
      warnings.push(
        "The input is also valid base64, but it doesn't decode to text, so it was encoded. Set mode to decode to force it.",
      );
    return {
      summary: `Encoded ${bytes.length} bytes → ${out.replace(/\n/g, "").length} characters (${urlSafe ? "base64url" : "base64"}${padding ? "" : ", no padding"})`,
      mode: "encode" as const,
      result: out,
      binary: false,
      inputBytes: bytes.length,
      outputBytes: out.replace(/\n/g, "").length,
      warnings,
    };
  },
  examples: [
    {
      name: "Decode a JWT header",
      input: { text: "eyJhbGciOiJIUzI1NiJ9" },
      expect: {
        summary: "Decoded 15 bytes of UTF-8 text",
        mode: "decode",
        result: '{"alg":"HS256"}',
        binary: false,
        inputBytes: 20,
        outputBytes: 15,
        warnings: [],
      },
    },
    {
      name: "Encode text",
      input: { text: "Hello, World!" },
      expect: {
        summary: "Encoded 13 bytes → 20 characters (base64)",
        mode: "encode",
        result: "SGVsbG8sIFdvcmxkIQ==",
        binary: false,
        inputBytes: 13,
        outputBytes: 20,
        warnings: [],
      },
    },
    {
      name: "Unicode as base64url, no padding",
      input: { text: "Toolshed ✓ <ok>?", mode: "encode", urlSafe: true, padding: false },
      expect: {
        summary: "Encoded 18 bytes → 24 characters (base64url, no padding)",
        mode: "encode",
        result: "VG9vbHNoZWQg4pyTIDxvaz4_",
        binary: false,
        inputBytes: 18,
        outputBytes: 24,
        warnings: [],
      },
    },
  ],
  related: ["url-encoder", "jwt-decoder", "hash-generator", "number-base", "hmac-generator"],
  seo: {
    title: "Base64 Encode & Decode - UTF-8 and base64url",
    description:
      "Encode text to base64 or base64url and decode it back in your browser. Handles UTF-8 and emoji correctly, shows binary as hex, and points to invalid characters.",
    intro:
      "Paste text to encode it, or paste base64 to decode it. The mode is picked automatically, Unicode is handled as UTF-8, and nothing you paste leaves your browser.",
    body: `## What this tool does

Base64 represents bytes using 64 printable characters, so binary data can travel through systems that only accept text: JSON fields, HTTP headers, email bodies, data URLs and environment variables. Every 3 bytes become 4 characters, so encoded data is about 33% larger. When the input length isn't a multiple of 3, the output is padded with one or two \`=\` characters.

In **auto** mode, the tool decodes your input when it is valid base64 that decodes to readable text, and encodes it otherwise. You can force either direction.

## UTF-8, not Latin-1

The browser's built-in \`btoa()\` throws on any character outside Latin-1, so \`btoa("✓")\` fails, and the common workaround with \`escape\` / \`unescape\` is deprecated. This tool encodes text as UTF-8 bytes first, which is what Node's \`Buffer.from(text).toString("base64")\`, Python's \`base64.b64encode(text.encode())\` and the \`base64\` command produce. Decoding works the same way in reverse. When the decoded bytes aren't valid UTF-8 text (an image, a protobuf message, a random key), the result is shown as hex instead of garbled characters.

## base64url

base64url (RFC 4648 §5) replaces \`+\` with \`-\` and \`/\` with \`_\` so values are safe in URLs and filenames, and it usually drops the padding. JWTs, WebAuthn and many API tokens use it. Decoding accepts both alphabets and missing padding automatically. When encoding, turn on **base64url** and turn off **padding** to match the JWT format.

## Errors you can act on

An invalid character is reported with its line and column, which helps when a value was copied with a stray quote or a non-breaking space. A length that can't be base64 (one character too many or too few) usually means the value was truncated.

## Line wrapping

PEM files wrap base64 at 64 characters per line, and MIME email bodies at 76. Pick a wrap width to match. Whitespace and line breaks are ignored when decoding.

## From the terminal

\`toolshed base64 "Hello, World!"\` prints \`SGVsbG8sIFdvcmxkIQ==\`, and \`--raw\` prints only the result for piping. Note that \`echo\` adds a newline, which changes the encoding: the CLI removes one trailing newline from piped input, so \`echo hi | toolshed b64\` gives \`aGk=\`, not \`aGkK\`.`,
    faq: [
      {
        q: 'Why does btoa() fail with "The string to be encoded contains characters outside of the Latin1 range"?',
        a: "btoa() only accepts characters up to U+00FF. Encode the text to UTF-8 bytes first, for example with TextEncoder, and base64-encode the bytes. This tool does that for you.",
      },
      {
        q: "What is the difference between base64 and base64url?",
        a: "base64url uses - and _ instead of + and /, and usually omits = padding, so the result can go in a URL or filename without escaping. The decoded bytes are the same.",
      },
      {
        q: "Is base64 encryption?",
        a: "No. Base64 is an encoding that anyone can reverse. Don't use it to hide secrets; use it only to carry bytes through text-only channels.",
      },
      {
        q: "Why is my decoded output shown as hex?",
        a: "The decoded bytes aren't valid UTF-8 text. They're probably binary data such as an image, a compressed payload or a key, so they're shown as hex instead of unreadable characters.",
      },
    ],
  },
  since: "2026-12-05",
});
