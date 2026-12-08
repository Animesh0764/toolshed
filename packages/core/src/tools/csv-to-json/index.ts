import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { type Delim, parseCsv, sniffDelimiter } from "../../lib/csv";

const DELIMS: Record<string, Delim> = { comma: ",", semicolon: ";", tab: "\t", pipe: "|" };

/** Convert a cell to a JSON value without losing information: leading zeros, big integers and +phone numbers stay strings. */
function typed(v: string): unknown {
  const t = v.trim();
  if (t === "") return null;
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === "true";
  if (/^null$/i.test(t)) return null;
  if (/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(t)) {
    const n = Number(t);
    if (Number.isSafeInteger(n) || (!Number.isInteger(n) && String(n) === t.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "")))
      return n;
    if (!/[.eE]/.test(t) && Math.abs(n) > Number.MAX_SAFE_INTEGER) return t; // IDs beyond 2^53
    return n;
  }
  return v;
}

function setPath(obj: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split(".");
  let cur = obj;
  for (const [i, p] of parts.entries()) {
    if (p === "__proto__" || p === "constructor" || p === "prototype") return;
    if (i === parts.length - 1) cur[p] = value;
    else {
      if (typeof cur[p] !== "object" || cur[p] === null) cur[p] = {};
      cur = cur[p] as Record<string, unknown>;
    }
  }
}

