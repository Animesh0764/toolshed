import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

/** Average silent reading speed for adults in English non-fiction (Brysbaert 2019, ~238 wpm). */
const READ_WPM = 238;
const SPEAK_WPM = 140;

const STOP = new Set(
  "a an the and or but of to in on for with at by from is are was were be been it its this that as not no yes i you he she we they them his her our your their my me so if then than there here do does did have has had will would can could should".split(
    " ",
  ),
);

function minutes(words: number, wpm: number): string {
  const s = Math.round((words / wpm) * 60);
  if (s < 60) return `${s} sec`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} min ${r} sec` : `${m} min`;
}

export default defineTool({
  id: "text-stats",
  name: "Word & Character Counter",
  short: "Count words, characters, lines and UTF-8 bytes, with reading time and a token estimate.",
  category: "text-regex",
  keywords: [
    "word counter",
    "character counter",
    "count characters",
    "byte count",
    "reading time",
    "token counter",
    "line count",
    "letter count",
  ],
  aliases: ["wc", "word-count", "char-count"],
  runtime: "pure",
  input: z.object({
    text: z.string().describe("Text to count").meta({ widget: "textarea", placeholder: "Paste text…" }),
  }),
  output: z.object({
    summary: z.string(),
    words: z.number().int(),
    characters: z.number().int().describe("User-perceived characters (grapheme clusters): 👍🏽 counts as 1"),
    charactersNoSpaces: z.number().int(),
    codePoints: z.number().int(),
    utf16Units: z.number().int().describe("JavaScript string length; what many APIs and databases count"),
    utf8Bytes: z.number().int(),
    lines: z.number().int(),
    nonBlankLines: z.number().int(),
    sentences: z.number().int(),
    paragraphs: z.number().int(),
    longestLine: z.number().int().describe("Characters in the longest line"),
    readingTime: z.string(),
    speakingTime: z.string(),
    tokensEstimate: z.number().int().describe("Rough LLM token count: about 4 characters per token for English"),
    limits: z.array(z.object({ limit: z.string(), max: z.number().int(), used: z.number().int(), fits: z.boolean() })),
    topWords: z
      .array(z.object({ word: z.string(), count: z.number().int() }))
      .describe("Most frequent words, ignoring common short words"),
  }),
  primary: "text",
  run({ text }) {
    if (!text) throw new ToolError("empty_input", "Input is empty.", { hint: "Paste some text to count." });
    const graphemes = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)];
    const wordSegs = [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)].filter((s) => s.isWordLike);
    const sentences = [...new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(text)].filter((s) =>
      /\p{L}|\p{N}/u.test(s.segment),
    );
    const lineList = text.split(/\r\n|\r|\n/);
    const words = wordSegs.length;
    const characters = graphemes.length;
    const charactersNoSpaces = graphemes.filter((g) => !/^\s+$/u.test(g.segment)).length;
    const utf8Bytes = new TextEncoder().encode(text).length;
    const longestLine = Math.max(
      ...lineList.map((l) => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(l)].length),
    );
    const paragraphs = text.split(/(?:\r?\n\s*){2,}/).filter((p) => p.trim()).length;
    // Non-Latin scripts tokenize far less efficiently than English; count their characters at ~1 token each.
    const nonLatin = [...text].filter((c) => /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(c)).length;
    const tokensEstimate = Math.max(1, Math.round((text.length - nonLatin) / 4 + nonLatin));
    const freq = new Map<string, number>();
    for (const w of wordSegs) {
      const k = w.segment.toLowerCase();
      if (k.length < 2 || STOP.has(k) || /^\d+$/.test(k)) continue;
      freq.set(k, (freq.get(k) ?? 0) + 1);
    }
    const topWords = [...freq]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 10)
      .map(([word, count]) => ({ word, count }));
    const LIMITS: [string, number, number][] = [
      ["X (Twitter) post", 280, characters],
      ["SEO title", 60, characters],
      ["Meta description", 160, characters],
      ["SMS (GSM-7, one part)", 160, characters],
      ["Git commit subject", 72, longestLine === 0 ? 0 : [...(lineList[0] ?? "")].length],
    ];
    const limits = LIMITS.map(([limit, max, used]) => ({ limit, max, used, fits: used <= max }));
    return {
      summary: `${words} word${words === 1 ? "" : "s"} · ${characters} character${characters === 1 ? "" : "s"} · ${utf8Bytes} bytes · ${minutes(words, READ_WPM)} read`,
      words,
      characters,
      charactersNoSpaces,
      codePoints: [...text].length,
      utf16Units: text.length,
      utf8Bytes,
      lines: lineList.length,
      nonBlankLines: lineList.filter((l) => l.trim()).length,
      sentences: sentences.length,
      paragraphs,
      longestLine,
      readingTime: minutes(words, READ_WPM),
      speakingTime: minutes(words, SPEAK_WPM),
      tokensEstimate,
      limits,
      topWords,
    };
  },
  examples: [
    {
      name: "A short paragraph",
      input: { text: "Toolshed runs locally. Paste text and see the counts instantly!\n\nNothing leaves your browser." },
      expect: (o: unknown) => {
        const out = o as { words: number; sentences: number; paragraphs: number; lines: number };
        return out.words === 14 && out.sentences === 3 && out.paragraphs === 2 && out.lines === 3;
      },
    },
    {
      name: "Emoji and Hindi: characters vs bytes",
      input: { text: "नमस्ते 👍🏽" },
      expect: (o: unknown) => {
        const out = o as { characters: number; codePoints: number; utf16Units: number; utf8Bytes: number };
        return out.characters === 5 && out.codePoints === 9 && out.utf16Units === 11 && out.utf8Bytes === 27;
      },
    },
  ],
  related: ["unicode-inspector", "case-converter", "line-tools", "text-diff"],
  seo: {
    title: "Word & Character Counter - bytes, lines, reading time",
    description:
      "Count words, characters, lines, sentences and UTF-8 bytes, with reading time, an LLM token estimate and common length limits. Runs in your browser.",
    intro:
      "Paste text to count words, characters, lines and bytes. Emoji and Indian scripts are counted the way people see them, and the byte and UTF-16 counts show what databases and APIs see.",
    body: `## Why there are four different character counts

