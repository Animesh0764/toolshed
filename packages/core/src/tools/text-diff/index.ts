import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const INVISIBLE: [RegExp, string][] = [
  [/\u200b/, "zero-width space (U+200B)"],
  [/\u00a0/, "non-breaking space (U+00A0)"],
  [/\ufeff/, "byte order mark / zero-width no-break space (U+FEFF)"],
  [/\u200c|\u200d/, "zero-width joiner/non-joiner"],
  [/[\u2028\u2029]/, "Unicode line/paragraph separator"],
  [/[\u202a-\u202e\u2066-\u2069]/, "bidirectional control character (can hide code, see Trojan Source)"],
];

/** Explain differences that are invisible in a normal diff. */
function explain(a: string, b: string): string[] {
  const out: string[] = [];
  if (a === b) return out;
  const lf = (s: string) => s.replace(/\r\n?/g, "\n");
  if (lf(a) === lf(b)) {
    out.push("The texts differ only in line endings (CRLF vs LF). Check .gitattributes or your editor's line-ending setting.");
    return out;
  }
  if (a.normalize("NFC") === b.normalize("NFC")) {
    out.push(
      "The texts differ only in Unicode normalization (for example é as one code point vs e + combining accent). They look identical but compare unequal.",
    );
    return out;
  }
  const trimLines = (s: string) => lf(s).replace(/[ \t]+$/gm, "");
  if (trimLines(a) === trimLines(b)) out.push("The texts differ only in trailing whitespace at the ends of lines.");
  else if (lf(a).replace(/\n+$/, "") === lf(b).replace(/\n+$/, ""))
    out.push("The texts differ only in trailing newlines at the end.");
  else if (lf(a).replace(/\s+/g, " ").trim() === lf(b).replace(/\s+/g, " ").trim())
    out.push("The texts differ only in whitespace (spaces, tabs, line breaks).");
  else if (a.toLowerCase() === b.toLowerCase()) out.push("The texts differ only in letter case.");
  for (const [re, name] of INVISIBLE) {
    const inA = re.test(a);
    const inB = re.test(b);
    if (inA !== inB) out.push(`Only the ${inA ? "original" : "changed"} text contains a ${name}.`);
  }
  if (/\t/.test(a) !== /\t/.test(b)) out.push("One side uses tabs and the other doesn't: indentation may differ.");
  return out;
}

