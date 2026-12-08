import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { csvField, parseCsv, sniffDelimiter } from "../../lib/csv";
import { offsetToLineCol } from "../../lib/text";

type Align = "left" | "center" | "right" | "none";

const SEPARATOR_CELL = /^\s*:?-+:?\s*$/;

/** Split a Markdown table row on unescaped pipes, dropping the optional outer pipes. */
function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (c === "|") {
      cells.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

function isSeparator(line: string): boolean {
  if (!line.includes("-")) return false;
  const cells = splitRow(line);
  return cells.length > 0 && cells.every((c) => SEPARATOR_CELL.test(c));
}

function alignOf(cell: string): Align {
  const c = cell.trim();
  const l = c.startsWith(":");
  const r = c.endsWith(":");
  return l && r ? "center" : r ? "right" : l ? "left" : "none";
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function fromJson(text: string): string[][] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    const m = /position (\d+)/.exec((e as Error).message);
    const pos = m ? offsetToLineCol(text, Number(m[1])) : undefined;
    throw new ToolError("parse_error", `Invalid JSON: ${(e as Error).message}`, {
      hint: 'Paste an array of objects, such as [{"name":"a","qty":1}], or an array of arrays.',
      ...(pos ?? {}),
    });
  }
  if (!Array.isArray(data)) data = [data];
  const arr = data as unknown[];
  if (!arr.length) throw new ToolError("empty_input", "The JSON array is empty.", { hint: "Add at least one row." });
  if (arr.every((r) => Array.isArray(r))) return (arr as unknown[][]).map((r) => r.map(cellText));
  if (!arr.every((r) => r && typeof r === "object" && !Array.isArray(r)))
    throw new ToolError("bad_shape", "Every item must be an object (or every item an array).", {
      hint: 'Mixed arrays can\'t become one table. Wrap plain values as objects, such as {"value": 1}.',
    });
  const cols: string[] = [];
  for (const r of arr as Record<string, unknown>[]) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  return [cols, ...(arr as Record<string, unknown>[]).map((r) => cols.map((c) => cellText(r[c])))];
}

const escapeCell = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
const unescapeBr = (s: string) => s.replace(/<br\s*\/?>/gi, "\n");
const isNumber = (s: string) => /^[-+]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?%?$/.test(s.trim());

