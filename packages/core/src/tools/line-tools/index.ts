import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const OPS = [
  "trim",
  "remove-blank",
  "dedupe",
  "sort",
  "sort-natural",
  "sort-length",
  "reverse",
  "shuffle",
  "number",
  "lowercase",
  "uppercase",
] as const;
type Op = (typeof OPS)[number];

const LABELS: Record<Op, string> = {
  trim: "trimmed whitespace",
  "remove-blank": "removed blank lines",
  dedupe: "removed duplicates",
  sort: "sorted A→Z",
  "sort-natural": "sorted naturally (2 before 10)",
  "sort-length": "sorted by length",
  reverse: "reversed",
  shuffle: "shuffled",
  number: "numbered",
  lowercase: "lowercased",
  uppercase: "uppercased",
};

/** Fixed order so the result never depends on the order the options were ticked. */
const ORDER: Op[] = [
  "trim",
  "lowercase",
  "uppercase",
  "remove-blank",
  "dedupe",
  "sort",
  "sort-natural",
  "sort-length",
  "shuffle",
  "reverse",
  "number",
];

export default defineTool({
  id: "line-tools",
  name: "Line Tools - Sort, Dedupe, Trim",
  short: "Sort, dedupe, trim, reverse, shuffle and number lines, and remove blank ones.",
  category: "text-regex",
  keywords: [
    "sort lines",
    "remove duplicate lines",
    "dedupe",
    "unique lines",
    "remove blank lines",
    "trim lines",
    "shuffle lines",
    "number lines",
  ],
  aliases: ["lines", "sort-lines", "uniq"],
  runtime: "pure",
  input: z.object({
    text: z.string().describe("Lines of text").meta({ widget: "textarea", placeholder: "banana\napple\n\nBanana\ncherry" }),
    ops: z
      .array(z.enum(OPS))
      .default(["trim", "remove-blank", "dedupe", "sort"])
      .describe("Operations, applied in a fixed order: trim, case, blanks, dedupe, sort, shuffle, reverse, number"),
    ignoreCase: z.boolean().default(false).describe("Ignore case when sorting and finding duplicates"),
    descending: z.boolean().default(false).describe("Sort Z→A / longest first"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    linesIn: z.number().int(),
    linesOut: z.number().int(),
    removedDuplicates: z
      .array(z.object({ line: z.string(), count: z.number().int() }))
      .describe("Lines that appeared more than once, with how often"),
  }),
  primary: "text",
  run({ text, ops, ignoreCase, descending }, ctx) {
    if (!text) throw new ToolError("empty_input", "Input is empty.", { hint: "Paste some lines, one item per line." });
    const set = new Set(ops);
    let lines = text.split(/\r\n|\r|\n/);
    if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop(); // a trailing newline isn't an extra empty line
    const linesIn = lines.length;
    const key = (s: string) => (ignoreCase ? s.toLowerCase() : s);
    const collator = new Intl.Collator(undefined, { sensitivity: ignoreCase ? "accent" : "variant", numeric: false });
    const natural = new Intl.Collator(undefined, { sensitivity: ignoreCase ? "accent" : "variant", numeric: true });
    const removedDuplicates: { line: string; count: number }[] = [];
    for (const op of ORDER) {
      if (!set.has(op)) continue;
      switch (op) {
        case "trim":
          lines = lines.map((l) => l.trim());
          break;
        case "lowercase":
          lines = lines.map((l) => l.toLowerCase());
          break;
        case "uppercase":
          lines = lines.map((l) => l.toUpperCase());
          break;
        case "remove-blank":
          lines = lines.filter((l) => l.trim());
          break;
        case "dedupe": {
          const counts = new Map<string, { line: string; count: number }>();
          const kept: string[] = [];
          for (const l of lines) {
            const k = key(l);
            const c = counts.get(k);
            if (c) c.count++;
            else {
              counts.set(k, { line: l, count: 1 });
              kept.push(l);
            }
          }
          for (const c of counts.values()) if (c.count > 1) removedDuplicates.push(c);
          lines = kept;
          break;
        }
        case "sort":
          lines = [...lines].sort((a, b) => collator.compare(a, b) * (descending ? -1 : 1));
          break;
        case "sort-natural":
          lines = [...lines].sort((a, b) => natural.compare(a, b) * (descending ? -1 : 1));
          break;
        case "sort-length":
          lines = [...lines].sort((a, b) => (a.length - b.length) * (descending ? -1 : 1) || collator.compare(a, b));
          break;
        case "shuffle": {
          // Fisher–Yates with ctx.random, so results are reproducible in tests.
          const a = [...lines];
          const r = ctx.random(a.length * 4);
          for (let i = a.length - 1; i > 0; i--) {
            const n =
              (((r[i * 4] ?? 0) << 24) | ((r[i * 4 + 1] ?? 0) << 16) | ((r[i * 4 + 2] ?? 0) << 8) | (r[i * 4 + 3] ?? 0)) >>> 0;
            const j = n % (i + 1);
            [a[i], a[j]] = [a[j] as string, a[i] as string];
          }
          lines = a;
          break;
        }
        case "reverse":
          lines = [...lines].reverse();
          break;
        case "number": {
          const w = String(lines.length).length;
          lines = lines.map((l, i) => `${String(i + 1).padStart(w, " ")}. ${l}`);
          break;
        }
      }
    }
    const done = ORDER.filter((o) => set.has(o)).map((o) => LABELS[o]);
    return {
      summary: `${linesIn} → ${lines.length} line${lines.length === 1 ? "" : "s"}${done.length ? ` · ${done.join(", ")}` : ""}`,
      result: lines.join("\n"),
      linesIn,
      linesOut: lines.length,
      removedDuplicates,
    };
  },
  examples: [
    {
      name: "Clean up a list: trim, drop blanks, dedupe, sort",
      input: { text: "  banana\napple\n\ncherry\nbanana \napple\n" },
      expect: {
        summary: "6 → 3 lines · trimmed whitespace, removed blank lines, removed duplicates, sorted A→Z",
        result: "apple\nbanana\ncherry",
        linesIn: 6,
        linesOut: 3,
        removedDuplicates: [
          { line: "banana", count: 2 },
          { line: "apple", count: 2 },
        ],
      },
    },
    {
      name: "Natural sort of file names",
      input: { text: "file10.txt\nfile2.txt\nfile1.txt", ops: ["sort-natural"] },
      expect: (o: unknown) => (o as { result: string }).result === "file1.txt\nfile2.txt\nfile10.txt",
    },
  ],
  related: ["text-diff", "text-stats", "case-converter", "csv-to-json"],
  seo: {
    title: "Line Tools - sort, dedupe, trim and remove blank lines",
    description:
      "Sort lines A to Z or naturally, remove duplicate and blank lines, trim whitespace, reverse, shuffle and number them. Runs in your browser, nothing uploaded.",
    intro:
      "Paste a list and clean it up: trim spaces, drop blank lines, remove duplicates and sort, in one step. Duplicates are listed with how often they appeared.",
    body: `## What each operation does

- **Trim** removes spaces and tabs at the start and end of every line, so "banana " and "banana" become the same line.
- **Remove blank lines** drops empty lines and lines that are only whitespace.
- **Remove duplicates** keeps the first occurrence of each line, in its original position, and lists the lines that were repeated with their counts. It's like \`sort -u\`, but it doesn't need to sort first.
- **Sort A→Z** uses locale-aware comparison (\`Intl.Collator\`), so accented letters sort next to their plain versions instead of after "z".
- **Natural sort** compares numbers inside lines by value: \`file2\` comes before \`file10\`. Use it for file names, versions and anything numbered.
- **Sort by length** puts the shortest lines first, with ties sorted alphabetically.
- **Reverse**, **shuffle** and **number** do what they say. Numbering pads the numbers so the text lines up.
- **Lowercase** and **uppercase** change every line.

## The order operations run in

Operations always run in the same order, whatever order you pick them in: trim, change case, remove blanks, dedupe, sort, shuffle, reverse, then number. That way the same choices always give the same result, and combinations behave as you'd expect: trimming before deduping means lines that differ only by trailing spaces count as duplicates, and numbering last numbers the final list.

## Ignore case

With "ignore case" on, \`Apple\` and \`apple\` count as duplicates (the first spelling is kept) and sort together. Without it, they are different lines.

## Same as the command line

The usual shell equivalents are \`sort\`, \`sort -V\` for natural order, \`sort -u\` or \`awk '!seen[$0]++'\` to dedupe while keeping order, \`tac\` to reverse, \`shuf\` to shuffle and \`nl\` to number. This tool gives the same results without remembering the flags, and the CLI version takes piped input: \`cat list.txt | npx toolshed-cli lines -\`.

A trailing newline at the end of the input isn't treated as an extra empty line.`,
    faq: [
      {
        q: "How do I remove duplicate lines but keep the original order?",
        a: "Choose only 'Remove duplicates' and leave the sort options off. The first occurrence of each line stays where it was. Add 'Trim' if lines may differ only by trailing spaces.",
      },
      {
        q: "What is natural sort?",
        a: "Natural sort compares runs of digits as numbers, so item2 sorts before item10. Plain alphabetical sort compares character by character and puts item10 first because '1' comes before '2'.",
      },
      {
        q: "Is the shuffle random?",
        a: "Yes. It uses a Fisher-Yates shuffle with random numbers from your browser's crypto API, so every order is equally likely.",
      },
      {
        q: "Is there a size limit?",
        a: "Only your browser's memory. Lists of hundreds of thousands of lines sort in well under a second, and nothing is uploaded.",
      },
    ],
  },
  since: "2026-12-10",
});
