import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

type Dialect = "postgres" | "mysql" | "sqlite";
type Kind = "int" | "float" | "bool" | "text" | "timestamp" | "date" | "json";

const ISO_TS = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const TYPES: Record<Dialect, Record<Kind, string>> = {
  postgres: {
    int: "BIGINT",
    float: "DOUBLE PRECISION",
    bool: "BOOLEAN",
    text: "TEXT",
    timestamp: "TIMESTAMPTZ",
    date: "DATE",
    json: "JSONB",
  },
  mysql: { int: "BIGINT", float: "DOUBLE", bool: "BOOLEAN", text: "TEXT", timestamp: "DATETIME(6)", date: "DATE", json: "JSON" },
  sqlite: { int: "INTEGER", float: "REAL", bool: "INTEGER", text: "TEXT", timestamp: "TEXT", date: "TEXT", json: "TEXT" },
};

const RESERVED = new Set(
  "all and as asc between by case check column constraint create default delete desc distinct drop else end exists from group having in index insert into is join key like limit not null offset on or order primary references select set table then to union unique update user using values when where window with".split(
    " ",
  ),
);

function ident(name: string, d: Dialect): string {
  if (/^[a-z_][a-z0-9_]*$/.test(name) && !RESERVED.has(name)) return name;
  return d === "mysql" ? `\`${name.replace(/`/g, "``")}\`` : `"${name.replace(/"/g, '""')}"`;
}

/** Table names may be schema-qualified: public.users. */
const tableIdent = (t: string, d: Dialect) =>
  t
    .split(".")
    .map((p) => ident(p, d))
    .join(".");

function str(s: string, d: Dialect): string {
  // MySQL treats backslash as an escape character in string literals unless NO_BACKSLASH_ESCAPES is set.
  const body = d === "mysql" ? s.replace(/\\/g, "\\\\").replace(/'/g, "''") : s.replace(/'/g, "''");
  return `'${body}'`;
}

function kindOf(v: unknown): Kind | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return "bool";
  if (typeof v === "number") return Number.isInteger(v) ? "int" : "float";
  if (typeof v === "string") return ISO_DATE.test(v) ? "date" : ISO_TS.test(v) ? "timestamp" : "text";
  return "json";
}

/** Widen two inferred kinds to one column type. */
function widen(a: Kind | undefined, b: Kind): Kind {
  if (!a || a === b) return b;
  if ((a === "int" && b === "float") || (a === "float" && b === "int")) return "float";
  if ((a === "date" && b === "timestamp") || (a === "timestamp" && b === "date")) return "timestamp";
  if (a === "json" || b === "json") return "json";
  return "text";
}

function literal(v: unknown, kind: Kind | undefined, d: Dialect): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return d === "sqlite" ? (v ? "1" : "0") : v ? "TRUE" : "FALSE";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (typeof v === "string") {
    if (kind === "json") return d === "postgres" ? `${str(JSON.stringify(v), d)}::jsonb` : str(JSON.stringify(v), d);
    return str(v, d);
  }
  const json = str(JSON.stringify(v), d);
  return d === "postgres" ? `${json}::jsonb` : json;
}

