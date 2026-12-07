import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

/** Characters that look like ASCII letters (code point → ASCII). Numeric so no invisible look-alikes hide in the source. */
const CONFUSABLE: Record<number, string> = {
  // Cyrillic lowercase
  1072: "a",
  1077: "e",
  1086: "o",
  1088: "p",
  1089: "c",
  1091: "y",
  1093: "x",
  1110: "i",
  1112: "j",
  1109: "s",
  1281: "d",
  1211: "h",
  // Cyrillic uppercase
  1040: "A",
  1042: "B",
  1045: "E",
  1050: "K",
  1052: "M",
  1053: "H",
  1054: "O",
  1056: "P",
  1057: "C",
  1058: "T",
  1061: "X",
  1030: "I",
  1032: "J",
  1029: "S",
  // Greek
  959: "o",
  945: "a",
  913: "A",
  914: "B",
  917: "E",
  918: "Z",
  919: "H",
  921: "I",
  922: "K",
  924: "M",
  925: "N",
  927: "O",
  929: "P",
  932: "T",
  933: "Y",
  935: "X",
  // Latin look-alikes
  305: "i",
  593: "a",
  609: "g",
};
for (let c = 0; c < 26; c++) {
  CONFUSABLE[0xff21 + c] = String.fromCharCode(65 + c); // fullwidth A–Z
  CONFUSABLE[0xff41 + c] = String.fromCharCode(97 + c); // fullwidth a–z
}

const INVISIBLE: Record<number, string> = {
  160: "no-break space",
  173: "soft hyphen",
  847: "combining grapheme joiner",
  1564: "Arabic letter mark",
  4447: "Hangul choseong filler",
  6158: "Mongolian vowel separator",
  8203: "zero-width space",
  8204: "zero-width non-joiner",
  8205: "zero-width joiner",
  8206: "left-to-right mark",
  8207: "right-to-left mark",
  8232: "line separator",
  8233: "paragraph separator",
  8234: "LRE (bidi embedding)",
  8235: "RLE (bidi embedding)",
  8236: "PDF (bidi pop)",
  8237: "LRO (bidi override)",
  8238: "RLO (bidi override)",
  8288: "word joiner",
  8294: "LRI (bidi isolate)",
  8295: "RLI (bidi isolate)",
  8296: "FSI (bidi isolate)",
  8297: "PDI (bidi pop isolate)",
  12288: "ideographic space",
  65279: "byte order mark / zero-width no-break space",
};
const BIDI = new Set([0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]);

const SCRIPTS = [
  "Latin",
  "Greek",
  "Cyrillic",
  "Armenian",
  "Hebrew",
  "Arabic",
  "Devanagari",
  "Bengali",
  "Gurmukhi",
  "Gujarati",
  "Tamil",
  "Telugu",
  "Kannada",
  "Malayalam",
  "Thai",
  "Hangul",
  "Hiragana",
  "Katakana",
  "Han",
];
const SCRIPT_RE = SCRIPTS.map((s) => [s, new RegExp(`\\p{Script=${s}}`, "u")] as const);

function category(ch: string): string {
  if (/\p{L}/u.test(ch)) return "letter";
  if (/\p{M}/u.test(ch)) return "combining mark";
  if (/\p{N}/u.test(ch)) return "number";
  if (/\p{P}/u.test(ch)) return "punctuation";
  if (/\p{S}/u.test(ch)) return /\p{Extended_Pictographic}/u.test(ch) ? "emoji / symbol" : "symbol";
  if (/\p{Zs}/u.test(ch)) return "space";
  if (/\p{Cf}/u.test(ch)) return "format (invisible)";
  if (/\p{Cc}/u.test(ch)) return "control";
  return "other";
}
const script = (ch: string) =>
  SCRIPT_RE.find(([, re]) => re.test(ch))?.[0] ??
  (/\p{Script=Common}/u.test(ch) ? "Common" : /\p{Script=Inherited}/u.test(ch) ? "Inherited" : "Other");

