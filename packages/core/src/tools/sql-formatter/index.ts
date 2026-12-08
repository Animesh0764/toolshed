import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const DIALECTS = [
  "postgresql",
  "mysql",
  "mariadb",
  "sqlite",
  "tsql",
  "plsql",
  "bigquery",
  "snowflake",
  "redshift",
  "clickhouse",
  "duckdb",
  "trino",
  "spark",
  "sql",
] as const;

/** Strip comments and string literals so lint checks don't trip over their contents. */
function codeOnly(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""');
}

function lint(sql: string): string[] {
  const out: string[] = [];
  const statements = codeOnly(sql)
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  statements.forEach((st, i) => {
    const n = statements.length > 1 ? `Statement ${i + 1}: ` : "";
    if (/^\s*(update|delete)\b/i.test(st) && !/\bwhere\b/i.test(st))
      out.push(`${n}${st.split(/\s/)[0]?.toUpperCase()} without WHERE affects every row.`);
    if (/\bselect\s+\*/i.test(st))
      out.push(`${n}SELECT * returns every column; list the columns you need so schema changes don't break callers.`);
    if (/\bnot\s+in\s*\(\s*select\b/i.test(st))
      out.push(`${n}NOT IN (subquery) returns no rows if the subquery yields a NULL; NOT EXISTS is safer.`);
    if (/=\s*null\b|<>\s*null\b|!=\s*null\b/i.test(st))
      out.push(`${n}Comparing with = NULL is never true; use IS NULL / IS NOT NULL.`);
  });
  if (/\blike\s+'%[^']*'/i.test(sql)) out.push("LIKE '%…' with a leading wildcard can't use a normal B-tree index.");
  return [...new Set(out)];
}

export default defineTool({
  id: "sql-formatter",
  name: "SQL Formatter",
  short: "Format SQL for PostgreSQL, MySQL, SQL Server, BigQuery and more, with mistake checks.",
  category: "backend",
  keywords: [
    "sql formatter",
    "format sql online",
    "postgresql formatter",
    "sql beautifier",
    "mysql formatter",
    "pretty print sql",
    "sql pretty printer",
  ],
  aliases: ["sql", "sqlfmt", "format-sql"],
  runtime: "pure",
  input: z.object({
    sql: z.string().describe("SQL to format").meta({
      widget: "code",
      lang: "sql",
      placeholder: "select id, email from users where created_at > now() - interval '7 days'",
    }),
    dialect: z.enum(DIALECTS).default("postgresql").describe("Dialect"),
    keywordCase: z.enum(["upper", "lower", "preserve"]).default("upper").describe("Keyword case"),
    indent: z.enum(["2", "4", "tab"]).default("2").describe("Indentation"),
    linesBetweenQueries: z.number().int().min(0).max(5).default(1).describe("Blank lines between statements"),
  }),
  output: z.object({
    summary: z.string(),
    formatted: z.string(),
    statements: z.number(),
    warnings: z.array(z.string()),
  }),
  primary: "sql",
  async run({ sql, dialect, keywordCase, indent, linesBetweenQueries }) {
    if (!sql.trim()) throw new ToolError("empty_input", "Input is empty.", { hint: "Paste one or more SQL statements." });
    const { format } = await import("sql-formatter");
    let formatted: string;
    try {
      formatted = format(sql, {
        language: dialect,
        keywordCase,
        dataTypeCase: keywordCase,
        functionCase: keywordCase === "preserve" ? "preserve" : keywordCase,
        tabWidth: indent === "4" ? 4 : 2,
        useTabs: indent === "tab",
        linesBetweenQueries,
      });
    } catch (e) {
      const msg = (e as Error).message;
      const pos = /line (\d+) column (\d+)/.exec(msg);
      throw new ToolError(
        "parse_error",
        `Couldn't parse the SQL as ${dialect}: ${(msg.split("\n")[0] ?? msg).replace(/ at line \d+ column \d+/, "")}.`,
        {
          hint: "Check the dialect, unbalanced parentheses or quotes, and dialect-specific syntax.",
          ...(pos ? { line: Number(pos[1]), column: Number(pos[2]) } : {}),
        },
      );
    }
    const statements = codeOnly(sql)
      .split(";")
      .filter((s) => s.trim()).length;
    return {
      summary: `${statements} statement${statements === 1 ? "" : "s"} · ${dialect}`,
      formatted,
      statements,
      warnings: lint(sql),
    };
  },
  examples: [
    {
      name: "Query with a subquery",
      input: {
        sql: "select u.id, u.email, count(o.id) as orders from users u left join orders o on o.user_id = u.id where u.created_at > now() - interval '30 days' group by u.id, u.email having count(o.id) > 2 order by orders desc limit 20;",
      },
      expect: (o: unknown) => {
        const out = o as { formatted: string; warnings: string[] };
        return (
          out.formatted.startsWith(
            "SELECT\n  u.id,\n  u.email,\n  COUNT(o.id) AS orders\nFROM\n  users u\n  LEFT JOIN orders o ON o.user_id = u.id",
          ) && out.warnings.length === 0
        );
      },
    },
    {
      name: "Catches risky statements",
      input: { sql: "delete from sessions; select * from users where deleted_at = null" },
      expect: {
        summary: "2 statements · postgresql",
        formatted: "DELETE FROM sessions;\n\nSELECT\n  *\nFROM\n  users\nWHERE\n  deleted_at = NULL",
        statements: 2,
        warnings: [
          "Statement 1: DELETE without WHERE affects every row.",
          "Statement 2: SELECT * returns every column; list the columns you need so schema changes don't break callers.",
          "Statement 2: Comparing with = NULL is never true; use IS NULL / IS NOT NULL.",
        ],
      },
    },
  ],
  related: ["pg-explain-visualizer", "json-formatter", "text-diff", "env-diff"],
  seo: {
    title: "SQL Formatter - PostgreSQL, MySQL, SQL Server and more",
    description:
      "Format and beautify SQL in your browser for PostgreSQL, MySQL, SQL Server, BigQuery, Snowflake, SQLite and more, and catch DELETE without WHERE and = NULL.",
    intro:
      "Paste SQL to reformat it with consistent indentation and keyword case for your database's dialect. Common mistakes, such as an UPDATE without WHERE, are flagged. Queries never leave your browser.",
    body: `## What this tool does

It parses SQL for the dialect you choose and re-prints it with one clause per line, indented subqueries and joins, aligned column lists, and consistent keyword case. One-line queries copied from logs or ORMs become readable, and formatted SQL makes code review and diffs far easier.

Supported dialects: **PostgreSQL** (default), **MySQL**, **MariaDB**, **SQLite**, **SQL Server (T-SQL)**, **Oracle PL/SQL**, **BigQuery**, **Snowflake**, **Redshift**, **ClickHouse**, **DuckDB**, **Trino / Presto**, **Spark SQL**, and standard SQL. The dialect matters: it decides how identifiers are quoted (\`"x"\`, \`\\\`x\\\`\` or \`[x]\`), which words are keywords, and which operators exist, such as PostgreSQL's \`::\` casts and \`->>\` JSON operators.

## Options

- **Keyword case**: \`SELECT\` or \`select\`, or keep what you wrote. Data types and function names follow the same setting.
- **Indentation**: two spaces, four spaces or tabs.
- **Blank lines between statements** when you paste a migration or script.

Comments are kept. Formatting never changes what a query does; it only changes whitespace and the case of keywords.

## Mistakes it catches

While formatting, the tool checks for patterns that cause real incidents:

- **UPDATE or DELETE without WHERE**, which changes every row.
- **= NULL** or **<> NULL**, which is never true in SQL; use \`IS NULL\`.
- **NOT IN (subquery)**, which returns nothing if the subquery produces a NULL; \`NOT EXISTS\` doesn't have that trap.
- **SELECT \\***, which couples callers to the table's exact columns.
- **LIKE '%…'** with a leading wildcard, which can't use an ordinary index.

## Errors

When the SQL can't be parsed, you get the line and column of the problem, usually an unbalanced parenthesis, a missing comma or syntax from another dialect.

## From the terminal

\`toolshed sql @query.sql --dialect mysql --raw\` prints the formatted query, ready to save back to the file.

## Privacy

Queries often contain table names, customer IDs and sometimes data. Formatting runs entirely in your browser.`,
    faq: [
      {
        q: "Does formatting change what my query does?",
        a: "No. Only whitespace, line breaks and the letter case of keywords, functions and data types change. Identifiers and string literals are left exactly as written.",
      },
      {
        q: "Why do I get a parse error for valid SQL?",
        a: "The query probably uses syntax from another database. Choose the right dialect: backtick identifiers need MySQL, square brackets need SQL Server, and :: casts need PostgreSQL.",
      },
      {
        q: "Why is = NULL flagged?",
        a: "In SQL, NULL is unknown, so any comparison with = or <> is unknown, never true. Use IS NULL or IS NOT NULL to test for missing values.",
      },
    ],
  },
  since: "2026-12-05",
});
