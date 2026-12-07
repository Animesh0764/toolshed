import { STATUS_CODES } from "node:http";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { STATUS } from "./data";
import tool from "./index";

const run = (query: string) => runTool(tool, { query }, createFixedContext());

describe("http-status", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run("");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("covers every code Node knows, with no duplicates", () => {
    const ours = new Set(STATUS.map((r) => r[0]));
    expect(ours.size).toBe(STATUS.length);
    const missing = Object.keys(STATUS_CODES)
      .map(Number)
      .filter((c) => !ours.has(c) && c !== 306 && c !== 509);
    expect(missing).toEqual([]);
  });

  it("registered reason phrases match RFC 9110 names (Node lags on some renames)", () => {
    const renamed: Record<number, string> = {
      413: "Payload Too Large",
      422: "Unprocessable Entity",
      416: "Range Not Satisfiable",
      418: "I'm a Teapot" /* RFC 2324: "I'm a teapot" */,
    };
    for (const [code, name, spec] of STATUS) {
      if (spec.startsWith("unofficial") || !STATUS_CODES[code]) continue;
      const node = STATUS_CODES[code] as string;
      if (node === name || renamed[code] === node) continue;
      expect.soft(`${code} ${name}`).toBe(`${code} ${node}`);
    }
  });

  it("unknown but valid-range codes fall back to their class", async () => {
    const r = await run("299");
    expect(r.ok && (r.output as { summary: string }).summary).toMatch(/generic 2xx/);
    expect((await run("600")).ok).toBe(false);
    expect((await run("zzzz")).ok).toBe(false);
  });

  it("search ranks name matches first", async () => {
    const r = await run("gateway");
    expect(r.ok && (r.output as { matches: { code: number }[] }).matches.slice(0, 2).map((m) => m.code)).toEqual([502, 504]);
  });

  it("204 snippets send no body", async () => {
    const r = await run("204");
    expect(r.ok && (r.output as { detail: { snippets: { express: string } } }).detail.snippets.express).toBe(
      "res.sendStatus(204);",
    );
  });
});
