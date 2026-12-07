import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { valid: boolean; errors: { path: string; keyword: string; line: number | null }[]; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("json-schema-validator", () => {
  it("rejects empty input with hints", async () => {
    for (const input of [
      { data: "", schema: "{}" },
      { data: "{}", schema: "" },
    ]) {
      const r = await run(input);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("keywords across drafts", async () => {
    const cases: [string, string, string, boolean][] = [
      ["2020-12", '{"prefixItems":[{"type":"string"},{"type":"number"}],"items":false}', '["a",1]', true],
      ["2020-12", '{"prefixItems":[{"type":"string"}],"items":false}', '["a",1]', false],
      ["7", '{"definitions":{"p":{"type":"integer"}},"properties":{"n":{"$ref":"#/definitions/p"}}}', '{"n":1.5}', false],
      ["2019-09", '{"dependentRequired":{"card":["cvv"]}}', '{"card":"x"}', false],
      ["2020-12", '{"oneOf":[{"type":"integer"},{"minimum":0}]}', "5", false],
      ["2020-12", '{"type":"array","uniqueItems":true}', "[1,1]", false],
      ["4", '{"type":"number","maximum":10,"exclusiveMaximum":true}', "10", false],
    ];
    for (const [draft, schema, data, valid] of cases)
      expect((await out({ draft, schema, data })).valid, `${draft} ${schema} ${data}`).toBe(valid);
  });

  it("formats can be turned off", async () => {
    const schema = '{"type":"string","format":"email"}';
    expect((await out({ schema, data: '"nope"' })).valid).toBe(false);
    expect((await out({ schema, data: '"nope"', formats: false })).valid).toBe(true);
  });

  it("errors point to lines, and the draft is read from $schema", async () => {
    const o = await out({
      schema: '{"$schema":"http://json-schema.org/draft-07/schema#","properties":{"a":{"properties":{"b":{"type":"string"}}}}}',
      data: '{\n  "a": {\n    "b": 1\n  }\n}',
    });
    expect(o.errors).toEqual([{ path: "/a/b", line: 3, keyword: "type", message: expect.any(String) }]);
  });

  it("bad JSON in data gives a position", async () => {
    const r = await run({ schema: "{}", data: '{\n "a": }' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.line).toBe(2);
  });
});