export default defineTool({
  id: "json-to-sql-insert",
  name: "JSON to SQL INSERT",
  short: "Turn a JSON array into INSERT statements for Postgres, MySQL or SQLite, with CREATE TABLE.",
  category: "json-data",
  keywords: [
    "json to sql",
    "json to insert",
    "json to postgres",
    "json to mysql",
    "json to sqlite",
    "generate insert statements",
    "seed data sql",
    "create table from json",
  ],
  aliases: ["json2sql", "sql-insert"],
  runtime: "pure",
  input: z.object({
    data: z
      .string()
      .describe("A JSON array of objects (one object per row), or a single object")
      .meta({ widget: "code", lang: "json", placeholder: '[{"id": 1, "name": "Asha"}]' }),
    table: z.string().default("my_table").describe("Table name, optionally schema-qualified (public.users)"),
    dialect: z.enum(["postgres", "mysql", "sqlite"]).default("postgres").describe("SQL dialect"),
    batchSize: z.number().int().min(1).max(10000).default(100).describe("Rows per INSERT statement"),
    createTable: z.boolean().default(true).describe("Add a CREATE TABLE with types inferred from the data"),
  }),
  output: z.object({
    summary: z.string(),
    sql: z.string(),
    columns: z.array(z.object({ name: z.string(), type: z.string(), nullable: z.boolean() })),
    rows: z.number().int(),
    warnings: z.array(z.string()),
  }),
  primary: "data",
  run({ data: json, table, dialect, batchSize, createTable }) {
    if (!json.trim())
      throw new ToolError("empty_input", "Input is empty.", { hint: 'Paste a JSON array such as [{"id": 1, "name": "Asha"}].' });
    let data: unknown;
    try {
      data = JSON.parse(json);
    } catch (e) {
      throw new ToolError("bad_json", `Not valid JSON: ${(e as Error).message}`, {
        hint: "Fix the JSON first, for example with the JSON formatter.",
      });
    }
    const rows = Array.isArray(data) ? data : [data];
    if (!rows.length) throw new ToolError("no_rows", "The array is empty.", { hint: "Add at least one object." });
    if (!rows.every((r) => r && typeof r === "object" && !Array.isArray(r)))
      throw new ToolError("not_objects", "Every row must be a JSON object.", {
        hint: 'Use objects with column names as keys: [{"id": 1}, {"id": 2}].',
      });
    if (!table.trim()) throw new ToolError("no_table", "Table name is empty.", { hint: "Enter the table to insert into." });
    const objs = rows as Record<string, unknown>[];
    const names: string[] = [];
    const kinds = new Map<string, Kind>();
    const nullable = new Set<string>();
    for (const r of objs)
      for (const k of Object.keys(r)) {
        if (!names.includes(k)) names.push(k);
        const kind = kindOf(r[k]);
        if (kind) kinds.set(k, widen(kinds.get(k), kind));
        else nullable.add(k);
      }
    for (const k of names) if (objs.some((r) => !(k in r))) nullable.add(k);
    const warnings: string[] = [];
    const mixed = names.filter((k) => {
      const set = new Set(objs.map((r) => kindOf(r[k])).filter(Boolean));
      return set.size > 1 && kinds.get(k) === "text";
    });
    if (mixed.length)
      warnings.push(`Mixed types in ${mixed.join(", ")}: typed as TEXT. Check the CREATE TABLE before running it.`);
    if (/\d{16,}/.test(json))
      warnings.push("Numbers with 16+ digits may have lost precision when parsed as JSON. Quote big IDs as strings.");
    const missing = names.filter((k) => objs.some((r) => !(k in r)));
    if (missing.length) warnings.push(`Some rows have no ${missing.join(", ")}; those values are inserted as NULL.`);
    const t = tableIdent(table.trim(), dialect);
    const cols = names.map((n) => ident(n, dialect));
    const out: string[] = [];
    const columns = names.map((n) => ({ name: n, type: TYPES[dialect][kinds.get(n) ?? "text"], nullable: nullable.has(n) }));
    if (createTable)
      out.push(
        `CREATE TABLE IF NOT EXISTS ${t} (\n${columns
          .map((c, i) => `  ${cols[i]} ${c.type}${c.nullable ? "" : " NOT NULL"}`)
          .join(",\n")}\n);`,
        "",
      );
    for (let i = 0; i < objs.length; i += batchSize) {
      const chunk = objs.slice(i, i + batchSize);
      const values = chunk.map((r) => `  (${names.map((n) => literal(r[n], kinds.get(n), dialect)).join(", ")})`);
      out.push(`INSERT INTO ${t} (${cols.join(", ")}) VALUES\n${values.join(",\n")};`);
    }
    const statements = Math.ceil(objs.length / batchSize);
    return {
      summary: `${objs.length} row${objs.length === 1 ? "" : "s"} · ${names.length} column${names.length === 1 ? "" : "s"} · ${statements} INSERT${statements === 1 ? "" : "s"} · ${dialect}`,
      sql: out.join("\n"),
      columns,
      rows: objs.length,
      warnings,
    };
  },
  examples: [
    {
      name: "Users into Postgres",
      input: {
        data: '[\n  {"id": 1, "name": "Asha Rao", "email": "asha@example.com", "active": true, "signed_up": "2026-11-02T10:15:00Z", "tags": ["admin"]},\n  {"id": 2, "name": "Ravi O\'Neil", "email": null, "active": false, "signed_up": "2026-12-01T08:00:00Z", "tags": []}\n]',
        table: "users",
      },
      expect: {
        summary: "2 rows · 6 columns · 1 INSERT · postgres",
        sql: `CREATE TABLE IF NOT EXISTS users (
  id BIGINT NOT NULL,
  name TEXT NOT NULL,
  email TEXT,
  active BOOLEAN NOT NULL,
  signed_up TIMESTAMPTZ NOT NULL,
  tags JSONB NOT NULL
);

INSERT INTO users (id, name, email, active, signed_up, tags) VALUES
  (1, 'Asha Rao', 'asha@example.com', TRUE, '2026-11-02T10:15:00Z', '["admin"]'::jsonb),
  (2, 'Ravi O''Neil', NULL, FALSE, '2026-12-01T08:00:00Z', '[]'::jsonb);`,
        columns: [
          { name: "id", type: "BIGINT", nullable: false },
          { name: "name", type: "TEXT", nullable: false },
          { name: "email", type: "TEXT", nullable: true },
          { name: "active", type: "BOOLEAN", nullable: false },
          { name: "signed_up", type: "TIMESTAMPTZ", nullable: false },
          { name: "tags", type: "JSONB", nullable: false },
        ],
        rows: 2,
        warnings: [],
      },
    },
    {
      name: "MySQL with a reserved column name",
      input: { data: '[{"order": 1, "key": "a\\\\b"}]', table: "items", dialect: "mysql", createTable: false },
      expect: (o: unknown) => (o as { sql: string }).sql === "INSERT INTO items (`order`, `key`) VALUES\n  (1, 'a\\\\b');",
    },
  ],
  related: ["csv-to-json", "json-to-csv", "sql-formatter", "json-to-typescript"],
  seo: {
    title: "JSON to SQL INSERT - Postgres, MySQL, SQLite",
    description:
      "Convert a JSON array to SQL INSERT statements for PostgreSQL, MySQL or SQLite, with correct quoting, batching and a CREATE TABLE with inferred types.",
    intro:
      "Paste a JSON array of objects and get INSERT statements for PostgreSQL, MySQL or SQLite, plus a CREATE TABLE with column types inferred from the data. Quotes, NULLs and reserved words are handled.",
    body: `## What you get

Each object in the array becomes a row and each key a column. Columns appear in the order they are first seen; a row missing a key gets \`NULL\` for it, and the summary warns you. Rows are grouped into multi-row \`INSERT ... VALUES (...), (...)\` statements, 100 per statement by default, which loads much faster than one statement per row and stays well under each database's statement size limits.

## Quoting and escaping, per dialect

- **Strings** are single-quoted with embedded quotes doubled, so \`O'Neil\` becomes \`'O''Neil'\`. In MySQL, backslashes are escaped too, because MySQL treats \`\\\` as an escape character in string literals unless the \`NO_BACKSLASH_ESCAPES\` mode is on.
- **Identifiers** are left bare when they're simple lowercase names, and quoted otherwise: \`"Created At"\` in PostgreSQL and SQLite, \`\` \`order\` \`\` in MySQL. Reserved words such as \`order\`, \`user\` and \`key\` are always quoted.
- **Booleans** are \`TRUE\`/\`FALSE\` in PostgreSQL and MySQL, and \`1\`/\`0\` in SQLite, which stores them as integers.
- **Nested objects and arrays** are written as JSON text, cast with \`::jsonb\` in PostgreSQL.
- **null** becomes \`NULL\`.

## Inferred column types

With "CREATE TABLE" on, each column's type comes from its values: whole numbers become \`BIGINT\` (\`INTEGER\` in SQLite), decimals \`DOUBLE PRECISION\` or \`DOUBLE\`, booleans \`BOOLEAN\`, ISO 8601 date-times \`TIMESTAMPTZ\` or \`DATETIME(6)\`, plain dates \`DATE\`, nested values \`JSONB\` or \`JSON\`, and everything else \`TEXT\`. A column with a null or missing value anywhere is nullable; the rest get \`NOT NULL\`. Columns that mix types fall back to \`TEXT\` with a warning. Treat the generated table as a starting point: add primary keys, lengths and indexes yourself.

## Safety

The SQL is generated in your browser and nothing is sent anywhere. The escaping is correct for literal values, but for anything driven by user input in an application, use parameterised queries in your driver instead of generated SQL.`,
    faq: [
      {
        q: "How do I import a large JSON file into PostgreSQL?",
        a: "For thousands of rows, generated INSERTs in batches of 100 to 1000 work well in psql. For millions, convert the JSON to CSV and use COPY, or load it into a jsonb column and use jsonb_to_recordset.",
      },
      {
        q: "Why are some column names in quotes?",
        a: "Names that are reserved words (order, user, key) or contain capitals, spaces or symbols must be quoted, or the database reads them as keywords or folds their case. Simple lowercase names are left bare.",
      },
      {
        q: "What happens to nested objects?",
        a: "They're stored as JSON text: a JSONB value in PostgreSQL, JSON in MySQL and TEXT in SQLite. To spread nested fields into their own columns, flatten the JSON first, for example with the JSON to CSV tool.",
      },
    ],
  },
  since: "2026-12-10",
});
