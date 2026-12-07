import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createContext, createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool, { encodeSalt } from "./index";
import { VECTORS } from "./vectors";

type Out = { valid: boolean | null; hash: string; details: { cost: number; salt: string }; warnings: string[] };
const run = (input: Record<string, unknown>, ctx = createFixedContext()) => runTool(tool, input, ctx);
const out = async (input: Record<string, unknown>, ctx = createFixedContext()) => {
  const r = await run(input, ctx);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const hasHtpasswd = spawnSync("htpasswd", ["-h"]).status !== null;

describe("bcrypt", () => {
  for (const v of VECTORS)
    it(`Openwall vector ${JSON.stringify(v.password)}`, async () => {
      expect((await out({ password: v.password, hash: v.hash })).valid).toBe(true);
      expect((await out({ password: `${v.password}x`, hash: v.hash })).valid).toBe(false);
    });

  it("salt encoding: 22 chars, last one in [.Oeu] (only 2 meaningful bits)", () => {
    for (let k = 0; k < 50; k++) {
      const s = encodeSalt(crypto.getRandomValues(new Uint8Array(16)));
      expect(s).toMatch(/^[./A-Za-z0-9]{21}[.Oeu]$/);
    }
  });

  it.skipIf(!hasHtpasswd)(
    "hashes verify with Apache htpasswd (independent implementation), $2b$ and $2y$",
    { timeout: 30_000 },
    async () => {
      for (const version of ["2b", "2y"]) {
        const o = await out({ password: "pässwörd 🔑", cost: 5, prefix: version }, createContext());
        const dir = mkdtempSync(join(tmpdir(), "bc-"));
        writeFileSync(join(dir, "ht"), `u:${o.hash.replace(/^\$2b\$/, "$2y$")}\n`);
        expect(spawnSync("htpasswd", ["-vb", join(dir, "ht"), "u", "pässwörd 🔑"]).status).toBe(0);
        expect(spawnSync("htpasswd", ["-vb", join(dir, "ht"), "u", "wrong"]).status).not.toBe(0);
      }
    },
  );

  it("deterministic salt under the fixed context, random otherwise", async () => {
    const a = await out({ password: "x", cost: 4 });
    expect((await out({ password: "x", cost: 4 })).hash).toBe(a.hash);
    expect((await out({ password: "x", cost: 4 }, createContext())).hash).not.toBe(
      (await out({ password: "x", cost: 4 }, createContext())).hash,
    );
  });

  it("warns at 72 bytes and on low cost", async () => {
    const o = await out({ password: "é".repeat(40), cost: 4 });
    expect(o.warnings.join()).toMatch(/80 bytes/);
    expect(o.warnings.join()).toMatch(/Cost 4 is low/);
  });

  it("rejects malformed hashes and costs above 14 without echoing the password", async () => {
    for (const hash of ["$2b$10$short", "$1$abc$def", "$2b$15$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW"]) {
      const r = await run({ password: "SECRET-SENTINEL", hash });
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toContain("SECRET-SENTINEL");
    }
  });
});
