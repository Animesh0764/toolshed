import { ToolError } from "../../errors";

export interface PlanNode {
  "Node Type": string;
  "Relation Name"?: string;
  Alias?: string;
  "Index Name"?: string;
  "Join Type"?: string;
  "Parent Relationship"?: string;
  "Startup Cost"?: number;
  "Total Cost"?: number;
  "Plan Rows"?: number;
  "Actual Total Time"?: number;
  "Actual Rows"?: number;
  "Actual Loops"?: number;
  Filter?: string;
  "Rows Removed by Filter"?: number;
  "Rows Removed by Join Filter"?: number;
  "Index Cond"?: string;
  "Hash Cond"?: string;
  "Merge Cond"?: string;
  "Sort Key"?: string[];
  "Sort Method"?: string;
  "Sort Space Used"?: number;
  "Sort Space Type"?: string;
  "Hash Batches"?: number;
  "Original Hash Batches"?: number;
  "Peak Memory Usage"?: number;
  "Shared Hit Blocks"?: number;
  "Shared Read Blocks"?: number;
  "Temp Read Blocks"?: number;
  "Temp Written Blocks"?: number;
  "Workers Planned"?: number;
  "Workers Launched"?: number;
  "Heap Fetches"?: number;
  Plans?: PlanNode[];
}

export interface Row {
  id: number;
  depth: number;
  node: string;
  estRows: number;
  actualRows: number | null;
  loops: number;
  totalMs: number | null;
  selfMs: number | null;
  selfPct: number | null;
}

export interface Analysis {
  rows: Row[];
  tree: string;
  findings: string[];
  planningMs: number | null;
  executionMs: number | null;
  analyzed: boolean;
}

