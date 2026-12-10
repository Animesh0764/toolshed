import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { valid: boolean; json: string; comments: number; trailingCommas: number; errors: { line: number; column: number }[] };
const out = async (text: string, indent?: string) => {
  const r = await runTool(tool, indent ? { text, indent } : { text }, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("jsonc-to-json", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { text: "  " }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("leaves // and /* inside strings alone", async () => {
    const o = await out('{"url": "https://x.dev/*", // real\n"g": "a//b"}', "minify");
    expect(o.json).toBe('{"url":"https://x.dev/*","g":"a//b"}');
    expect(o.comments).toBe(1);
  });

  it("does not count a comma before a comment as trailing unless the bracket follows", async () => {
    const o = await out("[1, // one\n 2, /* two */\n]");
    expect(o.trailingCommas).toBe(1);
    expect(JSON.parse(o.json)).toEqual([1, 2]);
  });

  it("reports errors with line and column", async () => {
    const o = await out("{\n  a: 1\n}");
    expect(o.valid).toBe(false);
    expect(o.errors[0]).toMatchObject({ line: 2, column: 3 });
  });

  it("outputs parseable JSON for any JSON value", async () => {
    for (const v of [{ a: [1, { b: null }] }, [], "s", 0, true]) {
      const o = await out(JSON.stringify(v));
      expect(JSON.parse(o.json)).toEqual(v);
    }
  });
});