export default defineTool({
  id: "markdown-table-generator",
  name: "Markdown Table Generator",
  short: "Turn CSV, TSV, spreadsheet cells or JSON into a Markdown table, and back.",
  category: "text-regex",
  keywords: [
    "markdown table generator",
    "csv to markdown",
    "markdown table formatter",
    "json to markdown table",
    "excel to markdown",
    "markdown table to csv",
    "github table",
    "tsv to markdown",
  ],
  aliases: ["md-table", "markdown-table"],
  runtime: "pure",
  input: z.object({
    data: z
      .string()
      .describe("CSV, TSV (pasted spreadsheet cells), JSON, or a Markdown table to tidy or convert back")
      .meta({ widget: "code", placeholder: "name,role,commits\nAsha,maintainer,412\nRavi,contributor,87" }),
    from: z.enum(["auto", "csv", "tsv", "json", "markdown"]).default("auto").describe("Input format"),
    align: z
      .enum(["auto", "left", "center", "right", "keep"])
      .default("auto")
      .describe("Column alignment (auto: numbers right, text left; keep: as in the input table)"),
    header: z.boolean().default(true).describe("First row is the header"),
    pad: z.boolean().default(true).describe("Pad cells so columns line up in plain text"),
  }),
  output: z.object({
    summary: z.string(),
    markdown: z.string(),
    csv: z.string(),
    json: z.string(),
    detected: z.string(),
    rows: z.number(),
    columns: z.number(),
    warnings: z.array(z.string()),
  }),
  primary: "data",
  run({ data, from, align, header, pad }) {
    const text = data.replace(/^﻿/, "").trim();
    if (!text)
      throw new ToolError("empty_input", "Paste some data.", {
        hint: "CSV, cells copied from Excel or Google Sheets, a JSON array or a Markdown table.",
      });
    const lines = text.split(/\r?\n/);
    const detected =
      from !== "auto"
        ? from
        : /^[[{]/.test(text)
          ? "json"
          : lines.some((l, i) => i > 0 && isSeparator(l) && lines[i - 1]?.includes("|"))
            ? "markdown"
            : sniffDelimiter(text) === "\t"
              ? "tsv"
              : "csv";

    const warnings: string[] = [];
    let table: string[][];
    let aligns: Align[] = [];
    if (detected === "json") table = fromJson(text);
    else if (detected === "markdown") {
      const rows = lines.filter((l) => l.trim());
      const sepAt = rows.findIndex((l) => isSeparator(l));
      if (sepAt < 1)
        throw new ToolError("parse_error", "No Markdown table found: the line of dashes under the header is missing.", {
          hint: "A Markdown table needs a header row, then a row like | --- | --- |.",
        });
      aligns = splitRow(rows[sepAt] as string).map(alignOf);
      table = rows.filter((_, i) => i !== sepAt).map((l) => splitRow(l).map(unescapeBr));
      if (sepAt > 1) warnings.push("Ignored text above the table's header row.");
      header = true;
    } else {
      const delim = detected === "tsv" ? "\t" : sniffDelimiter(text);
      table = parseCsv(text, delim);
    }
    if (!table.length) throw new ToolError("empty_input", "No rows found.", { hint: "Check the input format." });

    const columns = Math.max(...table.map((r) => r.length));
    if (table.some((r) => r.length !== columns))
      warnings.push("Rows have different numbers of cells; short rows were padded with empty cells.");
    table = table.map((r) => [...r, ...Array(columns - r.length).fill("")]);
    const head = header ? (table[0] as string[]) : Array.from({ length: columns }, (_, i) => `Column ${i + 1}`);
    const body = header ? table.slice(1) : table;
    if (head.some((h) => !h.trim())) warnings.push("Some header cells are empty.");

    const colAlign: Align[] = head.map((_, c) => {
      if (align === "keep") return aligns[c] ?? "none";
      if (align !== "auto") return align;
      const vals = body.map((r) => r[c] as string).filter((v) => v.trim());
      return vals.length && vals.every(isNumber) ? "right" : "left";
    });

    const md = [head, ...body].map((r) => r.map(escapeCell));
    const widths = head.map((_, c) => Math.max(3, ...md.map((r) => [...(r[c] as string)].length)));
    const padCell = (s: string, c: number) => {
      if (!pad) return s;
      const w = widths[c] as number;
      const gap = w - [...s].length;
      const a = colAlign[c];
      if (a === "right") return " ".repeat(gap) + s;
      if (a === "center") return " ".repeat(Math.floor(gap / 2)) + s + " ".repeat(Math.ceil(gap / 2));
      return s + " ".repeat(gap);
    };
    const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
    const sep = colAlign.map((a, c) => {
      const w = pad ? (widths[c] as number) : 3;
      if (a === "center") return `:${"-".repeat(w - 2)}:`;
      if (a === "right") return `${"-".repeat(w - 1)}:`;
      if (a === "left") return `:${"-".repeat(w - 1)}`;
      return "-".repeat(w);
    });
    const markdown = [line((md[0] as string[]).map(padCell)), line(sep), ...md.slice(1).map((r) => line(r.map(padCell)))].join(
      "\n",
    );

    const csv = [head, ...body].map((r) => r.map((v) => csvField(v, ",", false)).join(",")).join("\n");
    const json = JSON.stringify(
      body.map((r) => Object.fromEntries(head.map((h, c) => [h || `Column ${c + 1}`, r[c] as string]))),
      null,
      2,
    );
    if (new Set(head).size !== head.length)
      warnings.push("Duplicate header names: in the JSON output later columns overwrite earlier ones.");
    if (md.some((r) => r.some((c) => c.includes("<br>"))))
      warnings.push("Line breaks inside cells became <br>, which GitHub renders.");

    return {
      summary: `${body.length} row${body.length === 1 ? "" : "s"} × ${columns} column${columns === 1 ? "" : "s"} from ${detected.toUpperCase()}`,
      markdown,
      csv,
      json,
      detected,
      rows: body.length,
      columns,
      warnings,
    };
  },
  examples: [
    {
      name: "CSV to Markdown",
      input: { data: "name,role,commits\nAsha,maintainer,412\nRavi,contributor,87" },
      expect: {
        summary: "2 rows × 3 columns from CSV",
        markdown:
          "| name | role        | commits |\n| :--- | :---------- | ------: |\n| Asha | maintainer  |     412 |\n| Ravi | contributor |      87 |",
        csv: "name,role,commits\nAsha,maintainer,412\nRavi,contributor,87",
        json: '[\n  {\n    "name": "Asha",\n    "role": "maintainer",\n    "commits": "412"\n  },\n  {\n    "name": "Ravi",\n    "role": "contributor",\n    "commits": "87"\n  }\n]',
        detected: "csv",
        rows: 2,
        columns: 3,
        warnings: [],
      },
    },
    {
      name: "JSON array to Markdown",
      input: { data: '[{"endpoint":"/users","method":"GET","auth":true},{"endpoint":"/users","method":"POST","auth":true}]' },
      expect: (o: unknown) => (o as { markdown: string }).markdown.startsWith("| endpoint | method | auth |"),
    },
    {
      name: "Messy Markdown table, tidied",
      input: { data: "|Tool|Stars|\n|:-|-:|\n|jq|30k|\n|yq| 12k |", align: "keep" },
      expect: (o: unknown) =>
        (o as { markdown: string }).markdown === "| Tool | Stars |\n| :--- | ----: |\n| jq   |   30k |\n| yq   |   12k |",
    },
  ],
  related: ["csv-to-json", "json-to-csv", "text-diff", "case-converter"],
  seo: {
    title: "Markdown Table Generator - CSV, Excel or JSON to Markdown",
    description:
      "Convert CSV, Excel or Google Sheets cells and JSON arrays into a neat Markdown table for GitHub, or turn a Markdown table back into CSV and JSON. Runs locally.",
    intro:
      "Paste CSV, cells copied from a spreadsheet, a JSON array or an existing Markdown table. You get an aligned Markdown table ready for a README, pull request or issue, plus the same data as CSV and JSON. Nothing is uploaded.",
    body: `## What this tool does

Markdown tables are tedious to write by hand: every row needs pipes, the second row needs dashes, and a single missing pipe breaks the table. This tool builds the table for you from data you already have:

- **CSV** with commas, semicolons or pipes, including quoted fields with commas and line breaks inside them.
- **Spreadsheet cells.** Copying a range from Excel, Google Sheets or Numbers puts tab-separated values on the clipboard; paste them straight in.
- **JSON**: an array of objects (keys become columns, in order of first appearance) or an array of arrays. Nested values are written as JSON.
- **An existing Markdown table**, to tidy its spacing or convert it back to CSV and JSON.

The input format is detected automatically, and you can override it.

## Alignment and padding

By default, columns where every value is a number (including 1,250 and 12.5%) are right-aligned and the rest left-aligned, using the GitHub Flavored Markdown colon syntax: \`:---\` left, \`---:\` right, \`:---:\` centred. Choose an alignment for every column, or **keep** to preserve the one in a pasted table.

With padding on, cells are padded with spaces so the table lines up in plain text too, which makes diffs and code review easier. Turn it off for the smallest output; renderers display both the same.

## Escaping

A pipe inside a cell would end the cell early, so it is written as \`\\|\`. Line breaks inside a cell are written as \`<br>\`, which GitHub, GitLab and most renderers show as a line break. Both are reversed when converting a Markdown table back to CSV or JSON.

## Where Markdown tables work

GitHub, GitLab, Bitbucket, Notion, Obsidian, Docusaurus, MkDocs and most static site generators support GFM tables. The original Markdown specification has no tables, so very old renderers show the raw pipes.

## Privacy

Conversion runs in your browser; the page makes no network requests, so it's safe for internal data.`,
    faq: [
      {
        q: "How do I convert an Excel sheet to a Markdown table?",
        a: "Select the cells in Excel or Google Sheets, copy them, and paste them here. Spreadsheets copy cells as tab-separated text, which the tool detects; the first row becomes the header.",
      },
      {
        q: "How do I right-align a column in a Markdown table?",
        a: "Put a colon at the right end of that column's dashes in the second row: ---:. A colon on the left (:---) aligns left and colons on both sides (:---:) centre the column.",
      },
      {
        q: "How do I put a pipe character inside a Markdown table cell?",
        a: "Escape it with a backslash: \\|. The tool does this automatically.",
      },
    ],
  },
  since: "2026-12-08",
});
