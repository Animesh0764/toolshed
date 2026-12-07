import { z } from "zod";
import { defineTool } from "../../define";
import { analyze, parsePlan } from "./analyze";
import { SAMPLE_PLAN } from "./sample";

export default defineTool({
  id: "pg-explain-visualizer",
  name: "Postgres EXPLAIN Visualizer",
  short: "Turn PostgreSQL EXPLAIN ANALYZE JSON into a tree with per-node time and the likely fixes.",
  category: "backend",
  keywords: [
    "explain analyze visualizer",
    "postgres query plan",
    "explain json",
    "slow query postgres",
    "pg explain",
    "postgresql execution plan viewer",
    "rows removed by filter",
  ],
  aliases: ["explain", "pg-explain", "query-plan"],
  runtime: "pure",
  input: z.object({
    plan: z
      .string()
      .describe("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) output")
      .meta({ widget: "code", lang: "json", placeholder: '[{"Plan": {"Node Type": "Seq Scan", …}, "Execution Time": 12.3}]' }),
  }),
  output: z.object({
    summary: z.string(),
    findings: z.array(z.string()).describe("Hotspots and likely causes, most important first"),
    tree: z.string(),
    nodes: z.array(
      z.object({
        id: z.number(),
        depth: z.number(),
        node: z.string(),
        estRows: z.number(),
        actualRows: z.number().nullable(),
        loops: z.number(),
        totalMs: z.number().nullable(),
        selfMs: z.number().nullable(),
        selfPct: z.number().nullable(),
      }),
    ),
    planningMs: z.number().nullable(),
    executionMs: z.number().nullable(),
  }),
  primary: "plan",
  async run({ plan: text }) {
    const { plan, planningMs, executionMs } = parsePlan(text);
    const a = analyze(plan, planningMs, executionMs);
    const slowest = [...a.rows].sort((x, y) => (y.selfMs ?? 0) - (x.selfMs ?? 0))[0];
    return {
      summary: a.analyzed
        ? `${executionMs !== null ? `${executionMs} ms execution` : "Analyzed plan"} · ${a.rows.length} nodes · slowest: ${slowest?.node} (${slowest?.selfPct}%)`
        : `${a.rows.length} nodes · estimates only (no ANALYZE)`,
      findings: a.findings,
      tree: a.tree,
      nodes: a.rows,
      planningMs,
      executionMs,
    };
  },
  examples: [
    {
      name: "Slow orders query",
      input: { plan: SAMPLE_PLAN },
      expect: (o: unknown) => {
        const out = o as { summary: string; findings: string[]; nodes: { node: string; selfMs: number }[] };
        return (
          out.summary === "412.5 ms execution · 6 nodes · slowest: Seq Scan on orders o (67.9%)" &&
          out.findings.some((f) => f.includes("estimated 500 rows but got 25000")) &&
          out.findings.some((f) => f.includes("spilled to disk")) &&
          out.findings.some((f) => f.includes("sequential scan read 1,825,000 rows"))
        );
      },
    },
    {
      name: "Estimates only (no ANALYZE)",
      input: {
        plan: '[{"Plan":{"Node Type":"Index Scan","Index Name":"users_email_key","Relation Name":"users","Alias":"users","Startup Cost":0.42,"Total Cost":8.44,"Plan Rows":1,"Plan Width":72}}]',
      },
      expect: {
        summary: "1 nodes · estimates only (no ANALYZE)",
        findings: ["This plan has estimates only. Run EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) to see real times and row counts."],
        tree: "[1] Index Scan using users_email_key on users  cost 8.44 · rows 1 est",
        nodes: [
          {
            id: 1,
            depth: 0,
            node: "Index Scan using users_email_key on users",
            estRows: 1,
            actualRows: null,
            loops: 1,
            totalMs: null,
            selfMs: null,
            selfPct: null,
          },
        ],
        planningMs: null,
        executionMs: null,
      },
    },
  ],
  related: ["sql-formatter", "json-formatter", "text-diff", "cron-explainer"],
  seo: {
    title: "Postgres EXPLAIN Visualizer — find the slow node",
    description:
      "Paste PostgreSQL EXPLAIN ANALYZE JSON to see the plan as a tree with each node's own time, row misestimates, disk sorts and seq scans, and what to fix.",
    intro:
      "Paste the JSON output of EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) and see where the time goes: a plan tree with each node's own share of the runtime, plus the usual causes of slow queries, explained.",
    body: `## What this tool does

PostgreSQL's \`EXPLAIN ANALYZE\` shows how a query actually ran, but its times are cumulative: a node's time includes everything below it, and per-loop numbers have to be multiplied by the loop count. This tool does that arithmetic for you. For every node it shows the **self time** (its own time, excluding children), its share of the total execution time, and the estimated vs actual row counts, and it draws the plan as a tree.

## What it looks for

The findings list is sorted by impact:

- **Row misestimates**: the planner expected 500 rows and got 25,000. Bad estimates are the root cause of most bad plans (a nested loop chosen for what is really a big join, for example). Fix: \`ANALYZE\` the table, raise the column's statistics target, or create extended statistics for correlated columns.
- **Sequential scans that throw rows away**: "Rows Removed by Filter" far larger than the rows kept means an index on the filter columns would help.
- **Sorts that spill to disk** (\`external merge\`) and **hash joins with several batches**: the operation didn't fit in \`work_mem\` and used temp files.
- **Nested loops whose inner side runs thousands of times**, which usually point back to a low estimate on the outer side.
- **Parallel workers** that were planned but not launched, **index-only scans** doing many heap fetches (the table needs \`VACUUM\`), and planning time that exceeds execution time.
- The one or two **nodes with the most self time**, so you know where to look first.

## How to get the input

Run the query with:

\`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT …;\`

and paste the result. Output copied from \`psql\` (with the \`QUERY PLAN\` header and \`+\` continuation marks) works as is. Note that \`ANALYZE\` really executes the query, so wrap data-modifying statements in \`BEGIN; … ROLLBACK;\`. Without \`ANALYZE\` the tool can only show estimates and costs.

## Privacy

Plans contain table names, filter values and sometimes literal data from your queries. Everything is processed in your browser; nothing is uploaded.`,
    faq: [
      {
        q: "What does 'Rows Removed by Filter' mean?",
        a: "The node read those rows and then discarded them because they didn't match the condition. A large number relative to the rows returned means the scan does mostly wasted work, which an index on the filtered column usually fixes.",
      },
      {
        q: "Why does EXPLAIN show different times than my application?",
        a: "EXPLAIN ANALYZE adds timing overhead and doesn't send rows to the client, while your application also pays for network transfer and decoding. Use it to compare plans, not as an exact latency number.",
      },
      {
        q: "What is a good fix for a sort spilling to disk?",
        a: "Either give the sort more memory (SET work_mem = '64MB' for that session or query) or avoid the sort with an index whose order matches the ORDER BY.",
      },
    ],
  },
  since: "2026-12-05",
});
