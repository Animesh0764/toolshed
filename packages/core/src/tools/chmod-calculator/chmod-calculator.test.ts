import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { octal: string; symbolic: string; chmod: string; umask: string; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (mode: string, path?: string) => {
  const r = await run({ mode, ...(path ? { path } : {}) });
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("chmod-calculator", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ mode: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("round-trips every one of the 4096 modes: octal → symbolic → octal → chmod → octal", async () => {
    for (let m = 0; m < 0o10000; m++) {
      const o = await out(m.toString(8).padStart(4, "0"));
      const back = await out(o.symbolic);
      const viaChmod = await out(o.chmod);
      if (back.octal !== o.octal || viaChmod.octal !== o.octal)
        throw new Error(`${m.toString(8)}: ${o.symbolic} ${back.octal} ${o.chmod} ${viaChmod.octal}`);
    }
  });

  it("matches GNU ls notation for special bits", async () => {
    expect((await out("4755")).symbolic).toBe("rwsr-xr-x");
    expect((await out("4644")).symbolic).toBe("rwSr--r--");
    expect((await out("2775")).symbolic).toBe("rwxrwsr-x");
    expect((await out("1777")).symbolic).toBe("rwxrwxrwt");
    expect((await out("1776")).symbolic).toBe("rwxrwxrwT");
  });

  it("chmod symbolic clauses", async () => {
    expect((await out("u=rwx,go=rx")).octal).toBe("755");
    expect((await out("a+x")).octal).toBe("111");
    expect((await out("ug=rw,o=")).octal).toBe("660");
    expect((await out("u=rwx,g=rx,o=rx,o-x")).octal).toBe("754");
  });

  it("umask for files and directories", async () => {
    expect((await out("644")).umask).toBe("022");
    expect((await out("755")).umask).toBe("022");
    expect((await out("600")).umask).toBe("066");
  });

  it("warnings", async () => {
    expect((await out("777")).warnings.join()).toMatch(/777 grants everyone/);
    expect((await out("666")).warnings.join()).toMatch(/World-writable/);
    expect((await out("640", "server.key")).warnings.join()).toMatch(/private keys/);
    expect((await out("600", "server.key")).warnings).toEqual([]);
  });

  it("rejects nonsense", async () => {
    for (const mode of ["789", "rwxrwx", "u=q", "12"]) expect((await run({ mode })).ok, mode).toBe(false);
  });
});