export default defineTool({
  id: "unicode-inspector",
  name: "Unicode Inspector",
  short: "See every code point in a string: invisible characters, look-alikes, scripts and bytes.",
  category: "text-regex",
  keywords: [
    "unicode inspector",
    "find invisible characters",
    "zero width space detector",
    "homoglyph detector",
    "unicode code point",
    "utf-8 bytes of string",
    "character inspector",
  ],
  aliases: ["unicode", "codepoints", "invisible", "homoglyph"],
  runtime: "pure",
  input: z.object({
    text: z.string().describe("Text to inspect").meta({ widget: "textarea", placeholder: "Paste text that looks wrong" }),
  }),
  output: z.object({
    summary: z.string(),
    characters: z.array(
      z.object({
        char: z.string(),
        codePoint: z.string(),
        category: z.string(),
        script: z.string(),
        utf8: z.string(),
        note: z.string(),
      }),
    ),
    counts: z.object({ graphemes: z.number(), codePoints: z.number(), utf16Units: z.number(), utf8Bytes: z.number() }),
    cleaned: z.string().describe("Text with invisible characters removed, look-alikes replaced with ASCII, NFC-normalized"),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text }) {
    if (!text)
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste the text you want to inspect, such as a string that compares unequal for no visible reason.",
      });
    const cps = [...text];
    const warnings: string[] = [];
    const invisibles = new Map<string, number>();
    const looks = new Map<string, string>();
    const characters = cps.slice(0, 2000).map((ch) => {
      const cp = ch.codePointAt(0) as number;
      let note = "";
      if (INVISIBLE[cp]) {
        note = INVISIBLE[cp];
        invisibles.set(note, (invisibles.get(note) ?? 0) + 1);
      } else if (CONFUSABLE[cp]) {
        note = `looks like "${CONFUSABLE[cp]}"`;
        looks.set(`U+${cp.toString(16).toUpperCase().padStart(4, "0")}`, CONFUSABLE[cp] as string);
      } else if (cp === 0x0d) note = "carriage return";
      else if (cp === 0x09) note = "tab";
      const display = /\p{L}|\p{N}|\p{P}|\p{S}/u.test(ch) ? ch : /\p{M}/u.test(ch) ? `◌${ch}` : "·";
      return {
        char: display,
        codePoint: `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`,
        category: category(ch),
        script: script(ch),
        utf8: Array.from(new TextEncoder().encode(ch), (b) => b.toString(16).padStart(2, "0")).join(" "),
        note,
      };
    });
    if (cps.length > 2000) warnings.push(`Showing the first 2,000 of ${cps.length} code points.`);
    if (invisibles.size) warnings.push(`Invisible characters: ${[...invisibles].map(([n, c]) => `${c} × ${n}`).join(", ")}.`);
    if ([...text].some((c) => BIDI.has(c.codePointAt(0) as number)))
      warnings.push(
        "Bidirectional control characters can make text display in a different order than it's stored (the Trojan Source attack). Don't allow them in code, file names or identifiers.",
      );
    // Mixed scripts within one word: a classic spoofing sign (e.g. Latin "pаypal" with a Cyrillic а).
    for (const word of text.split(/[^\p{L}\p{M}]+/u)) {
      const scripts = new Set([...word].map(script).filter((s) => s !== "Common" && s !== "Inherited"));
      if (scripts.size > 1) {
        warnings.push(`"${word}" mixes ${[...scripts].join(" and ")} letters, a common way to spoof names and domains.`);
        break;
      }
    }
    if (looks.size) warnings.push(`Look-alike characters: ${[...looks].map(([u, a]) => `${u} → ${a}`).join(", ")}.`);
    if (text.normalize("NFC") !== text)
      warnings.push(
        "The text isn't in NFC form: some accented letters are stored as a base letter plus a combining mark. It looks the same but compares unequal to the precomposed form.",
      );

    let cleaned = "";
    for (const ch of text.normalize("NFC")) {
      const cp = ch.codePointAt(0) as number;
      if (INVISIBLE[cp] && cp !== 0x00a0 && cp !== 0x3000) continue;
      cleaned += cp === 0x00a0 || cp === 0x3000 ? " " : (CONFUSABLE[cp] ?? ch);
    }
    const graphemes = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length;
    const counts = {
      graphemes,
      codePoints: cps.length,
      utf16Units: text.length,
      utf8Bytes: new TextEncoder().encode(text).length,
    };
    const issues = invisibles.size + looks.size;
    return {
      summary: `${counts.graphemes} characters, ${counts.codePoints} code points, ${counts.utf8Bytes} UTF-8 bytes${issues ? ` · ${[...invisibles.values()].reduce((a, b) => a + b, 0)} invisible, ${looks.size} look-alike` : " · nothing hidden"}`,
      characters,
      counts,
      cleaned,
      warnings,
    };
  },
  examples: [
    {
      name: "Spoofed domain",
      input: { text: `p${String.fromCodePoint(0x0430)}ypal.com` },
      expect: (o: unknown) => {
        const out = o as { cleaned: string; warnings: string[] };
        return out.cleaned === "paypal.com" && out.warnings.some((w) => w.includes("mixes Latin and Cyrillic"));
      },
    },
    {
      name: "Hidden characters",
      input: { text: `API_KEY=abc${String.fromCodePoint(0x200b)}123${String.fromCodePoint(0x00a0)}` },
      expect: (o: unknown) => (o as { cleaned: string }).cleaned === "API_KEY=abc123 ",
    },
    {
      name: "Emoji and graphemes",
      input: { text: `👍🏽 नमस्ते` },
      expect: (o: unknown) => {
        const c = (o as { counts: { graphemes: number; codePoints: number; utf16Units: number } }).counts;
        // Grapheme counts for Indic conjuncts changed in Unicode 15.1, so only version-independent counts are checked.
        return c.codePoints === 9 && c.utf16Units === 11 && c.graphemes >= 5;
      },
    },
  ],
  related: ["text-diff", "string-escape", "regex-tester", "hex-encoder", "case-converter"],
  seo: {
    title: "Unicode Inspector — find invisible and look-alike characters",
    description:
      "Inspect every code point in a string: zero-width and no-break spaces, bidi controls, Cyrillic and Greek look-alikes, scripts, UTF-8 bytes and grapheme counts.",
    intro:
      "Paste a string that behaves strangely, such as a key that doesn't match or a name that looks right but isn't, and see each character, the invisible ones and the look-alikes, with a cleaned-up copy.",
    body: `## What this tool does

It breaks text into Unicode code points and shows each one with its \`U+\` number, category (letter, mark, number, punctuation, symbol, space, format, control), script (Latin, Cyrillic, Devanagari…), UTF-8 bytes and a note when it's invisible or imitates an ASCII letter. You also get four counts that often disagree: user-perceived characters (grapheme clusters), code points, UTF-16 code units (JavaScript's \`.length\`) and UTF-8 bytes (what a database column limit usually counts).

## Problems it finds

- **Invisible characters**: zero-width spaces and joiners, no-break spaces, soft hyphens, word joiners and byte order marks. They come from copying text out of web pages, PDFs, chat apps and spreadsheets, and they're why an API key "is definitely correct" but fails.
- **Look-alike letters (homoglyphs)**: Cyrillic \`а е о р с\`, Greek \`ο\`, fullwidth \`Ａ\` and others that render like Latin letters. A word that mixes scripts, like "pаypal" with a Cyrillic а, is flagged as a likely spoof.
- **Bidirectional controls** that change the displayed order of text, used in the Trojan Source attack to hide code.
- **Unnormalized text**: \`é\` stored as \`e\` plus a combining accent (NFD) compares unequal to the single-code-point \`é\` (NFC).

## Cleaned output

The cleaned text is NFC-normalized, has invisible characters removed, turns no-break and ideographic spaces into normal spaces, and replaces look-alikes with their ASCII counterparts. Review it before using it: in genuine Russian or Greek text the "look-alikes" are just correct letters.

## Privacy

Strings worth inspecting are often credentials, user names or log lines. Everything is analyzed in your browser; nothing is uploaded.

## Counting characters

👍🏽 is one character to a reader but two code points (thumbs up and a skin tone modifier), four UTF-16 units and eight UTF-8 bytes. Devanagari "नमस्ते" is six code points but only three or four user-perceived characters, depending on whether your browser has Unicode 15.1's conjunct rules. When a form says "max 20 characters", decide which of these you mean.`,
    faq: [
      {
        q: "How do I find a zero-width space in a string?",
        a: "Paste the text here. Zero-width spaces (U+200B) and similar characters are listed with their position, and the cleaned output removes them.",
      },
      {
        q: "Why does JavaScript say my emoji has length 2?",
        a: ".length counts UTF-16 code units. Characters outside the Basic Multilingual Plane, including most emoji, take two. Use [...str].length for code points or Intl.Segmenter for user-perceived characters.",
      },
      {
        q: "What is a homoglyph attack?",
        a: "Using characters from another script that look identical to Latin letters, such as Cyrillic 'а' for 'a', to make a fake domain or username look legitimate. Mixed-script words are a strong signal.",
      },
    ],
  },
  since: "2026-12-05",
});
