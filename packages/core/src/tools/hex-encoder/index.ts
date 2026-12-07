import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const STYLES = ["plain", "spaced", "colon", "0x", "escaped", "c-array", "dump"] as const;

function formatHex(bytes: Uint8Array, style: (typeof STYLES)[number], upper: boolean): string {
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
  const hx = upper ? h.map((x) => x.toUpperCase()) : h;
  switch (style) {
    case "plain":
      return hx.join("");
    case "spaced":
      return hx.join(" ");
    case "colon":
      return hx.join(":");
    case "0x":
      return hx.map((x) => `0x${x}`).join(", ");
    case "escaped":
      return hx.map((x) => `\\x${x}`).join("");
    case "c-array":
      return `{ ${hx.map((x) => `0x${x}`).join(", ")} }`;
    case "dump": {
      // xxd-style: offset, 16 bytes in pairs, ASCII column
      const lines: string[] = [];
      for (let o = 0; o < bytes.length; o += 16) {
        const row = Array.from(bytes.subarray(o, o + 16));
        const pairs: string[] = [];
        for (let i = 0; i < 16; i += 2)
          pairs.push(i < row.length ? `${hx[o + i]}${i + 1 < row.length ? hx[o + i + 1] : "  "}` : "    ");
        const ascii = row.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ".")).join("");
        lines.push(`${o.toString(16).padStart(8, "0")}: ${pairs.join(" ")}  ${ascii}`);
      }
      return lines.join("\n");
    }
  }
}

/** Read hex in any common notation: plain, spaced, colons, 0x.., \x.., C arrays and xxd dumps. */
export function parseHex(text: string): Uint8Array {
  let s = text;
  if (/^[0-9a-f]{8}: /im.test(s.trim()))
    s = s
      .split("\n")
      .map((l) => l.replace(/^[0-9a-f]{8}:\s*/i, "").replace(/\s{2,}.*$/, ""))
      .join(" ");
  s = s
    .replace(/0x/gi, "")
    .replace(/\\x/gi, "")
    .replace(/[{}\s,:;-]/g, "");
  const bad = /[^0-9a-fA-F]/.exec(s);
  if (bad)
    throw new ToolError("invalid_hex", `"${bad[0]}" isn't a hex digit.`, {
      hint: "Hex uses 0–9 and a–f. Separators like spaces, colons, commas, 0x and \\x are allowed.",
    });
  if (s.length % 2)
    throw new ToolError("invalid_hex", `Odd number of hex digits (${s.length}).`, {
      hint: "Each byte is two hex digits; a digit may be missing or extra.",
    });
  return Uint8Array.from(s.match(/../g) ?? [], (b) => Number.parseInt(b, 16));
}

