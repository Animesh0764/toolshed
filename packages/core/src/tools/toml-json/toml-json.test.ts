import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { valid: boolean; direction: string; output: string; error: { line: number; column: number } | null; notes: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (text: string, direction?: string) => {
  const r = await run(direction ? { text, direction } : { text });
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("toml-json", () => {
  it("rejects empty input and non-object JSON with a hint", async () => {
    for (const text of ["", "[1, 2]"]) {
      const r = await run({ text, direction: text ? "json-to-toml" : "auto" });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("rejects duplicate keys and table redefinition, as TOML 1.0 requires", async () => {
    expect((await out("a = 1\na = 2")).valid).toBe(false);
    expect((await out("[t]\nx = 1\n[t]\ny = 2")).valid).toBe(false);
  });

  it("converts dates and notes the change", async () => {
    const o = await out("odt = 1979-05-27T07:32:00-08:00\nld = 1979-05-27");
    expect(JSON.parse(o.output)).toEqual({ odt: "1979-05-27T07:32:00.000-08:00", ld: "1979-05-27" });
    expect(o.notes.join()).toMatch(/dates/);
  });

  it("detects a TOML file that starts with a table header", async () => {
    expect((await out("[server]\nport = 8080")).direction).toBe("toml-to-json");
    expect((await out('[[bin]]\nname = "cli"')).direction).toBe("toml-to-json");
  });

  it("round-trips JSON objects through TOML", async () => {
    const data = { a: 1, b: "x", c: [1, 2], d: { e: true, f: [{ g: 1 }, { g: 2 }] } };
    const toml = await out(JSON.stringify(data));
    const back = await out(toml.output, "toml-to-json");
    expect(JSON.parse(back.output)).toEqual(data);
  });

  it("reports JSON syntax errors with a position", async () => {
    const o = await out('{\n  "a": 1,\n  "b": }', "json-to-toml");
    expect(o.valid).toBe(false);
    expect(o.error?.line).toBe(3);
  });
});
