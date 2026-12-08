import { z } from "zod";
import { defineTool } from "../../define";
import { formatJson } from "./logic";

export default defineTool({
  id: "json-formatter",
  name: "JSON Formatter & Validator",
  short: "Format, validate, minify and sort JSON, with exact line and column for errors.",
  category: "json-data",
  keywords: [
    "json formatter",
    "json validator",
    "json beautifier",
    "pretty print json",
    "minify json",
    "sort json keys",
    "json lint",
  ],
  aliases: ["json", "jq-format"],
  runtime: "pure",
  input: z.object({
    text: z.string().describe("JSON to format").meta({ widget: "code", lang: "json", placeholder: '{"hello": "world"}' }),
    indent: z.enum(["2", "4", "tab"]).default("2").describe("Indentation"),
    sortKeys: z.boolean().default(false).describe("Sort object keys alphabetically"),
    minify: z.boolean().default(false).describe("Minify (single line, no whitespace)"),
  }),
  output: z.object({
    summary: z.string(),
    formatted: z.string(),
    warnings: z.array(z.string()),
    stats: z.object({
      type: z.string(),
      keys: z.number(),
      depth: z.number(),
      bytesIn: z.number(),
      bytesOut: z.number(),
    }),
  }),
  primary: "text",
  async run({ text, indent, sortKeys, minify }) {
    const r = await formatJson(text, { indent, sortKeys, minify });
    const s = r.stats;
    return {
      summary: `Valid JSON · ${s.type} · ${s.keys} ${s.keys === 1 ? "key" : "keys"} · depth ${s.depth} · ${s.bytesIn} → ${s.bytesOut} bytes`,
      formatted: r.formatted,
      warnings: r.warnings,
      stats: s,
    };
  },
  examples: [
    {
      name: "Nested object",
      input: { text: '{"name":"toolshed","tags":["json","cli"],"meta":{"v":1}}' },
      expect: {
        summary: "Valid JSON · object · 4 keys · depth 2 · 56 → 91 bytes",
        formatted: '{\n  "name": "toolshed",\n  "tags": [\n    "json",\n    "cli"\n  ],\n  "meta": {\n    "v": 1\n  }\n}',
        warnings: [],
        stats: { type: "object", keys: 4, depth: 2, bytesIn: 56, bytesOut: 91 },
      },
    },
    {
      name: "Sort keys and minify",
      input: { text: '{ "b": 2, "a": [3, 1] }', sortKeys: true, minify: true },
      expect: {
        summary: "Valid JSON · object · 2 keys · depth 2 · 23 → 17 bytes",
        formatted: '{"a":[3,1],"b":2}',
        warnings: [],
        stats: { type: "object", keys: 2, depth: 2, bytesIn: 23, bytesOut: 17 },
      },
    },
    {
      name: "Big integer and duplicate key",
      input: { text: '{"id": 12345678901234567890, "id": 2}', indent: "4" },
      expect: {
        summary: "Valid JSON · object · 2 keys · depth 1 · 37 → 47 bytes",
        formatted: '{\n    "id": 12345678901234567890,\n    "id": 2\n}',
        warnings: [
          'Duplicate key "id" at line 1. Most parsers keep only the last value.',
          "Integer 12345678901234567890 is beyond 2^53. It is preserved here, but JavaScript's JSON.parse would round it.",
        ],
        stats: { type: "object", keys: 2, depth: 1, bytesIn: 37, bytesOut: 47 },
      },
    },
  ],
  related: ["json-diff", "yaml-json", "json-to-typescript", "json-to-zod"],
  seo: {
    title: "JSON Formatter & Validator - exact error positions",
    description:
      "Format, validate, minify and sort JSON in your browser. Shows the line and column of every syntax error, keeps big numbers exact, and flags duplicate keys.",
    intro:
      "Paste JSON to pretty-print it, minify it or sort its keys. Syntax errors point to the exact line and column, and nothing you paste leaves your browser.",
    body: `## What this tool does

The JSON formatter parses your input with a strict JSON parser and re-prints it with the indentation you choose: two spaces, four spaces or tabs. It can also minify JSON to a single line or sort every object's keys alphabetically, which makes two payloads much easier to compare by eye or in a text diff.

## Errors you can act on

When the input isn't valid JSON, you get the exact **line and column** of the first problem and a hint about the usual cause. Common ones are trailing commas, single-quoted strings, unquoted keys, comments (that's JSONC, not JSON) and raw newlines inside strings. Browser and Node error messages often report only a character offset. This tool converts it to a position you can jump to.

## Numbers are preserved exactly

Most online formatters call \`JSON.parse\` and \`JSON.stringify\`. That silently rounds integers larger than 2^53, so an ID like \`12345678901234567890\` comes back as \`12345678901234567000\`. This formatter works on the syntax tree instead and copies every number, string and escape sequence exactly as written. Only whitespace and, if you ask, key order change. When it sees an integer that JavaScript would round, it shows a warning so you know your own code may have the same bug.

## Duplicate keys

The JSON spec doesn't forbid duplicate keys, but parsers disagree about which value wins (most keep the last one). The formatter keeps both, in order, and warns you with the line number. Duplicate keys are a common cause of "the config value I set isn't being used" bugs.

## Use it from the terminal or your AI agent

The same formatter is available as \`npx toolshed-cli json-formatter\` and as an MCP tool. Pipe a file with \`cat payload.json | toolshed json -\` or add \`--sort-keys --minify\` in a script. In Claude Code or Cursor, the agent can call it to check JSON instead of guessing.

## Privacy

Formatting runs entirely in your browser. The status bar's request counter shows that nothing is sent anywhere while you work, so API responses that contain customer data are safe to paste.`,
    faq: [
      {
        q: 'Why does my JSON fail with "Expected a value"?',
        a: "Usually there's a trailing comma before a closing } or ], or a key with no value after the colon. JSON doesn't allow trailing commas, unlike JavaScript.",
      },
      {
        q: "Does sorting keys change array order?",
        a: "No. Only the keys inside objects are sorted. Array items keep their original order, because order is meaningful in arrays.",
      },
      {
        q: "Can it format JSON with comments (JSONC)?",
        a: "Not yet. Comments are reported as an error with their position so you can remove them. A JSONC mode is planned.",
      },
      {
        q: "Will large integers lose precision?",
        a: "No. Numbers are copied exactly as written instead of going through JSON.parse, and you get a warning for integers above 2^53 that other JavaScript tools would round.",
      },
    ],
  },
  since: "2026-12-04",
});
