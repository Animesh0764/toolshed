import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { engine: string; hosts: string[]; formats: { format: string; value: string }[]; warnings: string[] };
const run = (connection: string, showPassword = true) => runTool(tool, { connection, showPassword }, createFixedContext());
const out = async (connection: string, showPassword = true) => {
  const r = await run(connection, showPassword);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const fmt = (o: Out, name: string) => o.formats.find((f) => f.format.startsWith(name))?.value;

describe("dsn-converter", () => {
  it("rejects empty and unknown input with a hint", async () => {
    for (const c of ["", "oracle://x"]) {
      const r = await run(c);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("round-trips MySQL between URL, Go DSN and JDBC", async () => {
    const url = "mysql://app:p%40ss@db:3306/shop?charset=utf8mb4";
    const o = await out(url);
    expect(fmt(o, "Go")).toBe("app:p@ss@tcp(db:3306)/shop?charset=utf8mb4");
    expect(fmt(await out(fmt(o, "Go") as string), "URL")).toBe(url);
    expect(fmt(await out(fmt(o, "JDBC") as string), "URL")).toBe(url);
  });

  it("masks passwords by default", async () => {
    const o = await out("mysql://app:topsecret@db/shop", false);
    expect(JSON.stringify(o)).not.toContain("topsecret");
  });

  it("handles Redis URLs", async () => {
    const o = await out("redis://localhost:6379/0");
    expect(fmt(o, "CLI")).toBe("redis-cli -h localhost -p 6379");
    expect((await out("redis://cache.example.com")).warnings.join()).toMatch(/rediss/);
    expect((await out("redis://localhost/cache")).warnings.join()).toMatch(/numbered/);
  });

  it("handles MongoDB replica sets and SRV rules", async () => {
    const o = await out("mongodb://u:p@m1:27017,m2:27017/app?replicaSet=rs0&authSource=admin");
    expect(o.hosts).toEqual(["m1:27017", "m2:27017"]);
    expect(o.warnings).toEqual([]);
    expect((await out("mongodb+srv://u:p@c.example.net:27017/app")).warnings.join()).toMatch(/can't include a port/);
  });

  it("reads PostgreSQL too", async () => {
    const o = await out("host=db dbname=app user=u");
    expect(o.engine).toBe("PostgreSQL");
    expect(fmt(o, "URL")).toBe("postgresql://u@db/app");
  });
});
