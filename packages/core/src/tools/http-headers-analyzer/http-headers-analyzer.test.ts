import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type F = { header: string; status: string; note: string };
const out = async (headers: string) => {
  const r = await runTool(tool, { headers }, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { findings: F[]; warnings: string[] };
};
const find = (fs: F[], h: string) => fs.filter((f) => f.header.startsWith(h));

describe("http-headers-analyzer", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { headers: "" }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("CSP weaknesses", async () => {
    const weak = await out(
      "content-type: text/html\ncontent-security-policy: default-src 'self'; script-src 'self' 'unsafe-inline' https:",
    );
    expect(find(weak.findings, "Content-Security-Policy")[0]?.note).toMatch(/unsafe-inline.*any host.*object-src.*base-uri/s);
    const nonce = await out(
      "content-type: text/html\ncontent-security-policy: default-src 'none'; script-src 'nonce-abc' 'unsafe-inline'; base-uri 'none'",
    );
    expect(find(nonce.findings, "Content-Security-Policy")[0]?.status).toBe("good");
    const ro = await out("content-type: text/html\ncontent-security-policy-report-only: default-src 'self'");
    expect(find(ro.findings, "Content-Security-Policy")[0]?.note).toMatch(/nothing is blocked/);
  });

  it("cookie rules", async () => {
    const o = await out(
      "set-cookie: sid=1; Path=/\nset-cookie: a=1; Secure; SameSite=None; HttpOnly\nset-cookie: b=1; SameSite=None\nset-cookie: __Host-x=1; Secure; Path=/app",
    );
    const c = find(o.findings, "Set-Cookie");
    expect(c.map((x) => x.status)).toEqual(["warn", "good", "bad", "bad"]);
  });

  it("CORS and caching combinations", async () => {
    const o = await out(
      "access-control-allow-origin: *\naccess-control-allow-credentials: true\ncache-control: no-cache, max-age=60\nvary: *",
    );
    expect(find(o.findings, "Access-Control").map((x) => x.status)).toEqual(["bad"]);
    expect(o.findings.some((f) => /overrides max-age/.test(f.note))).toBe(true);
    expect(o.findings.some((f) => /uncacheable/.test(f.note))).toBe(true);
  });

  it("charset warning and multi-line status", async () => {
    const o = await out("HTTP/1.1 301 Moved\nLocation: /x\nHTTP/2 200\ncontent-type: text/plain");
    expect(o.warnings.join()).toMatch(/charset/);
  });
});
