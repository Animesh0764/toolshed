import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { applyPatch, canon, diff } from "./diff";
import tool from "./index";

const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());

/** Canonical form with every array sorted (for order-insensitive comparison). */
const sortedCanon = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(sortedCanon).sort().join(",")}]`
    : v && typeof v === "object"
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${sortedCanon((v as Record<string, unknown>)[k])}`)
          .join(",")}}`
      : JSON.stringify(v);

describe("json-diff", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ left: "", right: "{}" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it('keys named "__proto__" are ordinary keys (found by the property test below)', () => {
    const a = JSON.parse("{}");
    const b = JSON.parse('{"__proto__":false,"x":{"__proto__":{"y":1}}}');
    const { patch } = diff(a, b, "index", "id");
    expect(canon(applyPatch(a, patch))).toBe(canon(b));
    expect(({} as Record<string, unknown>).y).toBeUndefined();
  });

  it("property (index mode): applying the patch to left gives right", () => {
    fc.assert(
      fc.property(fc.jsonValue({ maxDepth: 4 }), fc.jsonValue({ maxDepth: 4 }), (a, b) => {
        const { patch, changes } = diff(a, b, "index", "id");
        expect(canon(applyPatch(a, patch))).toBe(canon(b));
        return (changes.length === 0) === (canon(a) === canon(b));
      }),
      { numRuns: 500 },
    );
  });

  it("property (unordered and key modes): patch result equals right up to array order", () => {
    const rec = fc.record({ id: fc.integer({ min: 0, max: 5 }), v: fc.jsonValue({ maxDepth: 2 }) });
    fc.assert(
      fc.property(
        fc.array(rec, { maxLength: 6 }),
        fc.array(rec, { maxLength: 6 }),
        fc.constantFrom("unordered", "key"),
        (a, b, mode) => {
          const { patch } = diff({ xs: a }, { xs: b }, mode as "unordered" | "key", "id");
          return sortedCanon(applyPatch({ xs: a }, patch)) === sortedCanon({ xs: b });
        },
      ),
      { numRuns: 400 },
    );
  });

  it("identical despite key order and number spelling", async () => {
    const r = await run({ left: '{"a":1.0,"b":[1,2]}', right: '{"b":[1,2],"a":1}' });
    expect(r.ok && (r.output as { identical: boolean }).identical).toBe(true);
  });

  it("unordered arrays ignore moves", async () => {
    const r = await run({ left: '{"tags":["a","b","c"]}', right: '{"tags":["c","a","b"]}', arrays: "unordered" });
    expect(r.ok && (r.output as { summary: string }).summary).toBe("Identical (key order and array order ignored)");
  });

  it("escapes JSON Pointer tokens", () => {
    const { patch } = diff({ "a/b": 1, "c~d": 1 }, { "a/b": 2, "c~d": 2 }, "index", "id");
    expect(patch.map((p) => p.path)).toEqual(["/a~1b", "/c~0d"]);
  });

  it("reports which side failed to parse", async () => {
    const r = await run({ left: "{}", right: '{"a":}' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/right JSON is invalid/);
  });
});
