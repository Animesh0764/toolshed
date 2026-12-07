import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runTool } from "../../run";
import tool from "./index";

const run = async (json: string, opts: Record<string, unknown> = {}) => runTool(tool, { text: json, ...opts });

describe("json-formatter", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run("   ");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("empty_input");
  });

  it.each([
    ['{"a": 1,}', 1, 9, "Expected a property name"],
    ["{'a': 1}", 1, 2, "Invalid symbol"],
    ['{\n  "a": 1\n  "b": 2\n}', 3, 3, "Expected ',' between items"],
    ['{"a": 1 // c\n}', 1, 9, "Comments aren't allowed"],
    ["[1, 2", 1, 6, "Expected ']'"],
  ])("reports %j at line %i col %i", async (input, line, column, msg) => {
    const r = await run(input);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("parse_error");
    expect(r.error.line).toBe(line);
    expect(r.error.column).toBe(column);
    expect(r.error.message).toContain(msg);
    expect(r.error.hint).toBeTruthy();
  });

  it("never echoes the input in error messages", async () => {
    const r = await run('{"password": "hunter2",}');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(JSON.stringify(r.error)).not.toContain("hunter2");
  });

  it("preserves string escapes and unicode exactly", async () => {
    const r = await run('{"s":"a\\u00e9\\n\\"q\\"","e":"😀"}', { minify: true });
    expect(r.ok && (r.output as { formatted: string }).formatted).toBe('{"s":"a\\u00e9\\n\\"q\\"","e":"😀"}');
  });

  it("handles scalars and empty containers", async () => {
    for (const [i, o] of [
      ["42", "42"],
      ["null", "null"],
      ['"x"', '"x"'],
      ["{}", "{}"],
      ["[ ]", "[]"],
      ['{"a":{}}', '{\n  "a": {}\n}'],
    ]) {
      const r = await run(i as string);
      expect(r.ok && (r.output as { formatted: string }).formatted).toBe(o);
    }
  });

  it("uses tabs", async () => {
    const r = await run('{"a":[1]}', { indent: "tab" });
    expect(r.ok && (r.output as { formatted: string }).formatted).toBe('{\n\t"a": [\n\t\t1\n\t]\n}');
  });

  it("round-trips: formatted output parses to the same value as the input", async () => {
    await fc.assert(
      fc.asyncProperty(fc.jsonValue(), fc.constantFrom("2", "4", "tab"), fc.boolean(), async (v, indent, minify) => {
        const src = JSON.stringify(v);
        const r = await run(src, { indent, minify });
        expect(r.ok).toBe(true);
        if (r.ok) expect(JSON.parse((r.output as { formatted: string }).formatted)).toEqual(JSON.parse(src));
      }),
      { numRuns: 200 },
    );
  });
});
