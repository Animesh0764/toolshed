import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { expandBraces, globToRegExp } from "./glob";

export default defineTool({
  id: "glob-tester",
  name: "Glob Pattern Tester",
  short: "Test glob patterns like src/**/*.ts against paths, with braces, negation and dotfiles.",
  category: "text-regex",
  keywords: [
    "glob tester",
    "glob pattern",
    "minimatch",
    "wildcard matcher",
    "globstar",
    "fast-glob",
    "tsconfig include pattern",
    "file pattern matching",
  ],
  aliases: ["glob", "minimatch"],
  runtime: "pure",
  input: z.object({
    patterns: z
      .string()
      .describe("Glob patterns, one per line; start a line with ! to exclude")
      .meta({ widget: "textarea", placeholder: "src/**/*.{ts,tsx}\n!**/*.test.ts" }),
    paths: z
      .string()
      .describe("Paths to test, one per line")
      .meta({ widget: "textarea", placeholder: "src/index.ts\nsrc/app/page.tsx\nsrc/index.test.ts\nREADME.md" }),
    dot: z.boolean().default(false).describe("Let wildcards match names starting with a dot (.env, .github)"),
    nocase: z.boolean().default(false).describe("Case-insensitive matching"),
    basename: z.boolean().default(false).describe("Patterns without a slash match the file name in any folder (like .gitignore)"),
  }),
  output: z.object({
    summary: z.string(),
    results: z.array(
      z.object({ path: z.string(), matched: z.boolean(), by: z.string().describe("Pattern that included or excluded it") }),
    ),
    matched: z.array(z.string()),
    patterns: z.array(z.object({ pattern: z.string(), negated: z.boolean(), expanded: z.array(z.string()), regex: z.string() })),
    warnings: z.array(z.string()),
  }),
  primary: "patterns",
  run({ patterns, paths, dot, nocase, basename }) {
    const pats = patterns
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
    if (!pats.length)
      throw new ToolError("empty_input", "No patterns.", { hint: "Enter a glob such as src/**/*.ts, one per line." });
    const list = paths
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/\\/g, "/").replace(/^\.\//, ""))
      .filter(Boolean);
    if (!list.length)
      throw new ToolError("no_paths", "No paths to test.", {
        hint: "Paste file paths, one per line, such as the output of git ls-files.",
      });
    const warnings: string[] = [];
    const compiled = pats.map((raw) => {
      const negated = raw.startsWith("!");
      const pattern = negated ? raw.slice(1) : raw;
      if (/[@!+*?]\(/.test(pattern))
        warnings.push(`"${raw}" looks like an extglob (@(…), !(…), +(…)), which this tester treats literally.`);
      if (/\\/.test(pattern) && /\\[a-z0-9]/i.test(pattern) && !/\\[*?[\]{}!\\]/.test(pattern))
        warnings.push(
          `"${raw}" contains a backslash, which escapes the next character. Use forward slashes in globs, even on Windows.`,
        );
      const expanded = expandBraces(pattern);
      const res = expanded.map((e) => globToRegExp(e, { dot, nocase, basename }));
      return { raw, pattern, negated, expanded, res };
    });
    if (compiled.every((c) => c.negated))
      warnings.push("Every pattern is negated, so nothing can match. Add a positive pattern such as **/*.");
    const results = list.map((path) => {
      const inc = compiled.find((c) => !c.negated && c.res.some((r) => r.test(path)));
      const exc = compiled.find((c) => c.negated && c.res.some((r) => r.test(path)));
      if (exc && inc) return { path, matched: false, by: exc.raw };
      if (inc) return { path, matched: true, by: inc.raw };
      return { path, matched: false, by: "" };
    });
    const matched = results.filter((r) => r.matched).map((r) => r.path);
    const hidden = list.filter((p) => !dot && /(^|\/)\./.test(p) && !matched.includes(p));
    if (hidden.length && compiled.some((c) => !c.negated && /\*/.test(c.pattern)))
      warnings.push(
        `${hidden.length} path${hidden.length > 1 ? "s" : ""} with a dot-folder or dotfile didn't match. Wildcards skip dotfiles unless "dot" is on.`,
      );
    return {
      summary: `${matched.length} of ${list.length} path${list.length === 1 ? "" : "s"} match`,
      results,
      matched,
      patterns: compiled.map((c) => ({
        pattern: c.raw,
        negated: c.negated,
        expanded: c.expanded,
        regex: c.res.map((r) => r.source).join(" | "),
      })),
      warnings,
    };
  },
  examples: [
    {
      name: "TypeScript sources without tests",
      input: {
        patterns: "src/**/*.{ts,tsx}\n!**/*.test.ts",
        paths:
          "src/index.ts\nsrc/app/page.tsx\nsrc/lib/deep/util.ts\nsrc/index.test.ts\nsrc/styles.css\ntest/setup.ts\nsrc/.hidden/secret.ts",
      },
      expect: (o: unknown) => {
        const out = o as { matched: string[] };
        return JSON.stringify(out.matched) === JSON.stringify(["src/index.ts", "src/app/page.tsx", "src/lib/deep/util.ts"]);
      },
    },
    {
      name: "Dotfiles need the dot option",
      input: { patterns: "**/*.yml", paths: ".github/workflows/ci.yml\ndocker-compose.yml", dot: true },
      expect: (o: unknown) => (o as { matched: string[] }).matched.length === 2,
    },
  ],
  related: ["gitignore-generator", "regex-tester", "ascii-tree", "robots-txt-tester"],
  seo: {
    title: "Glob Pattern Tester - test **/*.ts against paths",
    description:
      "Test glob patterns against file paths: *, **, ?, [abc], {a,b} braces, ! exclusions and dotfiles, with the regex each pattern compiles to. Runs in your browser.",
    intro:
      "Enter one or more glob patterns and a list of paths to see which paths match and which pattern decided it. Uses the same rules as minimatch, fast-glob and most JavaScript tools.",
    body: `## Glob syntax

| Pattern | Matches |
| --- | --- |
| \`*\` | Any characters within one path segment, not \`/\` |
| \`**\` | Any number of folders, including none, when it's a whole segment |
| \`?\` | Exactly one character, not \`/\` |
| \`[abc]\`, \`[a-z]\` | One character from the set or range |
| \`[!abc]\` | One character not in the set |
| \`{ts,tsx}\` | Either alternative; braces nest, and \`{1..5}\` is a range |
| \`\\*\` | A literal asterisk |

So \`src/**/*.ts\` matches \`src/index.ts\` and \`src/a/b/c.ts\`, while \`src/*.ts\` matches only files directly in \`src\`.

## Dotfiles

By default, wildcards don't match a name that starts with a dot: \`**/*.yml\` skips \`.github/workflows/ci.yml\`, and \`*\` skips \`.env\`. This is how minimatch, fast-glob, globby and shells behave, and it's the most common reason a pattern "doesn't work". Turn on "dot" to include them, or write the dot explicitly: \`.github/**/*.yml\`.

## Exclusions

A line starting with \`!\` excludes paths. A path matches when it matches at least one positive pattern and no negative pattern, whatever the order of the lines; that's how fast-glob, globby and tools built on them, such as Vite, ESLint flat config ignores and many CLIs, treat \`!\`. The results table shows which pattern included or excluded each path.

## Basename matching

With "basename" on, a pattern with no slash matches the file name in any folder, so \`*.log\` matches \`logs/app/today.log\`. That's how .gitignore patterns behave, and minimatch's \`matchBase\` option. Without it, \`*.log\` only matches at the top level.

## Where this applies

Globs appear in \`tsconfig.json\` \`include\` and \`exclude\`, \`package.json\` \`files\`, ESLint and Prettier config, GitHub Actions \`paths\` filters, Jest's \`testMatch\`, Vitest's \`include\`, Tailwind's \`content\` and lint-staged. Each tool has small differences, so check edge cases against its docs; the regex shown for each pattern makes the exact behaviour visible. Bash's own globbing doesn't support \`**\` unless \`shopt -s globstar\` is set.`,
    faq: [
      {
        q: "Why doesn't **/*.yml match .github/workflows/ci.yml?",
        a: "Wildcards skip names that start with a dot, and .github is one. Turn on the dot option (dot: true in minimatch and fast-glob), or start the pattern with .github/.",
      },
      {
        q: "What's the difference between * and **?",
        a: "* matches within one folder name or file name and never crosses a slash. ** as a whole path segment matches any number of folders, including none, so src/**/x.ts matches src/x.ts and src/a/b/x.ts.",
      },
      {
        q: "Does the order of ! patterns matter?",
        a: "Not here: a path is excluded if any ! pattern matches it, as in fast-glob and globby. .gitignore is different: there, later lines override earlier ones, so use the .gitignore tester for ignore files.",
      },
    ],
  },
  since: "2026-12-10",
});
