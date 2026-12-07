import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { formatted: string; statements: number; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
/** Formatting must only change whitespace and keyword case. */
const tokens = (s: string) => s.toLowerCase().replace(/\s+/g, "");

describe("sql-formatter", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ sql: " " });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("only whitespace and case change", async () => {
    const queries = [
      "select a::int, b->>'k' from t where x ilike 'A%' -- note\n",
      "WITH r AS (SELECT 1 AS n UNION ALL SELECT n+1 FROM r WHERE n<5) SELECT * FROM r",
      "insert into t (a, b) values (1, 'it''s'), (2, 'x') on conflict (a) do update set b = excluded.b returning *",
    ];
    for (const sql of queries) expect(tokens((await out({ sql })).formatted)).toBe(tokens(sql));
  });

  it("is idempotent", async () => {
    const a = (await out({ sql: "select a, b from t join u using (id) where a > 1 order by b" })).formatted;
    expect((await out({ sql: a })).formatted).toBe(a);
  });

  it("dialect-specific quoting", async () => {
    expect((await out({ sql: "select `a` from `t`", dialect: "mysql" })).formatted).toContain("`a`");
    expect((await out({ sql: "select [a] from [t]", dialect: "tsql" })).formatted).toContain("[a]");
  });

  it("reports parse errors with a position", async () => {
    const r = await run({ sql: "select (a from t" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.line).toBe(1);
  });

  it("lint ignores comments and strings", async () => {
    expect((await out({ sql: "select 'delete from x' as s -- update y\nfrom t where a = 1" })).warnings).toEqual([]);
    expect((await out({ sql: "select id from t where id not in (select x from u)" })).warnings.join()).toMatch(/NOT EXISTS/);
    expect((await out({ sql: "select id from t where name like '%son'" })).warnings.join()).toMatch(/leading wildcard/);
  });
});
