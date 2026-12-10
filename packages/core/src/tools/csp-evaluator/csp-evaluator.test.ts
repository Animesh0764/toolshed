import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { evaluate, parseCsp } from "./csp";
import tool from "./index";
import { VECTORS } from "./vectors";

const ids = (raw: string) => {
  const p = parseCsp(raw);
  return evaluate(p.policy, { duplicates: p.duplicates, source: p.source }).map((f) => f.id);
};

describe("csp-evaluator", () => {
  it("rejects empty input with a hint", async () => {
    for (const policy of ["", " ; ; "]) {
      const r = await runTool(tool, { policy }, createFixedContext());
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  for (const v of VECTORS)
    it(v.name, () => {
      const found = ids(v.policy);
      for (const i of v.mustInclude) expect(found).toContain(i);
      for (const i of v.mustExclude) expect(found).not.toContain(i);
    });

  it("reads header lines and meta tags, and flags meta-only limits", () => {
    expect(parseCsp("Content-Security-Policy-Report-Only: default-src 'self'").reportOnly).toBe(true);
    const meta = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; frame-ancestors 'none'">`;
    expect(parseCsp(meta).source).toBe("meta");
    expect(ids(meta)).toContain("meta-ignored");
  });

  it("flags unquoted keywords, unknown and deprecated directives", () => {
    const found = ids("script-src self; scirpt-src 'none'; block-all-mixed-content");
    expect(found).toEqual(expect.arrayContaining(["unquoted-keyword", "unknown-directive", "deprecated"]));
  });

  it("flags wildcards and short nonces", () => {
    expect(ids("script-src https: data:")).toContain("wildcard");
    expect(ids("script-src 'nonce-abc'")).toContain("short-nonce");
  });

  it("falls back to default-src for scripts", () => {
    expect(ids("default-src * 'unsafe-inline'")).toEqual(expect.arrayContaining(["wildcard", "unsafe-inline"]));
  });
});
