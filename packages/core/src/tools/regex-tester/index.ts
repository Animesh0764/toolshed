import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { explain, redosRisks } from "./explain";

const MAX_MATCHES = 1000;

export default defineTool({
  id: "regex-tester",
  name: "Regex Tester",
  short: "Test JavaScript regexes: matches, groups, replace and split, plus an explanation.",
  category: "text-regex",
  keywords: [
    "regex tester",
    "regular expression tester",
    "regex online",
    "javascript regex",
    "regex replace",
    "regex named groups",
    "regex explain",
  ],
  aliases: ["regex", "regexp", "re"],
  runtime: "pure",
  heavy: true,
  input: z.object({
    pattern: z
      .string()
      .describe("Pattern (without slashes, or /pattern/flags)")
      .meta({ widget: "text", placeholder: "(?<year>\\d{4})-(?<month>\\d{2})" }),
    flags: z.string().default("g").describe("Flags (d g i m s u v y)").meta({ widget: "text", placeholder: "gi" }),
    text: z
      .string()
      .default("")
      .describe("Test string")
      .meta({ widget: "code", placeholder: "Released 2026-12-05, patched 2026-12-09" }),
    action: z.enum(["match", "replace", "split"]).default("match").describe("Action"),
    replacement: z
      .string()
      .default("")
      .describe("Replacement ($1, $<name>, $& allowed)")
      .meta({ widget: "text", showWhen: { action: ["replace"] } }),
  }),
  output: z.object({
    summary: z.string(),
    matches: z.array(z.object({ index: z.number(), match: z.string(), groups: z.string() })),
    result: z.string().optional().describe("Text after replace, or split parts as JSON"),
    explanation: z.array(z.object({ token: z.string(), meaning: z.string() })),
    warnings: z.array(z.string()),
  }),
  primary: "pattern",
  async run({ pattern: rawPattern, flags: rawFlags, text, action, replacement }) {
    if (!rawPattern) throw new ToolError("empty_input", "Enter a pattern.", { hint: "For example \\d+ or (?<word>\\w+)." });
    let pattern = rawPattern;
    let flags = rawFlags.trim();
    const slashed = /^\/([\s\S]+)\/([a-z]*)$/.exec(rawPattern);
    if (slashed) {
      pattern = slashed[1] as string;
      flags = slashed[2] || flags;
    }
    const bad = flags.replace(/[dgimsuvy]/g, "");
    if (bad)
      throw new ToolError("invalid_flags", `Unknown flag${bad.length > 1 ? "s" : ""}: ${bad}.`, {
        hint: "JavaScript flags are d g i m s u v y.",
      });
    if (new Set(flags).size !== flags.length) throw new ToolError("invalid_flags", "A flag is repeated.");
    if (flags.includes("u") && flags.includes("v"))
      throw new ToolError("invalid_flags", "The u and v flags can't be combined.", { hint: "v is a superset of u; use only v." });
    let re: RegExp;
    try {
      re = new RegExp(pattern, flags);
    } catch (e) {
      throw new ToolError(
        "invalid_regex",
        (e as Error).message.replace(/^Invalid regular expression: /, "Invalid regular expression: "),
        {
          hint: "Escape special characters such as ( ) [ ] { } . * + ? ^ $ | \\ with a backslash to match them literally.",
        },
      );
    }
    const warnings = redosRisks(pattern);
    const explanation = explain(pattern);
    if (!flags.includes("g") && action !== "split") warnings.push("Without the g flag only the first match is used.");
    if (/[\u{1F000}-\u{1FFFF}]/u.test(text) && !/[uv]/.test(flags) && /\.|\\w|\[/.test(pattern))
      warnings.push(
        "The text contains emoji or other astral characters. Without the u or v flag, . and character classes see them as two separate halves.",
      );
    if (/\^|\$/.test(pattern) && !flags.includes("m") && text.includes("\n"))
      warnings.push("^ and $ match only at the start and end of the whole text; add the m flag to match at every line.");

    const matches: { index: number; match: string; groups: string }[] = [];
    const g = new RegExp(re.source, flags.includes("g") ? flags : `${flags}g`);
    for (const m of text.matchAll(g)) {
      const groups = m.groups
        ? Object.entries(m.groups).map(([k, v]) => `${k}=${v === undefined ? "∅" : JSON.stringify(v)}`)
        : m.slice(1).map((v, i) => `$${i + 1}=${v === undefined ? "∅" : JSON.stringify(v)}`);
      matches.push({ index: m.index ?? 0, match: m[0], groups: groups.join(" ") });
      if (!flags.includes("g") || matches.length >= MAX_MATCHES) break;
    }
    if (matches.length >= MAX_MATCHES) warnings.push(`Showing the first ${MAX_MATCHES} matches.`);
    if (matches.some((m) => m.match === ""))
      warnings.push("The pattern can match an empty string, so it matches between characters too.");

    let result: string | undefined;
    if (action === "replace") result = text.replace(re, replacement);
    else if (action === "split") result = JSON.stringify(text.split(re), null, 2);

    const n = matches.length;
    return {
      summary: `${n === 0 ? "No match" : `${n} match${n === 1 ? "" : "es"}`} for /${pattern}/${flags}${action === "replace" ? " · replaced" : action === "split" ? ` · ${(JSON.parse(result ?? "[]") as unknown[]).length} parts` : ""}`,
      matches,
      ...(result !== undefined ? { result } : {}),
      explanation,
      warnings,
    };
  },
  examples: [
    {
      name: "Named groups: ISO dates",
      input: { pattern: "(?<year>\\d{4})-(?<month>\\d{2})-(?<day>\\d{2})", text: "Released 2026-12-05, patched 2026-12-09." },
      expect: {
        summary: "2 matches for /(?<year>\\d{4})-(?<month>\\d{2})-(?<day>\\d{2})/g",
        matches: [
          { index: 9, match: "2026-12-05", groups: 'year="2026" month="12" day="05"' },
          { index: 29, match: "2026-12-09", groups: 'year="2026" month="12" day="09"' },
        ],
        explanation: [
          { token: "(?<year>", meaning: 'start of capture group 1 named "year"' },
          { token: "\\d{4}", meaning: "a digit (0–9), exactly 4 times" },
          { token: ")", meaning: "end of group" },
          { token: "-", meaning: 'the character "-"' },
          { token: "(?<month>", meaning: 'start of capture group 2 named "month"' },
          { token: "\\d{2}", meaning: "a digit (0–9), exactly 2 times" },
          { token: ")", meaning: "end of group" },
          { token: "-", meaning: 'the character "-"' },
          { token: "(?<day>", meaning: 'start of capture group 3 named "day"' },
          { token: "\\d{2}", meaning: "a digit (0–9), exactly 2 times" },
          { token: ")", meaning: "end of group" },
        ],
        warnings: [],
      },
    },
    {
      name: "Replace: reformat dates",
      input: {
        pattern: "(\\d{4})-(\\d{2})-(\\d{2})",
        text: "2026-12-05 and 2026-12-09",
        action: "replace",
        replacement: "$3/$2/$1",
      },
      expect: (o: unknown) => (o as { result: string }).result === "05/12/2026 and 09/12/2026",
    },
    {
      name: "Catastrophic pattern warning",
      input: { pattern: "^(a+)+$", text: "aaaaaaaaaaaaaaaaaaaab" },
      expect: (o: unknown) =>
        (o as { warnings: string[]; matches: unknown[] }).warnings[0]?.startsWith("Nested quantifiers") === true,
    },
  ],
  related: ["text-diff", "url-encoder", "json-formatter", "http-status"],
  seo: {
    title: "Regex Tester — JavaScript regular expressions online",
    description:
      "Test JavaScript regular expressions in your browser: matches and named groups, replace and split previews, a plain-English explanation and ReDoS warnings.",
    intro:
      "Type a pattern and some text to see every match, its capture groups and position. Preview replace and split, read what each part of the pattern means, and get warned about patterns that can hang.",
    body: `## What this tool does

It runs your pattern with the browser's own JavaScript regex engine, the same one Node.js, Deno and Chrome use, so what you see is what your code gets. For each match you get its position, the matched text and every capture group, numbered (\`$1\`) or named (\`year="2026"\`). Unmatched optional groups show as \`∅\` (undefined). Switch the action to **replace** to preview \`String.prototype.replace\` with \`$1\`, \`$<name>\`, \`$&\` and \`$$\` in the replacement, or to **split** to see the parts.

You can type the pattern on its own or in literal form, \`/\\d+/gi\`, and the flags are read from it.

## Flags

- **g**: find all matches, not just the first.
- **i**: case-insensitive. **m**: \`^\` and \`$\` match at each line. **s**: \`.\` also matches newlines.
- **u**: Unicode mode, so emoji count as one character and \`\\p{L}\` property escapes work. **v**: the newer, stricter Unicode sets mode with class subtraction and intersection.
- **y**: sticky, match only at \`lastIndex\`. **d**: record match indices.

## Explanation

Each token of the pattern is explained in plain English: character classes, escapes like \`\\d\` and \`\\b\`, quantifiers (including lazy ones), groups, lookahead and lookbehind, and back-references. It's a quick way to read a pattern someone else wrote.

## Catastrophic backtracking

Patterns like \`^(a+)+$\` or \`(\\w*)*\` can take exponential time on inputs that almost match. This is the ReDoS vulnerability that has taken down real services. The tool warns about nested quantifiers and similar shapes, and it runs every test in a background worker that is **stopped after 10 seconds**, so a bad pattern can't freeze your tab. The CLI and MCP server enforce the same limit in a worker thread.

## Other warnings

You're told when \`^\`/\`$\` probably need the \`m\` flag, when only the first match is used because \`g\` is missing, when the pattern can match an empty string, and when the text has emoji that \`.\` will split without the \`u\` flag.

## From the terminal

\`toolshed regex "\\d+" --text "a1 b22" --json\` prints every match. Add \`--action replace --replacement "#"\` to preview a replacement.`,
    faq: [
      {
        q: "Which regex flavor does this use?",
        a: "JavaScript (ECMAScript), executed by your browser's engine. Most syntax is shared with PCRE, Python and Go, but lookbehind support, named group syntax and Unicode escapes differ between flavors.",
      },
      {
        q: "Why does my regex hang?",
        a: "Catastrophic backtracking: nested quantifiers like (a+)+ make the engine try exponentially many ways to match before failing. Rewrite the pattern so each character can be matched only one way, for example a+ instead of (a+)+.",
      },
      {
        q: "How do I use named groups in a replacement?",
        a: "Write $<name>. For example the pattern (?<y>\\d{4})-(?<m>\\d{2}) with the replacement $<m>/$<y> turns 2026-12 into 12/2026.",
      },
    ],
  },
  since: "2026-12-05",
});
