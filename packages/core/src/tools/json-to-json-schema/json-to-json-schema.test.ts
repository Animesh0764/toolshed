import { Validator } from "@cfworker/json-schema";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

const out = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, input, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { result: string; warnings: string[] };
};

describe("json-to-json-schema", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { text: "" }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("property: the generated schema accepts the samples it came from (strict and formats on)", async () => {
    await fc.assert(
      fc.asyncProperty(fc.jsonValue({ maxDepth: 3 }), async (v) => {
        const schema = JSON.parse((await out({ text: JSON.stringify(v), strict: true })).result);
        const r = new Validator(schema, "2020-12", false).validate(v);
        if (!r.valid) throw new Error(`${JSON.stringify(v)}\n${JSON.stringify(schema)}\n${JSON.stringify(r.errors)}`);
        return true;
      }),
      { numRuns: 200 },
    );
  });

  it("rejects data that breaks the inferred shape", async () => {
    const schema = JSON.parse(
      (await out({ text: '[{"id":1,"email":"a@b.co"},{"id":2,"email":"c@d.io"}]', strict: true })).result,
    );
    const v = new Validator(schema, "2020-12", false);
    expect(v.validate([{ id: "x", email: "a@b.co" }]).valid).toBe(false);
    expect(v.validate([{ id: 1 }]).valid).toBe(false);
    expect(v.validate([{ id: 1, email: "a@b.co", extra: 1 }]).valid).toBe(false);
  });
});
