import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { markdown: string; csv: string; json: string; detected: string; rows: number; columns: number; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("markdown-table-generator", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ data: "  " });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("detects TSV from pasted spreadsheet cells", async () => {
    const o = await out({ data: "City\tPopulation\nPune\t3,124,458\nGoa\t1,458,545" });
    expect(o.detected).toBe("tsv");
    expect(o.markdown.split("\n")[1]).toBe("| :--- | ---------: |");
  });

  it("escapes pipes and line breaks, and reverses them from Markdown", async () => {
    const o = await out({ data: 'regex,note\n"a|b","line 1\nline 2"' });
    expect(o.markdown).toContain("a\\|b");
    expect(o.markdown).toContain("line 1<br>line 2");
    const back = await out({ data: o.markdown });
    expect(back.detected).toBe("markdown");
    expect(JSON.parse(back.json)).toEqual([{ regex: "a|b", note: "line 1\nline 2" }]);
  });

  it("round-trips CSV through Markdown", async () => {
    const csv = 'id,name,price\n1,"Widget, large",12.50\n2,Gadget,3';
    const md = (await out({ data: csv })).markdown;
    expect((await out({ data: md })).csv).toBe(csv);
  });

  it("handles JSON objects with different keys and nested values", async () => {
    const o = await out({ data: '[{"a":1,"b":{"x":1}},{"c":null,"a":2}]' });
    expect(o.columns).toBe(3);
    expect(o.markdown.split("\n")[0]).toMatch(/^\| +a \| b +\| c +\|$/);
    expect(o.markdown).toContain('{"x":1}');
  });

  it("supports no header, fixed alignment, no padding and ragged rows", async () => {
    const o = await out({ data: "a,b\nc", header: false, align: "center", pad: false });
    expect(o.markdown).toBe("| Column 1 | Column 2 |\n| :-: | :-: |\n| a | b |\n| c |  |");
    expect(o.warnings.join()).toMatch(/different numbers of cells/);
  });

  it("explains invalid JSON and Markdown without a separator row", async () => {
    const r = await run({ data: "[{oops}]" });
    expect(r.ok).toBe(false);
    const m = await run({ data: "| a | b |", from: "markdown" });
    expect(m.ok).toBe(false);
  });
});
