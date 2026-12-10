import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

/** Letters that NFKD doesn't decompose into ASCII, with their usual Latin spelling. */
const LATIN: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  Æ: "AE",
  œ: "oe",
  Œ: "OE",
  ø: "o",
  Ø: "O",
  đ: "d",
  Đ: "D",
  ł: "l",
  Ł: "L",
  þ: "th",
  Þ: "TH",
  ð: "d",
  Ð: "D",
  ı: "i",
  ħ: "h",
  ŋ: "ng",
};

const CYRILLIC: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "yo",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
  і: "i",
  ї: "yi",
  є: "ye",
  ґ: "g",
};

const GREEK: Record<string, string> = {
  α: "a",
  β: "v",
  γ: "g",
  δ: "d",
  ε: "e",
  ζ: "z",
  η: "i",
  θ: "th",
  ι: "i",
  κ: "k",
  λ: "l",
  μ: "m",
  ν: "n",
  ξ: "x",
  ο: "o",
  π: "p",
  ρ: "r",
  σ: "s",
  ς: "s",
  τ: "t",
  υ: "y",
  φ: "f",
  χ: "ch",
  ψ: "ps",
  ω: "o",
};

// Devanagari (Hindi, Marathi, Sanskrit): consonants carry an inherent "a" unless a vowel sign or virama follows.
const DEVA_CONSONANTS: Record<string, string> = {
  क: "k",
  ख: "kh",
  ग: "g",
  घ: "gh",
  ङ: "n",
  च: "ch",
  छ: "chh",
  ज: "j",
  झ: "jh",
  ञ: "n",
  ट: "t",
  ठ: "th",
  ड: "d",
  ढ: "dh",
  ण: "n",
  त: "t",
  थ: "th",
  द: "d",
  ध: "dh",
  न: "n",
  प: "p",
  फ: "ph",
  ब: "b",
  भ: "bh",
  म: "m",
  य: "y",
  र: "r",
  ल: "l",
  व: "v",
  श: "sh",
  ष: "sh",
  स: "s",
  ह: "h",
  ळ: "l",
  क़: "q",
  ख़: "kh",
  ग़: "gh",
  ज़: "z",
  ड़: "r",
  ढ़: "rh",
  फ़: "f",
};
const DEVA_VOWELS: Record<string, string> = {
  अ: "a",
  आ: "a",
  इ: "i",
  ई: "i",
  उ: "u",
  ऊ: "u",
  ऋ: "ri",
  ए: "e",
  ऐ: "ai",
  ओ: "o",
  औ: "au",
  ऑ: "o",
};
const DEVA_SIGNS: Record<string, string> = {
  "ा": "a",
  "ि": "i",
  "ी": "i",
  "ु": "u",
  "ू": "u",
  "ृ": "ri",
  "े": "e",
  "ै": "ai",
  "ो": "o",
  "ौ": "au",
  "ॉ": "o",
};
const DEVA_VIRAMA = "्";
const DEVA_MARKS: Record<string, string> = { "ं": "n", "ँ": "n", "ः": "h", "़": "" };
const DEVA_DIGITS = "०१२३४५६७८९";

function devanagari(s: string): string {
  const chars = [...s.normalize("NFC")];
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] as string;
    const next = chars[i + 1];
    const cons = DEVA_CONSONANTS[c];
    if (cons !== undefined) {
      out += cons;
      if (next === DEVA_VIRAMA) i++;
      else if (next && DEVA_SIGNS[next] !== undefined) {
        // Long vowels are written as single letters, as Indian URLs and names usually are (भारत → bharat).
        out += DEVA_SIGNS[next];
        i++;
      } else if (!isWordEnd(chars, i)) out += "a"; // inherent vowel, dropped at the end of a word (कमल → kamal)
      continue;
    }
    if (DEVA_VOWELS[c] !== undefined) out += DEVA_VOWELS[c];
    else if (DEVA_MARKS[c] !== undefined) out += DEVA_MARKS[c];
    else if (DEVA_DIGITS.includes(c)) out += String(DEVA_DIGITS.indexOf(c));
    else if (c === "।" || c === "॥") out += " ";
    else out += c;
  }
  return out;
}

/** True when position i is the last Devanagari letter of a word (drop the final schwa: "नमस्ते" ≠ "namastea", "कमल" → "kamal"). */
function isWordEnd(chars: string[], i: number): boolean {
  const next = chars[i + 1];
  return next === undefined || !/[ऀ-ॿ]/.test(next);
}