"How long is this text?" has several correct answers, and the one you need depends on who is asking:

- **Characters** are what a person sees: \`👍🏽\` is one character, and \`नमस्ते\` is three: न, म and the conjunct स्ते. This tool counts grapheme clusters with the browser's \`Intl.Segmenter\`, the same rules used for cursor movement.
- **Code points** count Unicode scalar values. \`👍🏽\` is two (the thumb and the skin-tone modifier), and Devanagari vowel signs and viramas are separate code points.
- **UTF-16 units** are JavaScript's \`string.length\`, and what Java, C#, and many APIs and form validators count. Emoji outside the Basic Multilingual Plane take two units each.
- **UTF-8 bytes** are what you store and send. ASCII is one byte per character, Devanagari three, and most emoji four. MySQL \`VARCHAR(n)\` counts characters, but index and row size limits are in bytes, and HTTP headers and many queues limit bytes.

The example "नमस्ते 👍🏽" shows the gap: 5 characters (counting the space), 9 code points, 11 UTF-16 units and 27 bytes. Conjuncts like स्ते became single characters in Unicode 15.1, so older browsers may count one or two more.

## Words, sentences and paragraphs

Words and sentences are found with \`Intl.Segmenter\` too, so they follow Unicode's segmentation rules rather than splitting on spaces. Numbers count as words. Paragraphs are blocks separated by a blank line.

## Reading and speaking time

Reading time uses 238 words per minute, the average silent reading rate for English non-fiction found in Brysbaert's 2019 meta-analysis of 190 studies. Speaking time uses 140 words per minute, a typical presentation pace.

## LLM token estimate

The token count is an estimate, not a tokenizer: English averages about four characters per token in GPT and Claude tokenizers, and Hindi, Chinese and other non-Latin scripts often use one token per character or more, so those are counted separately. Code, numbers and rare words use more tokens. For an exact count, use the model provider's token-counting API.

## Common limits

The tool checks the text against a few limits people hit every day: a 280-character X post, a 60-character SEO title, a 160-character meta description, a single 160-character SMS and a 72-character Git commit subject line (the first line). X actually weights some characters double and counts every link as 23, so treat that row as a guide.`,
    faq: [
      {
        q: "Why is the character count different from JavaScript's length?",
        a: "string.length counts UTF-16 code units, so an emoji outside the Basic Multilingual Plane counts as 2 and a family emoji can count as 11. This tool's character count uses grapheme clusters, which is what a person sees.",
      },
      {
        q: "How many bytes is a Hindi character?",
        a: "Each Devanagari code point is 3 bytes in UTF-8, and a visible character often combines two or three code points, such as a consonant plus a vowel sign. So नमस्ते is 3 characters, 6 code points and 18 bytes.",
      },
      {
        q: "How accurate is the token estimate?",
        a: "Within about 10 to 20 percent for ordinary English prose. It's less accurate for code, numbers and non-English text. Use your provider's token-counting endpoint when you need the exact number for billing or context limits.",
      },
      {
        q: "Is my text uploaded?",
        a: "No. All counting happens in your browser, and the page makes no network requests while you type.",
      },
    ],
  },
  since: "2026-12-10",
});
