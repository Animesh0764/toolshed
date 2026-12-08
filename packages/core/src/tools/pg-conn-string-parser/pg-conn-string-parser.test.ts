import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  summary: string;
  parts: { part: string; value: string; meaning: string }[];
  formats: { format: string; value: string }[];
  warnings: string[];
};
const run = (connection: string, showPassword = false) => runTool(tool, { connection, showPassword }, createFixedContext());
const out = async (connection: string, showPassword = false) => {
  const r = await run(connection, showPassword);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("pg-conn-string-parser", () => {
  it("rejects empty input and other engines with hints", async () => {
    for (const c of ["", "mysql://u@h/db"]) {
      const r = await run(c);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("masks the password everywhere unless asked", async () => {
    const masked = await out("postgresql://app:hunter2@db/app");
    expect(JSON.stringify(masked)).not.toContain("hunter2");
    const shown = await out("postgresql://app:hunter2@db/app", true);
    expect(shown.formats[0]?.value).toBe("postgresql://app:hunter2@db/app");
  });

  it("warns about missing TLS on remote hosts but not on localhost", async () => {
    expect((await out("postgresql://app@db.example.com/app")).warnings.join()).toMatch(/No TLS is enforced/);
    expect((await out("postgresql://app@db.example.com/app?sslmode=require")).warnings.join()).not.toMatch(/No TLS/);
    expect((await out("postgresql://app@localhost/app")).warnings).toEqual([]);
  });

  it("flags ORM-only and unknown parameters and bad sslmodes", async () => {
    const o = await out("postgresql://u@localhost/db?schema=app&foo=1&sslmode=strict");
    expect(o.warnings.join(" ")).toMatch(/Prisma reads schema=/);
    expect(o.warnings.join(" ")).toMatch(/"foo" isn't a libpq parameter/);
    expect(o.warnings.join(" ")).toMatch(/sslmode=strict isn't valid/);
  });

  it("explains defaults and multi-host lists", async () => {
    const o = await out("postgresql://u@h1,h2:5433");
    expect(o.parts.find((p) => p.part === "database")?.meaning).toMatch(/defaults to the user name/);
    expect(o.warnings.join()).toMatch(/target_session_attrs/);
    expect(o.formats[1]?.value).toBe("host=h1,h2 port=5432,5433 user=u");
  });
});
