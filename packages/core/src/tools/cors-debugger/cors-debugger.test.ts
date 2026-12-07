import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { valid: boolean; preflightRequired: boolean; steps: string[]; reasons: string[]; warnings: string[] };
const base = {
  origin: "https://app.example.com",
  response: "HTTP/1.1 200\naccess-control-allow-origin: https://app.example.com\nvary: Origin",
};
const out = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, { ...base, ...input }, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("cors-debugger", () => {
  it("rejects a bad origin with a hint", async () => {
    const r = await runTool(tool, { ...base, origin: "app.example.com/path" }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("preflight rules", async () => {
    expect((await out({ method: "POST", requestHeaders: "Content-Type: text/plain;charset=UTF-8" })).preflightRequired).toBe(
      false,
    );
    expect((await out({ method: "POST", requestHeaders: "Content-Type: application/json" })).preflightRequired).toBe(true);
    expect((await out({ method: "PUT" })).preflightRequired).toBe(true);
    expect((await out({ requestHeaders: "X-Request-Id: 1" })).preflightRequired).toBe(true);
    expect((await out({ requestHeaders: "Range: bytes=0-99" })).preflightRequired).toBe(false);
  });

  it("a complete, correct preflight passes", async () => {
    const o = await out({
      method: "DELETE",
      credentials: true,
      requestHeaders: "Authorization: Bearer x",
      preflightResponse:
        "HTTP/1.1 204\nAccess-Control-Allow-Origin: https://app.example.com\nAccess-Control-Allow-Credentials: true\nAccess-Control-Allow-Methods: DELETE\nAccess-Control-Allow-Headers: Authorization\nAccess-Control-Max-Age: 600",
      response:
        "HTTP/1.1 200\nAccess-Control-Allow-Origin: https://app.example.com\nAccess-Control-Allow-Credentials: true\nVary: Origin",
    });
    expect(o.valid).toBe(true);
    expect(o.steps.join()).toMatch(/600 s/);
  });

  it("origin mismatches", async () => {
    for (const [acao, re] of [
      ["https://app.example.com/", /trailing slash|scheme/],
      ["https://a.example.com, https://app.example.com", /several values/],
      ["http://app.example.com", /Scheme, host and port/],
    ] as const) {
      const o = await out({ response: `access-control-allow-origin: ${acao}` });
      expect(o.valid, acao).toBe(false);
      expect(o.reasons[0]).toMatch(re);
    }
  });

  it("preflight failures: status, methods with credentials wildcard, missing headers", async () => {
    const o = await out({
      method: "PATCH",
      credentials: true,
      preflightResponse: "HTTP/1.1 401\naccess-control-allow-origin: https://app.example.com\naccess-control-allow-methods: *",
    });
    expect(o.reasons.join("\n")).toMatch(/returned 401/);
    expect(o.reasons.join("\n")).toMatch(/doesn't count for credentialed/);
    expect(o.reasons.join("\n")).toMatch(/Allow-Credentials: true/);
  });

  it("exposed headers and error responses", async () => {
    const o = await out({
      readHeaders: ["X-Request-Id", "Content-Type"],
      response: "HTTP/1.1 500\naccess-control-allow-origin: *",
    });
    expect(o.reasons).toHaveLength(1);
    expect(o.reasons[0]).toMatch(/X-Request-Id/);
    expect(o.warnings.join()).toMatch(/500/);
  });
});
