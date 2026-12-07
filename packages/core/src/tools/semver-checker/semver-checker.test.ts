import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  meaning: string;
  normalized: string;
  results: { version: string; satisfies: boolean; note: string }[];
  maxSatisfying: string | null;
  warnings: string[];
};
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("semver-checker", () => {
  it("rejects empty and invalid ranges with hints", async () => {
    for (const range of ["", ">>1"]) {
      const r = await run({ range });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("node-semver documentation examples", async () => {
    const cases: [string, string, boolean][] = [
      ["~1.2.3", "1.2.9", true],
      ["~1.2.3", "1.3.0", false],
      ["^0.2.3", "0.2.9", true],
      ["^0.2.3", "0.3.0", false],
      ["^0.0.3", "0.0.4", false],
      ["1.2.3 - 2.3.4", "2.3.4", true],
      ["1.x || >=2.5.0 || 5.0.0 - 7.2.3", "1.2.3", true],
      [">1.2.3-alpha.3", "1.2.3-alpha.7", true],
      [">1.2.3-alpha.3", "3.4.5-alpha.9", false],
    ];
    for (const [range, version, ok] of cases)
      expect((await out({ range, versions: [version] })).results[0]?.satisfies, `${version} in ${range}`).toBe(ok);
  });

  it("explains failures and invalid versions", async () => {
    const o = await out({ range: "~1.2.0", versions: ["1.1.9", "1.3.0", "v1.2"] });
    expect(o.results.map((r) => r.note)).toEqual([
      "older than the range allows",
      "newer than the range allows",
      "not a valid version (did you mean 1.2.0?)",
    ]);
    expect(o.maxSatisfying).toBeNull();
  });

  it("include prerelease", async () => {
    expect((await out({ range: "^1.2.3", versions: ["1.10.0-beta.1"], includePrerelease: true })).results[0]?.satisfies).toBe(
      true,
    );
  });
});