export default defineTool({
  id: "text-diff",
  name: "Text Diff",
  short: "Compare two texts line by line, word by word or by character, as a unified diff.",
  category: "text-regex",
  keywords: [
    "text diff",
    "diff checker",
    "compare text online",
    "diff two files",
    "unified diff",
    "word diff",
    "find difference between two texts",
  ],
  aliases: ["diff", "textdiff", "compare"],
  runtime: "pure",
  input: z.object({
    left: z.string().describe("Original text").meta({ widget: "code", placeholder: "Paste the original text" }),
    right: z.string().describe("Changed text").meta({ widget: "code", placeholder: "Paste the changed text" }),
    granularity: z.enum(["lines", "words", "chars"]).default("lines").describe("Compare by"),
    ignoreWhitespace: z.boolean().default(false).describe("Ignore whitespace differences"),
    ignoreCase: z.boolean().default(false).describe("Ignore case"),
    context: z.number().int().min(0).max(50).default(3).describe("Context lines around changes"),
  }),
  output: z.object({
    summary: z.string(),
    identical: z.boolean(),
    unified: z.string().describe("Unified diff (git diff format)"),
    inline: z.string().optional().describe("Word or character diff with [-removed-]{+added+} markers"),
    stats: z.object({ added: z.number(), removed: z.number(), unchanged: z.number(), similarity: z.string() }),
    warnings: z.array(z.string()),
  }),
  primary: "left",
  async run({ left, right, granularity, ignoreWhitespace, ignoreCase, context }) {
    if (!left && !right)
      throw new ToolError("empty_input", "Both texts are empty.", {
        hint: "Paste the original on the left and the changed version on the right.",
      });
    const { createTwoFilesPatch, diffChars, diffLines, diffWordsWithSpace } = await import("diff");
    // Ignore whitespace = collapse runs of spaces/tabs and trim, so "a  b" equals "a b" (jsdiff's own option only trims).
    const norm = (l: string) => {
      let x = ignoreWhitespace ? l.replace(/[ \t]+/g, " ").trim() : l;
      if (ignoreCase) x = x.toLowerCase();
      return x;
    };
    const comparator = ignoreWhitespace || ignoreCase ? (a: string, b: string) => norm(a) === norm(b) : undefined;
    // jsdiff's base Diff honors options.comparator for every diff type; its line-diff typings just don't declare it.
    const opts = (comparator ? { comparator } : {}) as Record<string, never>;
    const lineChanges = diffLines(left, right, opts);
    let added = 0;
    let removed = 0;
    let unchanged = 0;
    for (const c of lineChanges) {
      const n = c.count ?? 0;
      if (c.added) added += n;
      else if (c.removed) removed += n;
      else unchanged += n;
    }
    const identical = added === 0 && removed === 0;
    const unified = identical
      ? ""
      : createTwoFilesPatch("a", "b", left, right, "", "", { context, ...opts })
          .split("\n")
          .filter((l) => !/^(Index: |={10,}$)/.test(l)) // keep ---/+++ headers and hunks
          .join("\n")
          .replace(/\n$/, "");

    let inline: string | undefined;
    if (granularity !== "lines" && !identical) {
      const parts =
        granularity === "words" ? diffWordsWithSpace(left, right, { ignoreCase }) : diffChars(left, right, { ignoreCase });
      inline = parts.map((p) => (p.added ? `{+${p.value}+}` : p.removed ? `[-${p.value}-]` : p.value)).join("");
    }
    const total = Math.max(added + unchanged, removed + unchanged, 1);
    const similarity = `${Math.round((unchanged / total) * 100)}%`;
    const warnings = explain(left, right);
    if (identical && left !== right && (ignoreCase || ignoreWhitespace))
      warnings.unshift(
        `Identical when ignoring ${[ignoreCase && "case", ignoreWhitespace && "whitespace"].filter(Boolean).join(" and ")}.`,
      );
    return {
      summary: identical
        ? left === right
          ? "Identical"
          : "No differences with the current options"
        : `${removed} line${removed === 1 ? "" : "s"} removed, ${added} added · ${similarity} similar`,
      identical,
      unified,
      ...(inline !== undefined ? { inline } : {}),
      stats: { added, removed, unchanged, similarity },
      warnings,
    };
  },
  examples: [
    {
      name: "Config change",
      input: {
        left: "server:\n  port: 8080\n  host: 0.0.0.0\nlogging:\n  level: info\n",
        right: "server:\n  port: 9090\n  host: 0.0.0.0\nlogging:\n  level: debug\n  format: json\n",
      },
      expect: {
        summary: "2 lines removed, 3 added · 50% similar",
        identical: false,
        unified:
          "--- a\n+++ b\n@@ -1,5 +1,6 @@\n server:\n-  port: 8080\n+  port: 9090\n   host: 0.0.0.0\n logging:\n-  level: info\n+  level: debug\n+  format: json",
        stats: { added: 3, removed: 2, unchanged: 3, similarity: "50%" },
        warnings: [],
      },
    },
    {
      name: "Word diff",
      input: {
        left: "The quick brown fox jumps over the lazy dog.",
        right: "The quick red fox leaps over the lazy dog!",
        granularity: "words",
      },
      expect: (o: unknown) =>
        (o as { inline: string }).inline === "The quick [-brown-]{+red+} fox [-jumps-]{+leaps+} over the lazy dog[-.-]{+!+}",
    },
    {
      name: "Invisible difference",
      input: { left: "API_KEY=abc123\nREGION=ap-south-1\n", right: "API_KEY=abc123\r\nREGION=ap-south-1\r\n" },
      expect: (o: unknown) =>
        (o as { warnings: string[] }).warnings[0]?.startsWith("The texts differ only in line endings") === true,
    },
  ],
  related: ["json-diff", "env-diff", "regex-tester", "yaml-json"],
  seo: {
    title: "Text Diff — compare two texts, unified or word diff",
    description:
      "Compare two texts in your browser line by line, word by word or character by character. Get a unified diff and find invisible differences like CRLF or NBSP.",
    intro:
      "Paste two versions of a text to see what changed, as a git-style unified diff or a word-level diff. Differences you can't see, such as line endings and invisible characters, are explained.",
    body: `## What this tool does

It compares an original and a changed text and shows the differences as a **unified diff**, the format \`git diff\` and \`diff -u\` print: lines starting with \`-\` were removed, lines with \`+\` were added, and \`@@\` headers give the line numbers of each change. You get counts of added, removed and unchanged lines and a similarity percentage.

For prose, or code where a line changed slightly, switch to a **word** or **character** diff: the result marks removed text as \`[-old-]\` and added text as \`{+new+}\` inline, like \`git diff --word-diff\`, so a one-word change in a long line is easy to spot.

## Options

- **Ignore whitespace** treats lines as equal when they differ only in spaces and tabs, useful after reformatting.
- **Ignore case** compares case-insensitively.
- **Context** sets how many unchanged lines surround each change in the unified diff (3 by default, like git). Use 0 for only the changed lines.

## Differences you can't see

Two texts can look identical and still compare unequal. When that happens, the tool tells you why:

- **Line endings**: Windows CRLF vs Unix LF, a common cause of "every line changed" diffs and of broken shell scripts (\`/bin/bash^M: bad interpreter\`).
- **Unicode normalization**: \`é\` can be one code point or \`e\` plus a combining accent.
- **Invisible characters**: zero-width spaces, non-breaking spaces, a byte order mark, or bidirectional control characters (which can disguise code, as in the Trojan Source attack).
- **Trailing whitespace**, **trailing newlines**, tabs vs spaces, and letter case.

## Structured data

For JSON, use JSON Diff, which ignores key order and reports paths; for \`.env\` files, use .env Diff, which masks secrets. A text diff of reformatted JSON shows every line as changed.

## From the terminal

\`toolshed diff @old.txt --right @new.txt --raw\` prints a unified diff you can save as a patch, and \`--granularity words\` adds the inline word diff.`,
    faq: [
      {
        q: "Why does every line show as changed?",
        a: "Usually line endings: one file uses Windows CRLF and the other Unix LF. The tool detects this and says so. Convert both to the same line ending, or configure git's core.autocrlf / .gitattributes.",
      },
      {
        q: "Can I apply the output as a patch?",
        a: "Yes. It's a standard unified diff with placeholder file names a and b. Replace them with the real path in the --- and +++ lines and apply it with patch or git apply.",
      },
      {
        q: "What does the similarity percentage mean?",
        a: "The share of lines that are unchanged, relative to the longer of the two texts. 100% means identical.",
      },
    ],
  },
  since: "2026-12-05",
});
