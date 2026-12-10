import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type C = {
  name: string;
  value: string;
  expires: string;
  warnings: string[];
  attributes: { attribute: string; meaning: string }[];
};
type Out = { kind: string; cookies: C[]; warnings: string[] };
const out = async (header: string) => {
  const r = await runTool(tool, { header }, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const first = async (header: string) => (await out(header)).cookies[0] as C;

describe("cookie-parser", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { header: " " }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("lets Max-Age override Expires and treats 0 as delete", async () => {
    expect((await first("a=1; Expires=Wed, 01 Jan 2031 00:00:00 GMT; Max-Age=60; Secure; SameSite=Lax")).expires).toBe(
      "2026-12-10T00:01:00.000Z",
    );
    expect((await first("a=; Max-Age=0; Secure; SameSite=Lax")).expires).toBe("deleted now");
    expect((await first("a=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; SameSite=Lax")).expires).toMatch(/^deleted now/);
  });

  it("caps lifetimes at 400 days", async () => {
    const c = await first("a=1; Max-Age=999999999; Secure; SameSite=Lax");
    expect(c.expires).toBe("2028-01-14T00:00:00.000Z");
    expect(c.warnings.join()).toMatch(/400 days/);
  });

  it("enforces __Host- rules", async () => {
    expect((await first("__Host-a=1; Secure; Path=/; Domain=example.com; SameSite=Lax")).warnings.join()).toMatch(/__Host-/);
    expect((await first("__Host-a=1; Secure; Path=/; SameSite=Lax")).warnings).toEqual([]);
  });

  it("strips quotes around values and flags unencoded spaces", async () => {
    expect((await first('a="xyz"; Secure; SameSite=Lax')).value).toBe("xyz");
    expect((await first("a=x y; Secure; SameSite=Lax")).warnings.join()).toMatch(/URL-encode/);
  });

  it("parses several Set-Cookie lines", async () => {
    const o = await out("Set-Cookie: a=1; Secure; SameSite=Lax\nSet-Cookie: b=2; Secure; SameSite=Strict");
    expect(o.cookies.map((c) => c.name)).toEqual(["a", "b"]);
  });

  it("detects a bare cookie header and duplicate names", async () => {
    const o = await out("a=1; b=2; a=3");
    expect(o.kind).toBe("cookie");
    expect(o.warnings.join()).toMatch(/Sent more than once: a/);
  });

  it("flags unknown attributes", async () => {
    expect((await first("a=1; Secure; SameSite=Lax; Foo=bar")).warnings.join()).toMatch(/Unknown attribute "Foo"/);
  });
});
