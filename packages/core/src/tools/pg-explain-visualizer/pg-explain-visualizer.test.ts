import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { SAMPLE_PLAN } from "./sample";

type Out = { summary: string; findings: string[]; tree: string; nodes: { selfMs: number | null; totalMs: number | null }[] };
const run = (plan: string) => runTool(tool, { plan }, createFixedContext());
const out = async (plan: string) => {
  const r = await run(plan);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const wrap = (plan: object, extra: object = {}) => JSON.stringify([{ Plan: plan, ...extra }]);

describe("pg-explain-visualizer", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run("");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("self times add up to the root's total time", async () => {
    const o = await out(SAMPLE_PLAN);
    const sum = o.nodes.reduce((a, n) => a + (n.selfMs ?? 0), 0);
    expect(sum).toBeCloseTo(o.nodes[0]?.totalMs ?? 0, 1);
  });

  it("accepts psql output with header and + continuation marks", async () => {
    const lines = JSON.stringify(JSON.parse(SAMPLE_PLAN), null, 2).split("\n");
    const psql = [
      "                 QUERY PLAN",
      "---------------------------------------------",
      ...lines.map((l) => ` ${l}+`),
      "(1 row)",
    ].join("\n");
    expect((await out(psql)).summary).toBe((await out(SAMPLE_PLAN)).summary);
  });

  it("explains that text format isn't supported", async () => {
    const r = await run("Seq Scan on users  (cost=0.00..35.50 rows=2550 width=4)");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("text_format");
  });

  it("nested loop with a hot inner side, unlaunched workers, hash batches", async () => {
    const inner = {
      "Node Type": "Index Scan",
      "Relation Name": "items",
      "Plan Rows": 1,
      "Actual Rows": 1,
      "Actual Loops": 50000,
      "Actual Total Time": 0.01,
    };
    const plan = {
      "Node Type": "Gather",
      "Workers Planned": 4,
      "Workers Launched": 1,
      "Plan Rows": 10,
      "Actual Rows": 50000,
      "Actual Loops": 1,
      "Actual Total Time": 900,
      Plans: [
        {
          "Node Type": "Nested Loop",
          "Join Type": "Inner",
          "Plan Rows": 10,
          "Actual Rows": 50000,
          "Actual Loops": 1,
          "Actual Total Time": 880,
          Plans: [
            {
              "Node Type": "Hash",
              "Hash Batches": 8,
              "Plan Rows": 10,
              "Actual Rows": 50000,
              "Actual Loops": 1,
              "Actual Total Time": 300,
            },
            inner,
          ],
        },
      ],
    };
    const f = (await out(wrap(plan, { "Execution Time": 900 }))).findings.join("\n");
    expect(f).toMatch(/inner side ran 50,000 times/);
    expect(f).toMatch(/4 parallel workers were planned but only 1 launched/);
    expect(f).toMatch(/8 batches/);
  });

  it("not a plan", async () => {
    expect((await run('{"foo": 1}')).ok).toBe(false);
    expect((await run("[{")).ok).toBe(false);
  });
});
