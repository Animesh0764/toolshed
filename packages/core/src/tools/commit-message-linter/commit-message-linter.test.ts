import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  valid: boolean;
  bump: string;
  breaking: boolean;
  reasons: string[];
  warnings: string[];
  footers: { token: string; value: string }[];
  body: string;
};
const out = async (message: string, extra: Record<string, unknown> = {}) => {
  const r = await runTool(tool, { message, ...extra }, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("commit-message-linter", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { message: "# only a comment\n" }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  // Examples from the Conventional Commits 1.0.0 specification.
  it.each([
    [
      "feat: allow provided config object to extend other configs\n\nBREAKING CHANGE: `extends` key in config file is now used for extending other config files",
      "major",
    ],
    ["feat!: send an email to the customer when a product is shipped", "major"],
    ["feat(api)!: send an email to the customer when a product is shipped", "major"],
    ["docs: correct spelling of CHANGELOG", "none"],
    ["feat(lang): add Polish language", "minor"],
    [
      "fix: prevent racing of requests\n\nIntroduce a request id and a reference to latest request. Dismiss\nincoming responses other than from latest request.\n\nReviewed-by: Z\nRefs: #123",
      "patch",
    ],
  ])("spec example → %s", async (msg, bump) => {
    const o = await out(msg);
    expect(o.valid, o.reasons.join()).toBe(true);
    expect(o.bump).toBe(bump);
  });

  it("parses multi-line footer values and keeps the body separate", async () => {
    const o = await out("fix: x\n\nBody line.\n\nBREAKING CHANGE: first\n  continued\nRefs: #1");
    expect(o.body).toBe("Body line.");
    expect(o.footers[0]).toEqual({ token: "BREAKING CHANGE", value: "first\n  continued" });
  });

  it("reports the usual mistakes", async () => {
    const o = await out("Feat(API): Added a thing.\nno blank line");
    expect(o.valid).toBe(false);
    expect(o.reasons.join(" ")).toMatch(/lowercase/);
    expect(o.reasons.join(" ")).toMatch(/period/);
    expect(o.reasons.join(" ")).toMatch(/blank line/);
    expect(o.warnings.join(" ")).toMatch(/imperative/);
  });

  it("flags unknown types, missing space and long headers", async () => {
    expect((await out("feature: x")).reasons.join()).toMatch(/isn't one of/);
    expect((await out("fix:x")).reasons.join()).toMatch(/space after the colon/);
    expect((await out(`fix: ${"x".repeat(80)}`)).reasons.join()).toMatch(/max 72/);
    expect((await out(`fix: ${"x".repeat(80)}`, { maxHeader: 100 })).valid).toBe(true);
  });

  it("accepts custom types", async () => {
    expect((await out("hotfix: patch prod", { types: "hotfix, feat" })).valid).toBe(true);
  });

  it("warns when a breaking change is only mentioned in the body", async () => {
    const o = await out("feat: x\n\nThis is a breaking change for old clients.");
    expect(o.breaking).toBe(false);
    expect(o.warnings.join()).toMatch(/tools only see/);
  });
});