/** Accept EXPLAIN (FORMAT JSON) output as pasted from psql (possibly with the QUERY PLAN header and + continuation marks). */
export function parsePlan(text: string): { plan: PlanNode; planningMs: number | null; executionMs: number | null } {
  let t = text.trim();
  if (!t)
    throw new ToolError("empty_input", "Paste EXPLAIN output.", {
      hint: "Run EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) <query> and paste the result.",
    });
  // psql aligned output: strip the header, the dashed line, row-count footer and trailing "+".
  if (/^\s*QUERY PLAN\s*$/m.test(t) || /\+\s*$/m.test(t)) {
    t = t
      .split("\n")
      .filter((l) => !/^\s*QUERY PLAN\s*$/.test(l) && !/^-+$/.test(l.trim()) && !/^\(\d+ rows?\)$/.test(l.trim()))
      .map((l) => l.replace(/\s*\+\s*$/, ""))
      .join("\n");
  }
  if (!/^[[{]/.test(t.trim()))
    throw new ToolError("text_format", "This looks like text-format EXPLAIN output. Paste the JSON format instead.", {
      hint: "Run EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) <query>; it has exact numbers for every node.",
    });
  let data: unknown;
  try {
    data = JSON.parse(t);
  } catch {
    throw new ToolError("parse_error", "The EXPLAIN output isn't valid JSON.", {
      hint: "Copy the whole result, from the opening [ to the closing ].",
    });
  }
  const root = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
  const plan = root?.Plan as PlanNode | undefined;
  if (!plan || typeof plan["Node Type"] !== "string")
    throw new ToolError("not_a_plan", 'No "Plan" found in this JSON.', { hint: "Paste the output of EXPLAIN (FORMAT JSON)." });
  const num = (k: string) => (typeof root?.[k] === "number" ? (root[k] as number) : null);
  return { plan, planningMs: num("Planning Time"), executionMs: num("Execution Time") };
}

function label(n: PlanNode): string {
  let s = n["Node Type"];
  if (n["Join Type"] && /Join|Nested Loop/.test(s)) s = `${n["Join Type"] === "Inner" ? "" : `${n["Join Type"]} `}${s}`;
  if (n["Index Name"]) s += ` using ${n["Index Name"]}`;
  if (n["Relation Name"]) s += ` on ${n["Relation Name"]}${n.Alias && n.Alias !== n["Relation Name"] ? ` ${n.Alias}` : ""}`;
  return s;
}

const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms >= 10 ? ms.toFixed(0) : ms.toFixed(2)} ms`);

export function analyze(plan: PlanNode, planningMs: number | null, executionMs: number | null): Analysis {
  const analyzed = plan["Actual Total Time"] !== undefined;
  const rows: Row[] = [];
  const lines: string[] = [];
  const findings: { score: number; text: string }[] = [];
  const total = executionMs ?? (analyzed ? (plan["Actual Total Time"] ?? 0) : 0);
  let id = 0;

  const inclusive = (n: PlanNode) => (n["Actual Total Time"] ?? 0) * (n["Actual Loops"] ?? 1);

  const misest = new Map<number, { text: string; score: number; ancestors: number[] }>();
  const walk = (n: PlanNode, depth: number, prefix: string, last: boolean, underLimit: boolean, ancestors: number[]) => {
    const myId = ++id;
    const loops = n["Actual Loops"] ?? 1;
    const totalMs = analyzed ? inclusive(n) : null;
    // Children of Gather run in workers whose time overlaps; don't subtract more than the node's own time.
    const childMs = (n.Plans ?? [])
      .filter((c) => c["Parent Relationship"] !== "InitPlan" && c["Parent Relationship"] !== "SubPlan")
      .reduce((a, c) => a + inclusive(c), 0);
    const selfMs = totalMs === null ? null : Math.max(0, totalMs - childMs);
    const selfPct = selfMs !== null && total > 0 ? Math.round((selfMs / total) * 1000) / 10 : null;
    const actualRows = analyzed ? (n["Actual Rows"] ?? 0) * loops : null;
    const estRows = (n["Plan Rows"] ?? 0) * loops;
    const name = label(n);
    rows.push({
      id: myId,
      depth,
      node: name,
      estRows,
      actualRows,
      loops,
      totalMs: totalMs === null ? null : Math.round(totalMs * 100) / 100,
      selfMs: selfMs === null ? null : Math.round(selfMs * 100) / 100,
      selfPct,
    });

    const stats = analyzed
      ? `${fmtMs(selfMs ?? 0)} self${selfPct !== null ? ` (${selfPct}%)` : ""} · rows ${actualRows} of ${estRows} est${loops > 1 ? ` · ${loops} loops` : ""}`
      : `cost ${n["Total Cost"]} · rows ${estRows} est`;
    lines.push(`${prefix}${depth === 0 ? "" : last ? "└─ " : "├─ "}[${myId}] ${name}  ${stats}`);

    // Findings
    const where = `[${myId}] ${name}`;
    const weight = selfPct ?? 0;
    if (analyzed && actualRows !== null) {
      const ratio = Math.max(actualRows, 1) / Math.max(estRows, 1);
      // Under a Limit, nodes stop early, so fewer actual rows than estimated is expected.
      if ((ratio >= 10 || (ratio <= 0.1 && !underLimit)) && Math.max(actualRows, estRows) >= 100)
        misest.set(myId, {
          ancestors,
          score: 50 + weight,
          text: `${where}: the planner estimated ${estRows} rows but got ${actualRows} (${ratio >= 1 ? `${Math.round(ratio)}× more` : `${Math.round(1 / ratio)}× fewer`}). Misestimates lead to bad join and scan choices; run ANALYZE on the table, or raise the column's statistics target.`,
        });
    }
    if (
      n["Node Type"] === "Seq Scan" &&
      (n["Rows Removed by Filter"] ?? 0) * loops > 10_000 &&
      (n["Rows Removed by Filter"] ?? 0) > 10 * (n["Actual Rows"] ?? 0)
    )
      findings.push({
        score: 40 + weight,
        text: `${where}: a sequential scan read ${((n["Rows Removed by Filter"] ?? 0) * loops + (actualRows ?? 0)).toLocaleString("en-US")} rows to keep ${(actualRows ?? 0).toLocaleString("en-US")} (filter: ${n.Filter}). An index on the filtered column(s) could avoid most of that work.`,
      });
    if (n["Sort Space Type"] === "Disk" || /external/.test(n["Sort Method"] ?? ""))
      findings.push({
        score: 45 + weight,
        text: `${where}: the sort spilled to disk (${n["Sort Method"]}, ${n["Sort Space Used"]} kB). Raise work_mem for this query, or add an index that returns rows already sorted.`,
      });
    if ((n["Hash Batches"] ?? 1) > 1)
      findings.push({
        score: 40 + weight,
        text: `${where}: the hash table used ${n["Hash Batches"]} batches (it didn't fit in work_mem), so it wrote to temp files. Raise work_mem or reduce the rows being hashed.`,
      });
    const inner = n.Plans?.[1];
    if (analyzed && n["Node Type"] === "Nested Loop" && inner) {
      if ((inner["Actual Loops"] ?? 0) > 1000 && inclusive(inner) > total * 0.2)
        findings.push({
          score: 35 + weight,
          text: `${where}: the inner side ran ${(inner["Actual Loops"] ?? 0).toLocaleString("en-US")} times. If the outer row estimate was low, a hash join would usually be faster; check the estimates above.`,
        });
    }
    if ((n["Workers Planned"] ?? 0) > (n["Workers Launched"] ?? n["Workers Planned"] ?? 0))
      findings.push({
        score: 20,
        text: `${where}: ${n["Workers Planned"]} parallel workers were planned but only ${n["Workers Launched"]} launched; max_parallel_workers may be exhausted.`,
      });
    if ((n["Heap Fetches"] ?? 0) > 1000 && n["Node Type"] === "Index Only Scan")
      findings.push({
        score: 15 + weight,
        text: `${where}: the index-only scan made ${n["Heap Fetches"]} heap fetches because the visibility map is stale. VACUUM the table to make it truly index-only.`,
      });

    const kids = n.Plans ?? [];
    const limited = underLimit || n["Node Type"] === "Limit";
    for (const [i, c] of kids.entries())
      walk(c, depth + 1, depth === 0 ? "" : prefix + (last ? "   " : "│  "), i === kids.length - 1, limited, [
        ...ancestors,
        myId,
      ]);
  };
  walk(plan, 0, "", true, false, []);
  // Report a misestimate only at the deepest node of a chain: parents usually inherit it.
  const flaggedAncestors = new Set([...misest.values()].flatMap((m) => m.ancestors));
  for (const [nodeId, m] of misest) if (!flaggedAncestors.has(nodeId)) findings.push({ score: m.score, text: m.text });

  // Hotspot: top self-time nodes.
  if (analyzed) {
    const top = [...rows].filter((r) => (r.selfPct ?? 0) >= 20).sort((a, b) => (b.selfMs ?? 0) - (a.selfMs ?? 0));
    for (const r of top.slice(0, 2))
      findings.push({
        score: 30 + (r.selfPct ?? 0),
        text: `[${r.id}] ${r.node} takes ${r.selfPct}% of the execution time (${fmtMs(r.selfMs ?? 0)} of its own).`,
      });
  }
  if (!analyzed)
    findings.push({
      score: 100,
      text: "This plan has estimates only. Run EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) to see real times and row counts.",
    });
  if (planningMs !== null && executionMs !== null && planningMs > executionMs && planningMs > 10)
    findings.push({
      score: 25,
      text: `Planning (${fmtMs(planningMs)}) took longer than execution (${fmtMs(executionMs)}). Consider a prepared statement, or check for very many partitions.`,
    });

  return {
    rows,
    tree: lines.join("\n"),
    findings: findings.sort((a, b) => b.score - a.score).map((f) => f.text),
    planningMs,
    executionMs,
    analyzed,
  };
}
