import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { minify, pretty, tokenize } from "./format";
import tool from "./index";

type Out = { valid: boolean; output: string; error: { line: number; column: number } | null };
const out = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, input, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("xml-formatter", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { xml: " " }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("keeps > inside attribute values, comments and CDATA intact", () => {
    const x = '<a t="x>y"><!-- a <b> --><![CDATA[ <raw> & ]]></a>';
    expect(tokenize(x).map((t) => t.kind)).toEqual(["open", "other", "other", "close"]);
    expect(pretty(x, "  ")).toBe('<a t="x>y">\n  <!-- a <b> -->\n  <![CDATA[ <raw> & ]]>\n</a>');
  });

  it("tidies whitespace between attributes but not inside values", () => {
    expect(pretty("<a   x=\"1  2\"\n   y='3'  />", "  ")).toBe("<a x=\"1  2\" y='3'/>");
  });

  it("handles DOCTYPE with an internal subset", () => {
    const x = '<!DOCTYPE note [<!ENTITY w "World">]><note>&w;</note>';
    expect(pretty(x, "  ")).toBe('<!DOCTYPE note [<!ENTITY w "World">]>\n<note>&w;</note>');
  });

  it("minifies and optionally drops comments", () => {
    const x = "<a>\n  <!-- c -->\n  <b>  hello   world </b>\n</a>";
    expect(minify(x, true)).toBe("<a><!-- c --><b>hello world</b></a>");
    expect(minify(x, false)).toBe("<a><b>hello world</b></a>");
  });

  it("format is idempotent", async () => {
    const x = '<r><a x="1"><b>t</b><c/></a><!-- k --></r>';
    const once = pretty(x, "  ");
    expect(pretty(once, "  ")).toBe(once);
  });

  it("reports errors with line and column", async () => {
    const o = await out({ xml: '<a>\n<b x="1" x="2"/></a>' });
    expect(o.valid).toBe(false);
    expect(o.error?.line).toBe(2);
  });

  it("keeps JSON values as strings", async () => {
    const o = await out({ xml: "<r><zip>007</zip><zip>560001</zip></r>", mode: "json" });
    expect(JSON.parse(o.output)).toEqual({ r: { zip: ["007", "560001"] } });
  });

  it("uses tabs when asked", async () => {
    expect((await out({ xml: "<a><b>1</b></a>", indent: "tab" })).output).toBe("<a>\n\t<b>1</b>\n</a>");
  });
});
