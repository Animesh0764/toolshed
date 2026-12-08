import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { csvField, type Delim } from "../../lib/csv";

const DELIMS: Record<string, Delim> = { comma: ",", semicolon: ";", tab: "\t", pipe: "|" };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function flatten(v: unknown, prefix: string, out: Record<string, unknown>, arrays: "json" | "join" | "index") {
  if (isObj(v) && Object.keys(v).length) {
    for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}.${k}` : k, out, arrays);
  } else if (Array.isArray(v) && arrays === "index" && v.length) {
    for (const [i, x] of v.entries()) flatten(x, `${prefix}.${i}`, out, arrays);
  } else if (Array.isArray(v) && arrays === "join" && v.every((x) => !isObj(x) && !Array.isArray(x))) {
    out[prefix] = v.map((x) => (x === null ? "" : String(x))).join("; ");
  } else out[prefix] = v;
}

const cell = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

export default defineTool({
  id: "json-to-csv",
  name: "JSON to CSV",
  short: "Convert a JSON array to CSV, flattening nested objects into columns, safe for Excel.",
  category: "json-data",
  keywords: [
    "json to csv",
    "convert json to csv",
    "json to excel",
    "flatten json to csv",
    "json array to csv",
    "export json as csv",
    "ndjson to csv",
  ],
  aliases: ["json2csv"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("JSON array of objects (or NDJSON)")
      .meta({ widget: "code", lang: "json", placeholder: '[{"id": 1, "name": "Asha", "address": {"city": "Pune"}}]' }),
    delimiter: z.enum(["comma", "semicolon", "tab", "pipe"]).default("comma").describe("Delimiter"),
    arrays: z
      .enum(["json", "join", "index"])
      .default("json")
      .describe("Arrays as JSON text, joined with ; or one column per item"),
    header: z.boolean().default(true).describe("Header row"),
    excelSafe: z.boolean().default(true).describe("Neutralize formulas (=, +, -, @) for spreadsheets"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    columns: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, delimiter, arrays, header, excelSafe }) {
    const t = text.trim();
    if (!t)
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste a JSON array of objects, or one JSON object per line.",
      });
    let data: unknown;
    try {
      data = JSON.parse(t);
    } catch {
      try {
        data = t
          .split(/\r?\n/)
          .filter((l) => l.trim())
          .map((l) => JSON.parse(l));
      } catch {
        throw new ToolError("parse_error", "The input isn't valid JSON or NDJSON.", {
          hint: "Use the JSON formatter to find the error.",
        });
      }
    }
    const warnings: string[] = [];
    let rows: unknown[];
    if (Array.isArray(data)) rows = data;
    else if (isObj(data)) {
      const arrayProp = Object.entries(data).find(([, v]) => Array.isArray(v) && v.length && v.every(isObj));
      if (arrayProp) {
        rows = arrayProp[1] as unknown[];
        warnings.push(`Used the "${arrayProp[0]}" array inside the object.`);
      } else rows = [data];
    } else
      throw new ToolError("not_tabular", "The JSON is a single value, not a list of records.", {
        hint: 'Paste an array of objects such as [{"a":1},{"a":2}].',
      });
    const d = DELIMS[delimiter] as Delim;
    const flat = rows.map((r) => {
      // No prototype, so a "__proto__" key becomes a column instead of being swallowed.
      const o: Record<string, unknown> = Object.create(null);
      if (isObj(r)) flatten(r, "", o, arrays);
      else o.value = r;
      return o;
    });
    const columns: string[] = [];
    const seen = new Set<string>();
    for (const r of flat)
      for (const k of Object.keys(r))
        if (!seen.has(k)) {
          seen.add(k);
          columns.push(k);
        }
    let injected = 0;
    const line = (vals: string[]) =>
      vals
        .map((v) => {
          const out = csvField(v, d, excelSafe);
          if (excelSafe && out !== csvField(v, d, false)) injected++;
          return out;
        })
        .join(d);
    const lines = [...(header ? [line(columns)] : []), ...flat.map((r) => line(columns.map((c) => cell(r[c]))))];
    const missing = flat.filter((r) => columns.some((c) => !(c in r))).length;
    if (missing) warnings.push(`${missing} row${missing === 1 ? " is" : "s are"} missing some columns; those cells are empty.`);
    if (injected)
      warnings.push(
        `${injected} value${injected === 1 ? "" : "s"} starting with = + - or @ ${injected === 1 ? "was" : "were"} prefixed with ' so spreadsheets don't run ${injected === 1 ? "it" : "them"} as formulas (CSV injection).`,
      );
    if (columns.length > 50) warnings.push(`${columns.length} columns: deeply nested data may be easier to use as JSON.`);
    return {
      summary: `${flat.length} row${flat.length === 1 ? "" : "s"} × ${columns.length} column${columns.length === 1 ? "" : "s"}`,
      result: lines.join("\r\n"),
      columns,
      warnings,
    };
  },
  examples: [
    {
      name: "Nested API response",
      input: {
        text: '[{"id":1,"name":"Asha Rao","address":{"city":"Pune","pin":"411001"},"tags":["admin","billing"]},{"id":2,"name":"Ravi, K.","address":{"city":"Delhi"},"note":"=SUM(A1:A9)"}]',
      },
      expect: {
        summary: "2 rows × 6 columns",
        result:
          'id,name,address.city,address.pin,tags,note\r\n1,Asha Rao,Pune,411001,"[""admin"",""billing""]",\r\n2,"Ravi, K.",Delhi,,,\'=SUM(A1:A9)',
        columns: ["id", "name", "address.city", "address.pin", "tags", "note"],
        warnings: [
          "2 rows are missing some columns; those cells are empty.",
          "1 value starting with = + - or @ was prefixed with ' so spreadsheets don't run it as formulas (CSV injection).",
        ],
      },
    },
    {
      name: "Semicolons for European Excel",
      input: { text: '[{"sku":"A-1","price":12.5},{"sku":"B-2","price":7}]', delimiter: "semicolon" },
      expect: (o: unknown) => (o as { result: string }).result === "sku;price\r\nA-1;12.5\r\nB-2;7",
    },
  ],
  related: ["csv-to-json", "json-formatter", "yaml-json", "json-to-typescript"],
  seo: {
    title: "JSON to CSV Converter - flatten nested JSON for Excel",
    description:
      "Convert a JSON array or NDJSON to CSV in your browser. Nested objects become dot-path columns, arrays are kept or split, and Excel formula injection is blocked.",
    intro:
      "Paste a JSON array of records (an API response, an export, NDJSON logs) and get CSV you can open in Excel or Google Sheets. Nested fields become their own columns.",
    body: `## What this tool does

It turns a list of JSON objects into rows and columns. Each key becomes a column, in the order it first appears; records that lack a key get an empty cell. Nested objects are **flattened** into dot-path columns (\`address.city\`, \`address.pin\`), so a typical API response becomes a usable spreadsheet without writing a script. If you paste a JSON object that wraps the list (\`{"data": [...]}\`), the array is found automatically, and NDJSON (one JSON document per line) works too.

## Arrays

Arrays inside a record don't fit a flat table, so you choose:

- **json**: keep the array as JSON text in one cell (\`["admin","billing"]\`), lossless;
- **join**: join simple values with \`; \` for easy reading;
- **index**: one column per item (\`tags.0\`, \`tags.1\`).

## Correct CSV

Output follows RFC 4180: fields with the delimiter, quotes or line breaks are quoted, quotes are doubled, and lines end with CRLF. Choose comma, semicolon (needed by Excel in locales where the comma is the decimal separator, such as most of Europe), tab or pipe.

## CSV injection

A cell that starts with \`=\`, \`+\`, \`-\` or \`@\` is treated as a formula by Excel and Sheets, which attackers use to run commands or exfiltrate data when someone opens an export. With **spreadsheet-safe** on (the default), such values are prefixed with an apostrophe, as OWASP recommends; plain negative numbers are left alone.

## Numbers and IDs

Large IDs and values with leading zeros (\`007\`, PIN codes) are written exactly as in the JSON, but Excel may still reformat them when opening the file; import the column as text if that matters.

## From the terminal

\`curl -s https://api.example.com/users | toolshed json2csv - --raw > users.csv\` turns an API response into a spreadsheet.

## Privacy

Exports often contain customer data. The conversion runs entirely in your browser; nothing is uploaded.`,
    faq: [
      {
        q: "How are nested JSON objects converted to CSV?",
        a: 'Each nested field becomes a column named by its path, so {"address":{"city":"Pune"}} becomes a column address.city. Arrays can be kept as JSON, joined, or split into indexed columns.',
      },
      {
        q: "Why does Excel show my CSV in one column?",
        a: "Excel in many European locales expects semicolons, because the comma is the decimal separator there. Choose the semicolon delimiter.",
      },
      {
        q: "What is CSV injection?",
        a: "Values starting with =, +, - or @ are run as formulas when a CSV is opened in a spreadsheet. The safe option prefixes them with ' so they display as text.",
      },
    ],
  },
  since: "2026-12-05",
});