export default defineTool({
  id: "csv-to-json",
  name: "CSV to JSON",
  short: "Convert CSV to a typed JSON array, keeping IDs, PIN codes and big numbers intact.",
  category: "json-data",
  keywords: [
    "csv to json",
    "convert csv to json",
    "excel to json",
    "csv parser online",
    "csv to json array",
    "tsv to json",
    "csv nested json",
  ],
  aliases: ["csv2json", "csv"],
  runtime: "pure",
  input: z.object({
    text: z.string().describe("CSV (with a header row)").meta({ widget: "code", placeholder: "id,name,city\n1,Asha,Pune" }),
    delimiter: z.enum(["auto", "comma", "semicolon", "tab", "pipe"]).default("auto").describe("Delimiter"),
    header: z.boolean().default(true).describe("First row is a header"),
    inferTypes: z.boolean().default(true).describe("Numbers, booleans and empty cells as JSON types"),
    nested: z.boolean().default(true).describe("Dot-path headers (address.city) become nested objects"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, delimiter, header, inferTypes, nested }) {
    if (!text.trim())
      throw new ToolError("empty_input", "Input is empty.", { hint: "Paste CSV with a header row, such as id,name\\n1,Asha." });
    const d = delimiter === "auto" ? sniffDelimiter(text) : (DELIMS[delimiter] as Delim);
    const rows = parseCsv(text, d);
    const warnings: string[] = [];
    if (delimiter === "auto" && d !== ",") warnings.push(`Detected ${d === "\t" ? "tab" : `"${d}"`} as the delimiter.`);
    if (!rows.length) throw new ToolError("empty_input", "No rows found.");
    const width = Math.max(...rows.map((r) => r.length));
    let headers: string[];
    let body: string[][];
    if (header) {
      headers = (rows[0] as string[]).map((h, i) => h.trim() || `column${i + 1}`);
      body = rows.slice(1);
      const dupes = headers.filter((h, i) => headers.indexOf(h) !== i);
      if (dupes.length) {
        warnings.push(`Duplicate headers (${[...new Set(dupes)].join(", ")}) were renamed with a numeric suffix.`);
        const count = new Map<string, number>();
        headers = headers.map((h) => {
          const n = (count.get(h) ?? 0) + 1;
          count.set(h, n);
          return n > 1 ? `${h}_${n}` : h;
        });
      }
      if ((rows[0] as string[]).some((h) => !h.trim())) warnings.push("Empty header cells were named column1, column2…");
      for (let i = headers.length; i < width; i++) headers.push(`column${i + 1}`);
    } else {
      headers = Array.from({ length: width }, (_, i) => `column${i + 1}`);
      body = rows;
    }
    const ragged = body.filter((r) => r.length !== (rows[0] as string[]).length).length;
    if (ragged)
      warnings.push(
        `${ragged} row${ragged === 1 ? " has" : "s have"} a different number of fields than the header; check for an unquoted delimiter in a value.`,
      );
    let keptStrings = 0;
    const objects = body.map((r) => {
      // No prototype: a header named "__proto__" or "constructor" is an ordinary column and can't pollute anything.
      const o: Record<string, unknown> = Object.create(null);
      headers.forEach((h, i) => {
        const raw = r[i] ?? "";
        const v: unknown = inferTypes ? typed(raw) : raw;
        if (inferTypes && typeof v === "string" && /^-?\d+$/.test(v.trim())) keptStrings++;
        if (nested && h.includes(".")) setPath(o, h, v);
        else o[h] = v;
      });
      return o;
    });
    if (keptStrings)
      warnings.push(
        `${keptStrings} numeric-looking value${keptStrings === 1 ? " was" : "s were"} kept as text (leading zeros or beyond 2^53) so nothing is lost.`,
      );
    return {
      summary: `${objects.length} record${objects.length === 1 ? "" : "s"} × ${headers.length} field${headers.length === 1 ? "" : "s"}`,
      result: JSON.stringify(objects, null, 2),
      warnings,
    };
  },
  examples: [
    {
      name: "Typed and nested",
      input: {
        text: 'id,name,active,pin,address.city,phone\n1,"Rao, Asha",true,411001,Pune,+919812345678\n2,Ravi,false,011001,Delhi,',
      },
      expect: {
        summary: "2 records × 6 fields",
        result:
          '[\n  {\n    "id": 1,\n    "name": "Rao, Asha",\n    "active": true,\n    "pin": 411001,\n    "address": {\n      "city": "Pune"\n    },\n    "phone": "+919812345678"\n  },\n  {\n    "id": 2,\n    "name": "Ravi",\n    "active": false,\n    "pin": "011001",\n    "address": {\n      "city": "Delhi"\n    },\n    "phone": null\n  }\n]',
        warnings: ["1 numeric-looking value was kept as text (leading zeros or beyond 2^53) so nothing is lost."],
      },
    },
    {
      name: "Semicolon CSV from Excel",
      input: { text: "sku;price;qty\nA-1;12,5;3\nB-2;7;1" },
      expect: (o: unknown) => (o as { warnings: string[] }).warnings[0] === 'Detected ";" as the delimiter.',
    },
  ],
  related: ["json-to-csv", "json-formatter", "json-to-typescript", "yaml-json"],
  seo: {
    title: "CSV to JSON Converter - typed, nested, Excel-friendly",
    description:
      "Convert CSV or TSV to a JSON array in your browser. Detects the delimiter, handles quoted fields, types numbers and booleans, keeps IDs and zip codes intact.",
    intro:
      "Paste CSV exported from Excel, Google Sheets or a database and get a clean JSON array. Quoted fields, line breaks inside cells and semicolon or tab delimiters are handled.",
    body: `## What this tool does

It parses CSV following RFC 4180 (quoted fields, \`""\` escaped quotes, commas and line breaks inside quotes, CRLF or LF line endings, an optional UTF-8 byte order mark from Excel) and turns each row into a JSON object keyed by the header row. The delimiter is detected automatically from comma, semicolon, tab and pipe, or you can set it.

## Types without data loss

With type inference on, \`42\` becomes a number, \`true\`/\`false\` booleans and empty cells \`null\`. What naive converters get wrong is kept as text:

- values with **leading zeros**, such as PIN codes (\`011001\`), product codes and account numbers;
- integers larger than **2^53**, such as database and Snowflake IDs, which would otherwise be rounded;
- **phone numbers** with a \`+\` and anything else that isn't a plain number.

Turn inference off to get every value as a string.

## Nested objects

Headers with dots, such as \`address.city\`, become nested objects (\`{"address": {"city": "Pune"}}\`), the reverse of the JSON to CSV tool's flattening. Turn it off to keep the dotted names as flat keys.

## Messy files

Duplicate headers are renamed (\`name\`, \`name_2\`), empty headers get \`column1\`-style names, and rows with a different number of fields than the header are reported; usually a value with an unquoted comma. Without a header row, columns are named \`column1\`, \`column2\` and so on.

## Locale quirks

Excel in many European locales saves CSV with semicolons and decimal commas (\`12,5\`). The semicolon is detected, and decimal commas are kept as text rather than guessed, since \`1,234\` could mean either one thousand two hundred thirty-four or one point two three four.

## From the terminal

\`toolshed csv2json @export.csv --raw > export.json\` converts a file in one step.

## Privacy

Spreadsheets often hold customer data; parsing happens entirely in your browser.`,
    faq: [
      {
        q: "How do I convert Excel to JSON?",
        a: "Save the sheet as CSV (File → Save As → CSV UTF-8), open it in a text editor or paste its contents here, and copy the JSON array.",
      },
      {
        q: "Why are some numbers in quotes in the JSON?",
        a: "They would change if converted to numbers: leading zeros (PIN codes) would be lost, and integers above 2^53 would be rounded. Keeping them as strings preserves them exactly.",
      },
      {
        q: "Can it handle commas inside values?",
        a: 'Yes, when the values are quoted as CSV requires ("Rao, Asha"). Unquoted commas shift the columns; those rows are reported.',
      },
    ],
  },
  since: "2026-12-05",
});