export default defineTool({
  id: "hex-encoder",
  name: "Hex Encode & Decode",
  short: "Convert text to hex and back, in plain, spaced, colon, 0x, \\x, C array or xxd dump format.",
  category: "encoding",
  keywords: ["hex to text", "text to hex", "hex decoder", "string to hex", "hex dump", "xxd online", "ascii to hex"],
  aliases: ["hex2text", "text2hex", "xxd"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("Text to encode, or hex to decode")
      .meta({ widget: "textarea", placeholder: "Hello · 48 65 6c 6c 6f" }),
    mode: z.enum(["auto", "encode", "decode"]).default("auto").describe("Mode (auto decodes input that is all hex)"),
    style: z.enum(STYLES).default("spaced").describe("Output format when encoding"),
    uppercase: z.boolean().default(false).describe("Uppercase hex"),
  }),
  output: z.object({
    summary: z.string(),
    mode: z.enum(["encode", "decode"]),
    result: z.string(),
    bytes: z.number(),
    binary: z.boolean(),
  }),
  primary: "text",
  async run({ text, mode, style, uppercase }) {
    if (!text) throw new ToolError("empty_input", "Input is empty.", { hint: "Type text to encode, or paste hex to decode." });
    let m = mode;
    if (m === "auto") {
      try {
        const b = parseHex(text);
        m = b.length > 0 && /[0-9]/.test(text) ? "decode" : "encode";
      } catch {
        m = "encode";
      }
    }
    if (m === "encode") {
      const bytes = new TextEncoder().encode(text);
      return {
        summary: `${bytes.length} bytes as hex (${style})`,
        mode: "encode" as const,
        result: formatHex(bytes, style, uppercase),
        bytes: bytes.length,
        binary: false,
      };
    }
    const bytes = parseHex(text);
    let result: string;
    let binary = false;
    try {
      result = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      // biome-ignore lint/suspicious/noControlCharactersInRegex: detecting binary data
      if (/[\u0000-\u0008\u000e-\u001f]/.test(result)) throw new Error("binary");
    } catch {
      result = formatHex(bytes, "dump", uppercase);
      binary = true;
    }
    return {
      summary: `Decoded ${bytes.length} bytes${binary ? " (binary, shown as a hex dump)" : " of UTF-8 text"}`,
      mode: "decode" as const,
      result,
      bytes: bytes.length,
      binary,
    };
  },
  examples: [
    {
      name: "Text to hex",
      input: { text: "Hello, ₹" },
      expect: {
        summary: "10 bytes as hex (spaced)",
        mode: "encode",
        result: "48 65 6c 6c 6f 2c 20 e2 82 b9",
        bytes: 10,
        binary: false,
      },
    },
    {
      name: "Decode hex",
      input: { text: "0x48, 0x69, 0x21" },
      expect: { summary: "Decoded 3 bytes of UTF-8 text", mode: "decode", result: "Hi!", bytes: 3, binary: false },
    },
    {
      name: "xxd dump",
      input: { text: "PNG header: \u0089PNG", mode: "encode", style: "dump" },
      expect: (o: unknown) =>
        (o as { result: string }).result.startsWith("00000000: 504e 4720 6865 6164 6572 3a20 c289 504e  PNG header: ..PN"),
    },
  ],
  related: ["base64", "base32", "number-base", "hash-generator", "string-escape"],
  seo: {
    title: "Hex Encode & Decode — text to hex and hex dumps",
    description:
      "Convert text to hexadecimal and back in your browser. Output plain, spaced, colon, 0x, \\x, C array or xxd-style dumps; decode hex in any of those formats.",
    intro:
      "Type text to see its UTF-8 bytes in hex, or paste hex in almost any notation to get the text back. Binary data is shown as an xxd-style dump.",
    body: `## What this tool does

It converts text to the hexadecimal representation of its UTF-8 bytes, and hex back to text. Each byte is two hex digits, so \`Hi\` is \`48 69\`, and characters outside ASCII take several bytes: \`₹\` is \`e2 82 b9\`.

## Output formats

- **plain** \`48656c6c6f\`, **spaced** \`48 65 6c 6c 6f\`, **colon** \`48:65:6c:6c:6f\` (MAC addresses, fingerprints)
- **0x** \`0x48, 0x65\`, **C array** \`{ 0x48, 0x65 }\`, **escaped** \`\\x48\\x65\` (string literals in C, Python and shell \`printf\`)
- **dump**: \`xxd\`-style lines with the offset, 16 bytes in pairs and an ASCII column, for looking at file headers and binary protocols

## Decoding any notation

Paste hex as it comes: with or without spaces, colons, commas, \`0x\` or \`\\x\` prefixes, inside braces, or as an \`xxd\` dump (offsets and the ASCII column are stripped). If the bytes are valid UTF-8 text you get the text; otherwise a hex dump, which is usually what you want for binary data like a file signature or a key. An invalid digit or an odd number of digits is reported.

## Auto mode

Input made only of hex digits and separators is decoded; anything else is encoded. Set the mode explicitly when your text happens to look like hex, such as \`cafe\` or \`face\`.

## Debugging with hex

Hex is the quickest way to see what bytes a string really contains. Typical finds: a stray byte order mark (\`ef bb bf\`) at the start of a file, Windows line endings (\`0d 0a\`), a non-breaking space (\`c2 a0\`) that looks like a normal space, or text that was decoded as Latin-1 and re-encoded as UTF-8 (\`c3 83 c2 a9\` instead of \`c3 a9\` for é). The dump format makes such bytes easy to spot next to their ASCII column.

## File signatures

The first bytes of a file identify its type: \`89 50 4e 47\` is PNG, \`ff d8 ff\` is JPEG, \`25 50 44 46\` is PDF, \`50 4b 03 04\` is a ZIP (and DOCX, XLSX and JAR files). Paste the first bytes of an upload to check what it really is.

## Related tools

For numbers rather than bytes (255 ↔ ff), use the number base converter. For bytes as base64 or base32, use those encoders.`,
    faq: [
      {
        q: "How do I convert text to hex?",
        a: "Type the text and choose a format. Each character is encoded as UTF-8, and each byte becomes two hex digits: 'A' is 41, 'é' is c3 a9.",
      },
      {
        q: "Why is one character more than two hex digits?",
        a: "Characters outside ASCII take 2 to 4 bytes in UTF-8. The rupee sign ₹ is three bytes, e2 82 b9, and most emoji are four.",
      },
      {
        q: "What is a hex dump?",
        a: "A view of binary data with the byte offset, the bytes in hex and their printable ASCII characters, like the output of xxd or hexdump -C. It's the standard way to inspect file headers and protocol messages.",
      },
    ],
  },
  since: "2026-12-05",
});