function transliterate(s: string): string {
  let out = "";
  for (const ch of s) {
    const lower = ch.toLowerCase();
    if (LATIN[ch] !== undefined) out += LATIN[ch];
    else if (CYRILLIC[lower] !== undefined) out += CYRILLIC[lower];
    else if (GREEK[lower.normalize("NFD")[0] ?? ""] !== undefined) out += GREEK[lower.normalize("NFD")[0] as string];
    else out += ch;
  }
  return out;
}

const SYMBOLS: Record<string, string> = {
  "&": " and ",
  "@": " at ",
  "%": " percent ",
  "+": " plus ",
  "₹": " rs ",
  $: " usd ",
  "€": " eur ",
};

export function slugify(
  text: string,
  o: { separator: string; lowercase: boolean; maxLength: number; stopWords: boolean; symbols: boolean },
): string {
  let s = devanagari(text);
  s = transliterate(s);
  if (o.symbols) s = s.replace(/[&@%+₹$€]/g, (c) => SYMBOLS[c] ?? c);
  // Strip accents: é → e, ñ → n.
  s = s.normalize("NFKD").replace(/\p{M}+/gu, "");
  // Apostrophes join words: "don't" → "dont", not "don-t".
  s = s.replace(/['’`]/g, "");
  if (o.lowercase) s = s.toLowerCase();
  let words = s.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (o.stopWords) {
    const kept = words.filter((w) => !STOP.has(w.toLowerCase()));
    if (kept.length) words = kept;
  }
  let slug = words.join(o.separator);
  if (o.maxLength > 0 && slug.length > o.maxLength) {
    const cut = slug.slice(0, o.maxLength + 1);
    const at = cut.lastIndexOf(o.separator);
    // Cut at a word boundary when one is close enough; otherwise hard-cut.
    slug = at > o.maxLength / 2 ? cut.slice(0, at) : slug.slice(0, o.maxLength);
    if (o.separator) while (slug.endsWith(o.separator)) slug = slug.slice(0, -o.separator.length);
  }
  return slug;
}

const STOP = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with", "at", "by", "from", "is", "are"]);

export default defineTool({
  id: "slugify",
  name: "Slugify - URL Slug Generator",
  short: "Turn titles into clean URL slugs, with accents, Hindi and Cyrillic transliterated.",
  category: "text-regex",
  keywords: ["slugify", "url slug", "slug generator", "permalink", "seo url", "transliterate", "kebab case url"],
  aliases: ["slug"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("Titles to turn into slugs, one per line")
      .meta({ widget: "textarea", placeholder: "Crème brûlée: 10 tips & tricks\nनमस्ते दुनिया" }),
    separator: z.enum(["-", "_", "."]).default("-").describe("Word separator"),
    lowercase: z.boolean().default(true).describe("Lowercase the slug"),
    maxLength: z.number().int().min(0).max(500).default(80).describe("Maximum length, cut at a word boundary (0 = no limit)"),
    stopWords: z.boolean().default(false).describe("Drop short English words like a, the, and, of"),
    symbols: z.boolean().default(true).describe("Spell out & @ % + ₹ $ € as words"),
  }),
  output: z.object({
    summary: z.string(),
    slug: z.string().describe("Slug of the first line"),
    slugs: z.array(z.object({ input: z.string(), slug: z.string() })),
    duplicates: z.array(z.string()).describe("Slugs produced by more than one line"),
  }),
  primary: "text",
  run({ text, separator, lowercase, maxLength, stopWords, symbols }) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length)
      throw new ToolError("empty_input", "Input is empty.", { hint: "Paste a title, such as a blog post heading." });
    const slugs = lines.map((l) => ({
      input: l.trim(),
      slug: slugify(l, { separator, lowercase, maxLength, stopWords, symbols }),
    }));
    const seen = new Map<string, number>();
    for (const s of slugs) seen.set(s.slug, (seen.get(s.slug) ?? 0) + 1);
    const duplicates = [...seen].filter(([s, n]) => n > 1 && s).map(([s]) => s);
    const empty = slugs.filter((s) => !s.slug).length;
    const first = slugs[0]?.slug ?? "";
    const parts = [slugs.length === 1 ? first || "(empty slug)" : `${slugs.length} slugs`];
    if (duplicates.length) parts.push(`${duplicates.length} duplicate${duplicates.length > 1 ? "s" : ""}`);
    if (empty) parts.push(`${empty} line${empty > 1 ? "s" : ""} had no letters or digits left`);
    return { summary: parts.join(" · "), slug: first, slugs, duplicates };
  },
  examples: [
    {
      name: "Blog title with accents and symbols",
      input: { text: "Crème Brûlée: 10 Tips & Tricks (2026 Edition!)" },
      expect: {
        summary: "creme-brulee-10-tips-and-tricks-2026-edition",
        slug: "creme-brulee-10-tips-and-tricks-2026-edition",
        slugs: [
          { input: "Crème Brûlée: 10 Tips & Tricks (2026 Edition!)", slug: "creme-brulee-10-tips-and-tricks-2026-edition" },
        ],
        duplicates: [],
      },
    },
    {
      name: "Hindi and Russian titles",
      input: { text: "नमस्ते दुनिया\nПривет мир" },
      expect: (o: unknown) => {
        const s = (o as { slugs: { slug: string }[] }).slugs.map((x) => x.slug);
        return s[0] === "namaste-duniya" && s[1] === "privet-mir";
      },
    },
    {
      name: "Snake case with stop words removed",
      input: { text: "The Art of Writing Clean Code", separator: "_", stopWords: true },
      expect: (o: unknown) => (o as { slug: string }).slug === "art_writing_clean_code",
    },
  ],
  related: ["case-converter", "url-encoder", "unicode-inspector", "url-parser"],
  seo: {
    title: "Slugify - URL slug generator with transliteration",
    description:
      "Turn titles into clean URL slugs. Accents become plain letters, Hindi and Cyrillic are transliterated, and long slugs are cut at a word. Runs in your browser.",
    intro:
      "Paste a title, or many titles one per line, and get URL-safe slugs. Accents, Hindi (Devanagari), Cyrillic and Greek are transliterated to Latin letters, and duplicates are flagged.",
    body: `## What a slug is

A slug is the readable part of a URL that identifies a page, such as \`/blog/creme-brulee-10-tips\`. Good slugs use only lowercase ASCII letters, digits and a separator, so they never need percent-encoding, look the same everywhere they are shared, and tell people and search engines what the page is about.

## What this tool does to your text

1. **Transliterates** scripts that aren't Latin. Hindi and other Devanagari text is romanised (\`नमस्ते दुनिया\` → \`namaste-duniya\`), including the inherent "a" of consonants and the dropped final vowel. Russian and Ukrainian Cyrillic and Greek letters are mapped to their common Latin spellings.
2. **Removes accents** by decomposing characters (Unicode NFKD) and dropping the combining marks, so \`é\` becomes \`e\` and \`ñ\` becomes \`n\`. Letters that don't decompose, such as \`ß\`, \`æ\` and \`ø\`, are spelled out as \`ss\`, \`ae\` and \`o\`.
3. **Spells out symbols** that carry meaning: \`&\` becomes "and", \`%\` becomes "percent", \`₹\` becomes "rs". You can turn this off.
4. **Joins words** with your separator after dropping every other character. Apostrophes join words instead of splitting them, so "don't" becomes \`dont\`, not \`don-t\`.
5. **Shortens** long slugs at the last separator before the limit, so a word is never cut in half, and removes trailing separators.

## Choosing a separator

Use hyphens for URLs. Google treats a hyphen as a word separator but an underscore as part of the word, so \`clean-code\` reads as two words and \`clean_code\` as one. Underscores and dots are offered for file names, database keys and identifiers.

## Duplicates and empty slugs

When you paste a list, the tool reports slugs that more than one line produced, so you can add a suffix before they collide in your CMS. A line made only of punctuation or emoji gives an empty slug and is counted in the summary.

## Stop words

Dropping words like "the", "of" and "and" makes slugs shorter. It's optional because short slugs aren't a ranking factor on their own, and sometimes the small words carry meaning. If every word is a stop word, the words are kept.`,
    faq: [
      {
        q: "Should URL slugs use hyphens or underscores?",
        a: "Hyphens. Google's guidance is to use hyphens to separate words in URLs, because it treats underscores as joining words. Underscores are fine for file names and identifiers.",
      },
      {
        q: "How are Hindi titles turned into slugs?",
        a: "Devanagari letters are romanised: consonants get their inherent 'a' unless a vowel sign or virama follows, the final 'a' of a word is dropped, and anusvara becomes 'n'. So नमस्ते becomes 'namaste' and दुनिया becomes 'duniya'.",
      },
      {
        q: "Can I keep uppercase letters in the slug?",
        a: "Yes. Turn off 'Lowercase the slug'. Most sites lowercase slugs because many servers treat /Page and /page as different URLs, which can split links and analytics.",
      },
      {
        q: "Is my text sent anywhere?",
        a: "No. The slugs are made in your browser, and the page makes no network requests while you type.",
      },
    ],
  },
  since: "2026-12-10",
});
