import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { sql: string; columns: { name: string; type: string; nullable: boolean }[]; warnings: string[]; summary: string };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("json-to-sql-insert", () => {
  it("rejects empty, invalid and non-object input with a hint", async () => {
    for (const data of ["", "{oops", "[]", "[1, 2]"]) {
      const r = await run({ data });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("batches rows into several INSERT statements", async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: i }));
    const o = await out({ data: JSON.stringify(rows), batchSize: 2, createTable: false });
    expect(o.sql.match(/INSERT INTO/g)).toHaveLength(3);
    expect(o.summary).toContain("3 INSERTs");
  });

  it("widens int + float to float and mixed types to text with a warning", async () => {
    const o = await out({ data: '[{"a": 1, "b": 1}, {"a": 1.5, "b": "x"}]' });
    expect(o.columns.map((c) => c.type)).toEqual(["DOUBLE PRECISION", "TEXT"]);
    expect(o.warnings.join()).toMatch(/Mixed types in b/);
  });

  it("fills missing keys with NULL and marks the column nullable", async () => {
    const o = await out({ data: '[{"a": 1, "b": 2}, {"a": 3}]', dialect: "sqlite" });
    expect(o.sql).toContain("(3, NULL)");
    expect(o.columns.find((c) => c.name === "b")?.nullable).toBe(true);
  });

  it("quotes schema-qualified tables and odd identifiers", async () => {
    const o = await out({ data: '[{"Created At": "2026-01-01", "user": "x"}]', table: "public.Events", createTable: false });
    expect(o.sql.split("\n")[0]).toBe('INSERT INTO public."Events" ("Created At", "user") VALUES');
  });

  it("uses 1/0 for booleans in SQLite and casts JSON in Postgres", async () => {
    expect((await out({ data: '[{"ok": true}]', dialect: "sqlite", createTable: false })).sql).toContain("(1)");
    expect((await out({ data: '[{"meta": {"a": "it\'s"}}]', createTable: false })).sql).toContain(`'{"a":"it''s"}'::jsonb`);
  });

  it("warns about big integers losing precision", async () => {
    const o = await out({ data: '[{"id": 12345678901234567890}]' });
    expect(o.warnings.join()).toMatch(/precision/);
  });
});
