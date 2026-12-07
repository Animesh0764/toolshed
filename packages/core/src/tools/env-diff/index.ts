import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { fingerprint, looksPlaceholder, parseEnv } from "../../lib/dotenv";

const show = async (v: string | undefined, reveal: boolean) => {
  if (v === undefined) return "";
  if (v === "") return "(empty)";
  return reveal ? v : `•••• ${v.length} chars · ${await fingerprint(v)}`;
};

export default defineTool({
  id: "env-diff",
  name: ".env Diff",
  short: "Compare two .env files: missing, extra and changed keys, with values masked by default.",
  category: "backend",
  keywords: [
    "env diff",
    "compare env files",
    "dotenv diff",
    ".env.example missing keys",
    "environment variables diff",
    "compare staging production env",
  ],
  aliases: ["envdiff", "dotenv-diff"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    left: z
      .string()
      .describe("First .env (e.g. .env.example or staging)")
      .meta({ widget: "code", lang: "dotenv", placeholder: "DATABASE_URL=postgres://…\nPORT=8080" }),
    right: z
      .string()
      .describe("Second .env (e.g. .env or production)")
      .meta({ widget: "code", lang: "dotenv", placeholder: "DATABASE_URL=postgres://…\nPORT=3000" }),
    showValues: z.boolean().default(false).describe("Show values (masked by default)"),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().describe("true when both files define the same keys"),
    missingInRight: z.array(z.string()).describe("Keys only in the first file"),
    missingInLeft: z.array(z.string()).describe("Keys only in the second file"),
    changed: z.array(z.object({ key: z.string(), left: z.string(), right: z.string() })),
    sameCount: z.number(),
    warnings: z.array(z.string()),
  }),
  primary: "left",
  async run({ left, right, showValues }) {
    if (!left.trim() || !right.trim())
      throw new ToolError("empty_input", "Paste a .env file on both sides.", {
        hint: "For example .env.example on the left and your .env on the right.",
      });
    const a = parseEnv(left, "first file");
    const b = parseEnv(right, "second file");
    const warnings = [...a.warnings.map((w) => `First: ${w}`), ...b.warnings.map((w) => `Second: ${w}`)];
    const missingInRight = [...a.map.keys()].filter((k) => !b.map.has(k));
    const missingInLeft = [...b.map.keys()].filter((k) => !a.map.has(k));
    const changed: { key: string; left: string; right: string }[] = [];
    let sameCount = 0;
    for (const [k, va] of a.map) {
      const vb = b.map.get(k);
      if (vb === undefined) continue;
      if (va === vb) {
        sameCount++;
        continue;
      }
      changed.push({ key: k, left: await show(va, showValues), right: await show(vb, showValues) });
      if (va.trim() === vb.trim()) warnings.push(`${k}: the values differ only in leading or trailing whitespace.`);
      else if (va.replace(/^["']|["']$/g, "") === vb.replace(/^["']|["']$/g, ""))
        warnings.push(`${k}: the values differ only in quoting.`);
    }
    for (const [label, env] of [
      ["first", a.map],
      ["second", b.map],
    ] as const) {
      const empty = [...env].filter(([, v]) => v === "").map(([k]) => k);
      if (empty.length) warnings.push(`Empty in the ${label} file: ${empty.join(", ")}.`);
      const ph = [...env].filter(([, v]) => looksPlaceholder(v)).map(([k]) => k);
      if (ph.length) warnings.push(`Placeholder-looking values in the ${label} file: ${ph.join(", ")}.`);
    }
    const valid = missingInLeft.length === 0 && missingInRight.length === 0;
    const parts = [
      missingInRight.length && `${missingInRight.length} missing from the second`,
      missingInLeft.length && `${missingInLeft.length} extra in the second`,
      changed.length && `${changed.length} changed`,
      `${sameCount} identical`,
    ].filter(Boolean);
    return { summary: parts.join(" · "), valid, missingInRight, missingInLeft, changed, sameCount, warnings };
  },
  examples: [
    {
      name: ".env.example vs .env",
      input: {
        left: "# Required\nDATABASE_URL=postgres://user:pass@localhost:5432/app\nREDIS_URL=redis://localhost:6379\nSTRIPE_SECRET_KEY=sk_test_changeme\nPORT=8080\nLOG_LEVEL=info\n",
        right:
          'DATABASE_URL="postgres://app:s3cr3t@db.internal:5432/app"\nPORT=3000\nLOG_LEVEL=info\nSENTRY_DSN=https://abc@o1.ingest.sentry.io/1\nexport STRIPE_SECRET_KEY=sk_live_51Hx\n',
      },
      expect: (o: unknown) => {
        const out = o as {
          valid: boolean;
          missingInRight: string[];
          missingInLeft: string[];
          changed: { key: string; left: string }[];
          sameCount: number;
        };
        return (
          out.valid === false &&
          out.missingInRight.join() === "REDIS_URL" &&
          out.missingInLeft.join() === "SENTRY_DSN" &&
          out.changed.map((c) => c.key).join() === "DATABASE_URL,STRIPE_SECRET_KEY,PORT" &&
          out.changed.every((c) => c.left.startsWith("•••• ")) &&
          out.sameCount === 1
        );
      },
    },
    {
      name: "Same keys, values shown",
      input: { left: "A=1\nB=hello\n", right: "B='hello'\nA=2\n", showValues: true },
      expect: {
        summary: "1 changed · 1 identical",
        valid: true,
        missingInRight: [],
        missingInLeft: [],
        changed: [{ key: "A", left: "1", right: "2" }],
        sameCount: 1,
        warnings: [],
      },
    },
  ],
  related: ["env-converter", "json-diff", "text-diff", "secret-generator"],
  seo: {
    title: ".env Diff — compare environment files safely",
    description:
      "Compare two .env files in your browser: keys missing from production, extra keys, and changed values, masked by default and compared by fingerprint.",
    intro:
      "Paste two .env files, such as .env.example and .env, or staging and production. You see which keys are missing, which are extra, and which values differ, without the values being shown unless you ask.",
    body: `## What this tool does

It parses both files the way the Node \`dotenv\` package does and compares them key by key:

- **Missing**: keys in the first file but not the second. With \`.env.example\` on the left, these are the variables your local \`.env\` still needs, the classic cause of "works on my machine".
- **Extra**: keys only in the second file, often stale variables nobody removed.
- **Changed**: keys in both with different values.
- **Identical**: counted, not listed.

Key order, comments, blank lines and \`export\` prefixes don't matter, and \`A="x"\` equals \`A=x\` because quotes aren't part of the value.

## Values stay hidden

\`.env\` files hold database passwords and API keys, so values are **masked by default**. A changed value is shown as its length plus a short SHA-256 fingerprint (\`•••• 32 chars · 9f2c1a7b\`): equal fingerprints mean equal values, so you can tell whether staging and production share a secret without displaying it. Turn on **show values** when the files aren't sensitive. Nothing is stored or sent, and sharing this tool's input by link is disabled.

## Parsing rules

The parser follows \`dotenv\`: \`KEY=value\` lines, \`#\` comments (a \`#\` after whitespace starts an inline comment in unquoted values), single, double and backtick quotes, \`\\n\` escapes and real line breaks inside double quotes, and an optional \`export\` prefix. When a key appears twice, the last one wins, as in \`dotenv\`, and you get a warning. You can also paste a JSON object instead of a \`.env\` file.

## Warnings

The tool points out values that differ only in surrounding whitespace or quoting (easy to miss, hard to debug), empty values, placeholder values left from a template such as \`changeme\`, \`tbd\` or \`<your-key>\`, and variable names that aren't portable across shells.

## From the terminal

\`toolshed env-diff @.env.example --right @.env\` exits with code 1 when the key sets differ, which makes it a one-line CI check that every documented variable is set.`,
    faq: [
      {
        q: "How do I check that .env has every key from .env.example?",
        a: "Put .env.example on the left and .env on the right. Keys listed under 'missing from the second' are the ones you still need to set.",
      },
      {
        q: "Are my secrets safe here?",
        a: "Parsing and comparison run in your browser and nothing is sent anywhere. Values are masked unless you turn them on, the input isn't saved, and share links are disabled for this tool.",
      },
      {
        q: "What is the fingerprint next to masked values?",
        a: "The first 8 hex characters of the value's SHA-256 hash. Equal values have equal fingerprints, so you can compare without seeing them. It can't be reversed for real secrets, but short guessable values like 'true' could be guessed from it.",
      },
    ],
  },
  since: "2026-12-05",
});
