import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

const out = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, input, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { result: string; columns: string[]; warnings: string[] };
};

describe("json-to-csv", () => {
  it('a "__proto__" key is an ordinary column', async () => {
    const o = await out({ text: '[{"__proto__":1,"b":2}]' });
    expect(o.columns).toEqual(["__proto__", "b"]);
  });

  it("array modes", async () => {
    const text = '[{"t":["a","b"]},{"t":["c"]}]';
    expect((await out({ text, arrays: "join" })).result).toBe("t\r\na; b\r\nc");
    expect((await out({ text, arrays: "index" })).columns).toEqual(["t.0", "t.1"]);
  });

  it("finds the array inside a wrapper object, and NDJSON", async () => {
    expect((await out({ text: '{"data":[{"a":1},{"a":2}],"page":1}' })).result).toBe("a\r\n1\r\n2");
    expect((await out({ text: '{"a":1}\n{"a":2}' })).result).toBe("a\r\n1\r\n2");
  });

  it("negative numbers aren't treated as formulas", async () => {
    const o = await out({ text: '[{"n":-5,"f":"-1+2"}]' });
    expect(o.result).toBe("n,f\r\n-5,'-1+2");
  });
});
