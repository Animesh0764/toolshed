import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { header: string; username: string; password: string; warnings: string[]; summary: string };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("basic-auth-header", () => {
  it("rejects empty, Bearer and invalid input with a hint", async () => {
    for (const input of [
      { mode: "build" },
      { mode: "decode", header: "" },
      { mode: "decode", header: "Authorization: Bearer abc.def.ghi" },
      { mode: "decode", header: "Basic !!!" },
      { mode: "build", username: "a:b", password: "c" },
    ]) {
      const r = await run(input);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("encodes UTF-8 credentials as RFC 7617 §2.1 shows", async () => {
    // RFC 7617 §2.1: user "test", password "123£" with charset UTF-8.
    const o = await out({ mode: "build", username: "test", password: "123£" });
    expect(o.header).toBe("Basic dGVzdDoxMjPCow==");
  });

  it("keeps colons in the password", async () => {
    const o = await out({ mode: "decode", header: "Basic dTpwOnc6eA==" });
    expect(o).toMatchObject({ username: "u", password: "p:w:x" });
  });

  it("warns about missing padding and missing colon", async () => {
    const o = await out({ mode: "decode", header: "dG9rZW4" });
    expect(o.username).toBe("token");
    expect(o.warnings.join()).toMatch(/padding/);
    expect(o.warnings.join()).toMatch(/no colon/);
  });

  it("never puts the password in the summary", async () => {
    const o = await out({ mode: "build", username: "u", password: "supersecret" });
    expect(o.summary).not.toContain("supersecret");
  });

  it("round-trips any username without a colon", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string().filter((s) => !s.includes(":")),
        fc.string(),
        async (u, p) => {
          if (!u && !p) return;
          const built = await out({ mode: "build", username: u, password: p });
          const back = await out({ mode: "decode", header: built.header });
          expect(back).toMatchObject({ username: u, password: p });
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe("basic-auth-header auto mode", () => {
  it("decodes when only a header is given", async () => {
    const r = await runTool(tool, { header: "Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==" }, createFixedContext());
    expect(r.ok && (r.output as { username: string }).username).toBe("Aladdin");
  });
});

import { VECTORS } from "./vectors";

describe("basic-auth-header RFC vectors", () => {
  for (const v of VECTORS) {
    it(v.name, async () => {
      const built = await runTool(tool, { mode: "build", username: v.username, password: v.password }, createFixedContext());
      expect(built.ok && (built.output as { header: string }).header).toBe(v.header);
      const back = await runTool(tool, { mode: "decode", header: v.header }, createFixedContext());
      expect(back.ok && (back.output as { password: string }).password).toBe(v.password);
    });
  }
});
