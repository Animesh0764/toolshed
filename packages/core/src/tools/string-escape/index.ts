import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { escapeText, FORMATS, unescapeText } from "./escape";

const NAMES: Record<(typeof FORMATS)[number], string> = {
  json: "JSON string",
  javascript: "JavaScript (single-quoted)",
  go: "Go (double-quoted)",
  python: "Python (single-quoted)",
  sql: "SQL string literal",
  html: "HTML text/attribute",
  xml: "XML",
  csv: "CSV field",
  shell: "POSIX shell word",
  regex: "Regular expression literal",
};

export default defineTool({
  id: "string-escape",
  name: "String Escape & Unescape",
  short: "Escape or unescape strings for JSON, JS, Go, Python, SQL, HTML, XML, CSV, shell and regex.",
  category: "text-regex",
  keywords: [
    "escape string",
    "unescape json string",
    "html escape",
    "escape quotes",
    "sql escape single quote",
    "shell escape",
    "regex escape",
  ],
  aliases: ["escape", "unescape"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("Text to escape, or escaped text to decode")
      .meta({ widget: "textarea", placeholder: 'He said "it\'s done"\nC:\\path\\file' }),
    format: z.enum(FORMATS).default("json").describe("Format"),
    mode: z.enum(["escape", "unescape"]).default("escape").describe("Mode"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, format, mode }) {
    if (!text)
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste the text to escape, or an escaped string to decode.",
      });
    const warnings: string[] = [];
    const result = mode === "escape" ? escapeText(text, format) : unescapeText(text, format);
    if (mode === "escape" && format === "sql")
      warnings.push(
        "Escaping is a fallback. In application code use parameterized queries ($1, ?) instead of building SQL strings.",
      );
    if (mode === "escape" && format === "html")
      warnings.push(
        "This escapes text for HTML element content and quoted attributes. URLs in href/src and content inside <script> or <style> need different encoding.",
      );
    if (mode === "unescape" && (format === "json" || format === "javascript") && /^".*"$/s.test(text))
      warnings.push(
        "The input includes its surrounding quotes; paste only the part between them, or the quotes become part of the result.",
      );
    return {
      summary: `${mode === "escape" ? "Escaped" : "Unescaped"} for ${NAMES[format]} · ${[...text].length} → ${[...result].length} characters`,
      result,
      warnings,
    };
  },
  examples: [
    {
      name: "JSON string",
      input: { text: 'Path: C:\\temp\nHe said "hi"\t✓' },
      expect: {
        summary: "Escaped for JSON string · 28 → 33 characters",
        result: 'Path: C:\\\\temp\\nHe said \\"hi\\"\\t✓',
        warnings: [],
      },
    },
    {
      name: "Unescape a log line",
      input: { text: 'user=asha\\u0040acme.example msg=\\"ok\\"', mode: "unescape" },
      expect: (o: unknown) => (o as { result: string }).result === 'user=asha@acme.example msg="ok"',
    },
    {
      name: "Shell argument",
      input: { text: "it's $HOME & `date`", format: "shell" },
      expect: (o: unknown) => (o as { result: string }).result === "'it'\\''s $HOME & `date`'",
    },
  ],
  related: ["url-encoder", "base64", "regex-tester", "json-formatter", "case-converter"],
  seo: {
    title: "String Escape - JSON, JS, SQL, HTML, shell and more",
    description:
      "Escape or unescape strings for JSON, JavaScript, Go, Python, SQL, HTML, XML, CSV, POSIX shell and regular expressions, with the right rules for each.",
    intro:
      "Paste text to escape it for a JSON string, a code literal, SQL, HTML, a CSV field, a shell command or a regex, or paste an escaped string to get the original back.",
    body: `## What this tool does

Every format has its own rules for representing special characters, and using the wrong one is a classic source of bugs and injection vulnerabilities. Pick a format and the tool escapes your text for it, or reverses an escaped string:

- **JSON**: \`"\` and \`\\\` escaped, control characters as \`\\n\`, \`\\t\` or \`\\uXXXX\`. Unescaping uses a real JSON parser, so invalid escapes are reported.
- **JavaScript, Go and Python string literals**: backslash escapes, including \`\\x\`, \`\\u\`, \`\\u{…}\` (JS), \`\\U\` and octal (Go and Python), and U+2028/U+2029, which break older JavaScript parsers.
- **SQL**: single quotes doubled (\`O'Brien\` → \`O''Brien\`). Prefer parameterized queries; this is for the cases where you can't.
- **HTML and XML**: \`& < > " '\` as entities. Unescaping decodes numeric entities and the common named ones.
- **CSV**: a field is quoted when it contains a comma, quote or line break, and quotes are doubled (RFC 4180).
- **POSIX shell**: single-quoted so \`$\`, backticks, spaces and \`!\` are literal, with \`'\\''\` for embedded single quotes. Unescaping reads the text the way the shell would.
- **Regular expressions**: every metacharacter escaped, so user input can be matched literally.

## Typical uses

Unescape a JSON string from a log line (\`\\u0040\`, \`\\"\`, \`\\n\`) to read it; escape a multi-line message for a JSON payload in a curl command; quote a file name with spaces for a script; make a search term safe inside \`new RegExp()\`.

## Correctness

The tests round-trip random strings through every format, compare JSON with \`JSON.parse\`, run the Python output through \`python3\`, and evaluate the shell output in \`bash\`.

## Choosing the right format

Escape for the place the text ends up, not where it came from. A message going into a JSON body inside a shell command needs JSON escaping first and shell quoting second, in that order.

## Not for security on its own

Escaping helps, but context matters: HTML escaping doesn't make a value safe inside a \`<script>\` block or a \`javascript:\` URL, and SQL escaping is no substitute for prepared statements.`,
    faq: [
      {
        q: "How do I escape a double quote in JSON?",
        a: 'Write it as \\" inside the string. Backslashes become \\\\ and line breaks \\n. Choose JSON and paste the text to escape all of them at once.',
      },
      {
        q: "How do I escape a single quote in SQL?",
        a: "Double it: 'It''s'. Better still, use a parameterized query so the database driver handles quoting.",
      },
      {
        q: "How do I pass a string with spaces and quotes to a shell command?",
        a: "Wrap it in single quotes and replace each ' inside with '\\''. The shell format does exactly that.",
      },
    ],
  },
  since: "2026-12-05",
});
