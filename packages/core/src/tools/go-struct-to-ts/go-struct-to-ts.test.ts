import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { typecheck } from "../../test-utils/typecheck";
import tool from "./index";

type Out = { output: string; warnings: string[] };
const run = (go: string, extra: Record<string, unknown> = {}) => runTool(tool, { go, ...extra }, createFixedContext());
const out = async (go: string, extra: Record<string, unknown> = {}) => {
  const r = await run(go, extra);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("go-struct-to-ts", () => {
  it("rejects empty input, no types, and syntax errors with hints", async () => {
    for (const bad of ["", "package main\n\nfunc main() {}\n", 'type A struct {\n  B string `json:"b"\n}']) {
      const r = await run(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("skips package, imports, funcs with receivers, vars and consts", async () => {
    const o = await out(`package api

import (
	"time"
)

const Max = 10

var defaults = Config{Retries: 3}

func (c Config) Valid() bool { if c.Retries > 0 { return true }; return false }

type Config struct {
	Retries int \`json:"retries"\`
}`);
    expect(o.output).toBe("export interface Config {\n  retries: number;\n}\n");
  });

  it("pointer modes, omitempty, unexported fields and type groups", async () => {
    const src = 'type (\n  A struct {\n    X *int `json:"x"`\n    y int\n    Z, W bool\n  }\n  B = A\n)';
    expect((await out(src)).output).toBe(
      "export interface A {\n  x?: number;\n  Z: boolean;\n  W: boolean;\n}\n\nexport type B = A;\n",
    );
    expect((await out(src, { pointers: "null" })).output).toContain("  x: number | null;");
    expect((await out(src, { pointers: "both" })).output).toContain("  x?: number | null;");
  });

  it("embedding: promoted, pointer-embedded, tagged and from another package", async () => {
    const o = await out(`type Meta struct { Version int \`json:"v"\` }
type Doc struct {
	*Meta
	Audit \`json:"audit"\`
	gorm.Model
	Version string \`json:"v"\`
}
type Audit struct { By string }`);
    expect(o.output).toContain("export interface Doc {\n  audit: Audit;\n  Model: unknown;\n  v: string;\n}");
    expect(o.warnings.join("\n")).toMatch(/gorm.Model is from another package/);
    // Pointer-embedded fields become optional; equal-depth conflicts are dropped.
    const p = await out(
      "type A struct { X int }\ntype B struct { X int }\ntype C struct {\n  *A\n  B\n  Y int\n}\ntype D struct { *A }",
    );
    expect(p.output).toContain("export interface C {\n  Y: number;\n}");
    expect(p.output).toContain("export interface D {\n  X?: number;\n}");
    expect(p.warnings.join()).toMatch(/drops all of them/);
  });

  it("collections, maps, bytes, sql.Null, generics and invalid types", async () => {
    const o = await out(`type Page[T any, K comparable] struct {
	Items []T \`json:"items"\`
	Next *K \`json:"next"\`
	Raw []byte \`json:"raw"\`
	Hash [32]byte \`json:"hash"\`
	ByID map[int64][]string \`json:"by_id"\`
	Note sql.NullString \`json:"note"\`
	Any interface{ String() string } \`json:"any"\`
	Ch chan int \`json:"-"\`
	Fn func() \`json:"fn"\`
}`);
    expect(o.output).toBe(
      "export interface Page<T, K> {\n  items: T[] | null;\n  next?: K;\n  raw: string;\n  hash: number[];\n  by_id: Record<string, string[] | null> | null;\n  note: { String: string; Valid: boolean };\n  any: unknown;\n  fn: never;\n}\n",
    );
    expect(o.warnings.join("\n")).toMatch(/Valid flag/);
    expect(o.warnings.join("\n")).toMatch(/can't be encoded as JSON/);
  });

  it("generated TypeScript type-checks", async () => {
    for (const ex of tool.examples) {
      const r = await runTool(tool, ex.input, createFixedContext());
      if (!r.ok) throw new Error(r.error.message);
      expect(typecheck((r.output as Out).output)).toEqual([]);
    }
  });
});
