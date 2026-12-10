import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { offsetToLineCol } from "../../lib/text";

// jsonc-parser's SyntaxKind is a const enum, which verbatimModuleSyntax can't import; these are its values.
const K = {
  CloseBrace: 2,
  CloseBracket: 4,
  Comma: 5,
  LineComment: 12,
  BlockComment: 13,
  LineBreak: 14,
  Trivia: 15,
  EOF: 17,
} as const;

export default defineTool({
  id: "jsonc-to-json",
  name: "JSONC to JSON (Strip Comments)",
  short: "Strip comments and trailing commas from tsconfig, VS Code settings and other JSONC files.",
  category: "json-data",
  keywords: [
    "jsonc to json",
    "strip json comments",
    "remove comments from json",
    "trailing comma json",
    "tsconfig json",
    "json with comments",
    "json5",
  ],
  aliases: ["jsonc", "strip-comments"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("JSON with comments (JSONC), such as tsconfig.json or .vscode/settings.json")
      .meta({ widget: "code", lang: "json", placeholder: '{\n  // comment\n  "a": 1,\n}' }),
    indent: z.enum(["2", "4", "tab", "minify"]).default("2").describe("Indentation of the output"),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().describe("Whether the input is valid JSONC"),
    json: z.string().describe("Standard JSON, with comments and trailing commas removed"),
    comments: z.number().int(),
    trailingCommas: z.number().int(),
    errors: z.array(z.object({ message: z.string(), line: z.number().int(), column: z.number().int() })),
    reasons: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, indent }) {
    if (!text.trim())
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste a tsconfig.json, a VS Code settings file or any JSON with comments.",
      });
    const { createScanner, parse, printParseErrorCode } = await import("jsonc-parser");
    // Count comments and trailing commas with the scanner, skipping trivia between a comma and the closing bracket.
    const sc = createScanner(text, false);
    let comments = 0;
    let trailingCommas = 0;
    let lastSignificant: number | undefined;
    for (let k = sc.scan(); k !== K.EOF; k = sc.scan()) {
      if (k === K.LineComment || k === K.BlockComment) {
        comments++;
        continue;
      }
      if (k === K.Trivia || k === K.LineBreak) continue;
      if ((k === K.CloseBrace || k === K.CloseBracket) && lastSignificant === K.Comma) trailingCommas++;
      lastSignificant = k;
    }
    const errs: import("jsonc-parser").ParseError[] = [];
    const value = parse(text, errs, { allowTrailingComma: true, disallowComments: false, allowEmptyContent: false });
    const errors = errs.map((e) => ({ message: printParseErrorCode(e.error), ...offsetToLineCol(text, e.offset) }));
    if (errors.length) {
      const first = errors[0] as { message: string; line: number; column: number };
      return {
        summary: `Invalid JSONC: ${first.message} at line ${first.line}, column ${first.column}`,
        valid: false,
        json: "",
        comments,
        trailingCommas,
        errors,
        reasons: errors.map((e) => `${e.message} at line ${e.line}, column ${e.column}`),
      };
    }
    const space = indent === "minify" ? undefined : indent === "tab" ? "\t" : Number(indent);
    const json = JSON.stringify(value, null, space);
    const removed = [
      comments && `${comments} comment${comments === 1 ? "" : "s"}`,
      trailingCommas && `${trailingCommas} trailing comma${trailingCommas === 1 ? "" : "s"}`,
    ].filter(Boolean);
    return {
      summary: removed.length ? `Valid · removed ${removed.join(" and ")}` : "Valid · already plain JSON",
      valid: true,
      json,
      comments,
      trailingCommas,
      errors: [],
      reasons: [],
    };
  },
  examples: [
    {
      name: "tsconfig.json with comments",
      input: {
        text: '{\n  // Strict mode catches most type errors\n  "compilerOptions": {\n    "strict": true,\n    "target": "ES2022", /* modern runtimes */\n    "paths": { "@/*": ["./src/*"], },\n  },\n}',
      },
      expect: {
        summary: "Valid · removed 2 comments and 3 trailing commas",
        valid: true,
        json: '{\n  "compilerOptions": {\n    "strict": true,\n    "target": "ES2022",\n    "paths": {\n      "@/*": [\n        "./src/*"\n      ]\n    }\n  }\n}',
        comments: 2,
        trailingCommas: 3,
        errors: [],
        reasons: [],
      },
    },
    {
      name: "Unclosed object",
      input: { text: '{\n  "editor.tabSize": 2,\n  "files.exclude": {\n' },
      expect: (o: unknown) => (o as { valid: boolean }).valid === false,
    },
  ],
  related: ["json-formatter", "yaml-json", "toml-json", "json-schema-validator"],
  seo: {
    title: "JSONC to JSON - strip comments and trailing commas",
    description:
      "Convert JSONC (JSON with comments) to standard JSON: remove // and /* */ comments and trailing commas from tsconfig.json or VS Code settings, in your browser.",
    intro:
      "Paste a tsconfig.json, VS Code settings file or any JSON with comments, and get plain JSON that any parser accepts. Errors show the exact line and column.",
    body: `## What JSONC is

JSONC, "JSON with Comments", is JSON plus two conveniences: \`//\` line comments and \`/* */\` block comments, and, in most tools, trailing commas after the last item of an object or array. It isn't a formal standard; it's the format Microsoft's \`jsonc-parser\` reads, which is used by VS Code, the TypeScript compiler (\`tsconfig.json\`) and many other tools for their configuration files.

Standard JSON (RFC 8259) allows neither, so \`JSON.parse\`, \`jq\`, Python's \`json\` module and most APIs reject JSONC with an "unexpected token" error. This tool turns JSONC into standard JSON.

## How it converts

The input is parsed with \`jsonc-parser\`, the same parser VS Code uses, and printed back with \`JSON.stringify\`. So:

- Comments are removed wherever they are, including inside arrays and after values.
- Trailing commas are removed.
- Strings containing \`//\` or \`/*\`, such as URLs and glob patterns, are left alone, which regular-expression strippers get wrong.
- Key order and values are kept. Numbers are printed the way JavaScript prints them, so \`1.0\` becomes \`1\` and very large integers may lose precision.

The summary counts the comments and trailing commas removed. If the input isn't valid JSONC, you get every error with its line and column.

## JSONC vs JSON5

JSON5 goes further than JSONC: unquoted keys, single-quoted strings, hexadecimal numbers, \`Infinity\` and more. This tool accepts only JSONC; JSON5-only syntax such as unquoted keys is reported as an error. Plain JSON input passes through unchanged apart from formatting.

## Keeping your comments

Converting removes comments for good. If the file is configuration you'll keep editing, keep the JSONC original and convert copies when a tool needs plain JSON, for example in a build step that feeds the file to a strict parser such as jq, Python or a JSON Schema validator: \`npx toolshed-cli jsonc tsconfig.json --raw > tsconfig.plain.json\`.`,
    faq: [
      {
        q: "Does tsconfig.json allow comments?",
        a: "Yes. TypeScript reads tsconfig.json as JSONC, so comments and trailing commas are fine there. Other tools that read the file with a strict JSON parser will fail, which is when you need to strip them.",
      },
      {
        q: "Will it break URLs that contain //?",
        a: 'No. The input is tokenized by a real parser, so // inside a string such as "https://example.com" stays in the string. Only real comments are removed.',
      },
      {
        q: "Can it convert JSON5?",
        a: "Only the JSONC subset: comments and trailing commas. Unquoted keys, single quotes and other JSON5 features are reported as errors.",
      },
    ],
  },
  since: "2026-12-10",
});
