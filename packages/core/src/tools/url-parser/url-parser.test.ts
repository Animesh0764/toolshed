import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool, { punycodeDecode } from "./index";

type Out = {
  href: string;
  password: string;
  hostname: string;
  port: string;
  params: { key: string; value: string }[];
  warnings: string[];
  withoutTracking: string;
  pathSegments: string[];
};
const run = (url: string) => runTool(tool, { url }, createFixedContext());
const out = async (url: string) => {
  const r = await run(url);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("url-parser", () => {
  it("rejects empty and invalid input with a hint", async () => {
    for (const u of ["", "http://exa mple.com:99999"]) {
      const r = await run(u);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("decodes RFC 3492 sample strings", () => {
    // RFC 3492 §7.1 (A) Arabic (Egyptian) and (L) Japanese mixed sample.
    expect(punycodeDecode("egbpdaj6bu4bxfgehfvwxn")).toBe("ليهمابتكلموشعربي؟");
    expect(punycodeDecode("3B-ww4c5e180e575a65lsy2b")).toBe("3年B組金八先生");
    expect(punycodeDecode("bcher-kva")).toBe("bücher");
  });

  it("assumes https when the scheme is missing", async () => {
    const o = await out("example.com/a");
    expect(o.href).toBe("https://example.com/a");
    expect(o.warnings[0]).toMatch(/No scheme/);
  });

  it("masks passwords everywhere and warns about credentials", async () => {
    const o = await out("https://admin:hunter2@db.example.com/");
    expect(o.password).toBe("•••••••");
    expect(o.href).not.toContain("hunter2");
    expect(o.withoutTracking).not.toContain("hunter2");
    expect(o.warnings.join()).toMatch(/credentials/);
  });

  it("keeps repeated keys and keys without values", async () => {
    const o = await out("https://x.dev/?tag=a&tag=b&flag");
    expect(o.params).toEqual([
      { key: "tag", value: "a", raw: "tag=a" },
      { key: "tag", value: "b", raw: "tag=b" },
      { key: "flag", value: "", raw: "flag" },
    ]);
    expect(o.warnings.join()).toMatch(/Repeated parameter: tag/);
  });

  it("drops the query entirely when only tracking params were present", async () => {
    expect((await out("https://x.dev/p?utm_source=a&gclid=b")).withoutTracking).toBe("https://x.dev/p");
  });

  it("survives malformed percent-encoding", async () => {
    const o = await out("https://x.dev/a%zz?q=%E0%A4");
    expect(o.pathSegments).toEqual(["a%zz"]);
    expect(o.params[0]?.value).toBe("%E0%A4");
  });

  it("flags double encoding", async () => {
    expect((await out("https://x.dev/?q=a%2520b")).warnings.join()).toMatch(/double-encoded/);
  });
});
