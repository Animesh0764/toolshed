import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { offsetToLineCol } from "../../lib/text";

/** Drop nulls (TOML has no null) and report where they were. */
function stripNulls(v: unknown, path: string, dropped: string[]): unknown {
  if (Array.isArray(v)) {
    const out = [];
    for (let i = 0; i < v.length; i++) {
      if (v[i] === null) dropped.push(`${path}[${i}]`);
      else out.push(stripNulls(v[i], `${path}[${i}]`, dropped));
    }
    return out;
  }
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) {
      const p = path ? `${path}.${k}` : k;
      if (val === null) dropped.push(p);
      else out[k] = stripNulls(val, p, dropped);
    }
    return out;
  }
  return v;
}

function countTables(v: unknown): number {
  if (Array.isArray(v)) return v.reduce((n: number, x) => n + countTables(x), 0);
  if (v && typeof v === "object") return 1 + Object.values(v).reduce((n: number, x) => n + countTables(x), 0);
  return 0;
}

export default defineTool({
  id: "toml-json",
  name: "TOML ↔ JSON Converter",
  short: "Convert TOML to JSON and JSON to TOML, with exact error positions and notes on dates.",
  category: "json-data",
  keywords: [
    "toml to json",
    "json to toml",
    "toml parser",
    "toml validator",
    "pyproject.toml",
    "cargo.toml",
    "toml converter",
    "toml 1.0",
  ],
  aliases: ["toml", "toml2json", "json2toml"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("TOML or JSON; the direction is detected")
      .meta({ widget: "code", lang: "text", placeholder: '[package]\nname = "toolshed"\nversion = "0.2.0"' }),
    direction: z.enum(["auto", "toml-to-json", "json-to-toml"]).default("auto").describe("Conversion direction"),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean(),
    direction: z.enum(["toml-to-json", "json-to-toml"]),
    output: z.string(),
    error: z.object({ message: z.string(), line: z.number().int(), column: z.number().int() }).nullable(),
    notes: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, direction }) {
    if (!text.trim())
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste a TOML file such as Cargo.toml or pyproject.toml, or a JSON object.",
      });
    const { parse, stringify, TomlError } = await import("smol-toml");
    const looksJson = /^\s*[{[]/.test(text) && !/^\s*\[\[?[A-Za-z0-9_."' -]+\]\]?\s*(#.*)?$/.test(text.split("\n")[0] ?? "");
    const dir = direction === "auto" ? (looksJson ? "json-to-toml" : "toml-to-json") : direction;
    const notes: string[] = [];
    if (dir === "toml-to-json") {
      try {
        const data = parse(text);
        const json = JSON.stringify(data, null, 2);
        if (/\d{4}-\d{2}-\d{2}/.test(text) && /=\s*\d{4}-\d{2}-\d{2}/.test(text))
          notes.push(
            "TOML dates and times became ISO 8601 strings in JSON, keeping their offset; local dates and times stay as written.",
          );
        if (/=\s*[+-]?(inf|nan)\b/.test(text)) notes.push("JSON has no inf or nan; they became null.");
        if (/=\s*[+-]?\d{16,}/.test(text)) notes.push("Integers beyond 2^53 lose precision in JSON numbers.");
        return {
          summary: `TOML → JSON · ${countTables(data)} table${countTables(data) === 1 ? "" : "s"}`,
          valid: true,
          direction: dir,
          output: json,
          error: null,
          notes,
        };
      } catch (e) {
        if (e instanceof TomlError) {
          const err = e as InstanceType<typeof TomlError> & { line: number; column: number };
          const message = err.message.split("\n")[0]?.replace(/^Invalid TOML document: /, "") ?? "Invalid TOML";
          return {
            summary: `Invalid TOML: ${message} at line ${err.line}, column ${err.column}`,
            valid: false,
            direction: dir,
            output: "",
            error: { message, line: err.line, column: err.column },
            notes,
          };
        }
        throw e;
      }
    }
    const { parse: parseJsonc, printParseErrorCode } = await import("jsonc-parser");
    const errs: import("jsonc-parser").ParseError[] = [];
    const data: unknown = parseJsonc(text, errs, { allowTrailingComma: false, disallowComments: true });
    if (errs.length) {
      const e = errs[0] as import("jsonc-parser").ParseError;
      const { line, column } = offsetToLineCol(text, e.offset);
      const message = printParseErrorCode(e.error);
      return {
        summary: `Invalid JSON: ${message} at line ${line}, column ${column}`,
        valid: false,
        direction: dir,
        output: "",
        error: { message, line, column },
        notes,
      };
    }
    if (!data || typeof data !== "object" || Array.isArray(data))
      throw new ToolError("not_object", "A TOML document must be a table, so the JSON must be an object.", {
        hint: 'Wrap it in an object: {"items": [...]}.',
      });
    const dropped: string[] = [];
    const clean = stripNulls(data, "", dropped);
    if (dropped.length)
      notes.push(
        `TOML has no null, so ${dropped.length} value${dropped.length > 1 ? "s were" : " was"} left out: ${dropped.slice(0, 5).join(", ")}${dropped.length > 5 ? "…" : ""}.`,
      );
    if (/"\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?"/.test(text))
      notes.push("Date strings stay quoted strings in TOML; remove the quotes by hand if you want native TOML dates.");
    const toml = stringify(clean as Record<string, unknown>);
    return {
      summary: `JSON → TOML · ${countTables(clean)} table${countTables(clean) === 1 ? "" : "s"}`,
      valid: true,
      direction: dir,
      output: toml,
      error: null,
      notes,
    };
  },
  examples: [
    {
      name: "Cargo.toml to JSON",
      input: {
        text: '[package]\nname = "toolshed"\nversion = "0.2.0"\nedition = "2021"\n\n[dependencies]\nserde = { version = "1.0", features = ["derive"] }\ntokio = "1"\n\n[[bin]]\nname = "cli"\npath = "src/main.rs"',
      },
      expect: (o: unknown) => {
        const out = o as { valid: boolean; output: string };
        const j = JSON.parse(out.output);
        return (
          out.valid && j.package.name === "toolshed" && j.dependencies.serde.features[0] === "derive" && j.bin[0].name === "cli"
        );
      },
    },
    {
      name: "JSON to TOML",
      input: { text: '{"title": "Toolshed", "owner": {"name": "Asha"}, "ports": [8000, 8001], "deleted": null}' },
      expect: (o: unknown) => {
        const out = o as { output: string; notes: string[] };
        return (
          out.output.includes('title = "Toolshed"') &&
          out.output.includes("[owner]") &&
          out.notes.some((n) => n.includes("no null"))
        );
      },
    },
    {
      name: "Syntax error with position",
      input: { text: 'name = "x"\nversion = 1.0.0' },
      expect: (o: unknown) =>
        (o as { valid: boolean; error: { line: number } }).valid === false && (o as { error: { line: number } }).error.line === 2,
    },
  ],
  related: ["yaml-json", "json-formatter", "jsonc-to-json", "env-converter"],
  seo: {
    title: "TOML to JSON Converter - and JSON to TOML",
    description:
      "Convert TOML to JSON and JSON to TOML, such as Cargo.toml or pyproject.toml. Validates TOML 1.0 with the exact line and column of errors. Runs in your browser.",
    intro:
      "Paste TOML, such as Cargo.toml, pyproject.toml or a Hugo config, to get JSON, or paste JSON to get TOML. Syntax errors point to the exact line and column.",
    body: `## TOML in one minute

TOML (Tom's Obvious Minimal Language) is a configuration format built to map cleanly to a hash table. It's used by Rust's \`Cargo.toml\`, Python's \`pyproject.toml\`, Hugo, Netlify, Deno, uv, Poetry and many more.

- \`key = "value"\` pairs, with strings, integers, floats, booleans, dates and arrays.
- \`[table]\` headers start a section; \`[a.b]\` nests. Inline tables look like \`{ version = "1.0", features = ["derive"] }\`.
- \`[[array]]\` headers add an element to an array of tables, which is how Cargo lists multiple \`[[bin]]\` targets.
- Comments start with \`#\`.

## TOML to JSON

The parser implements TOML 1.0.0 and rejects everything the spec rejects: duplicate keys, redefining a table, mixing an inline table with dotted keys, and so on. Errors give the line and column.

Some TOML values have no JSON equivalent:

- **Dates and times** are a native TOML type. Offset date-times become ISO 8601 strings that keep their offset; local dates (\`1979-05-27\`), local times and local date-times stay as written.
- **inf** and **nan** become \`null\`, because JSON has no such numbers.
- **Integers** in TOML are 64-bit. JSON numbers in JavaScript are doubles, so integers beyond 2⁵³ lose precision; the tool warns when it sees one.

## JSON to TOML

The JSON must be an object, because a TOML document is always a table. Nested objects become \`[table]\` sections and arrays of objects become \`[[array]]\` sections. TOML has no \`null\`, so null values are left out and listed in the notes. Strings that look like dates stay strings; TOML only treats unquoted values as dates.

## Direction

With "auto", input that starts with \`{\` is read as JSON; anything else as TOML. Choose a direction explicitly when a TOML file starts with an inline array or you want an error rather than a guess. From the CLI, pipe a file in with \`cat Cargo.toml | npx toolshed-cli toml -\`.`,
    faq: [
      {
        q: "Why does my TOML say 'cannot redefine table'?",
        a: "TOML 1.0 doesn't let you define the same table twice, for example two [server] headers, or a [server] header after server.port was already set with a dotted key. Merge them into one section.",
      },
      {
        q: "What happens to null values when converting JSON to TOML?",
        a: "They're left out, because TOML has no null. The notes list every path that was dropped so you can decide on a default or remove the key.",
      },
      {
        q: "Does it keep comments?",
        a: "No. JSON has no comments, so they're lost going from TOML to JSON, and the JSON to TOML direction has none to keep.",
      },
    ],
  },
  references: [{ label: "TOML v1.0.0 specification", url: "https://toml.io/en/v1.0.0" }],
  since: "2026-12-10",
});
