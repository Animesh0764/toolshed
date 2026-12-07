import { describe, expect, it } from "vitest";
import { createContext, createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  summary: string;
  result: string;
  details: { kind: string; version: number | null; timestamp: string | null; notes: string[] } | null;
};
const run = (input: Record<string, unknown>, ctx = createFixedContext()) => runTool(tool, input, ctx);
const out = async (input: Record<string, unknown>, ctx = createFixedContext()) => {
  const r = await run(input, ctx);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("uuid-generator", () => {
  it("RFC 9562 Appendix A example values decode to 2022-02-22T19:22:22Z", async () => {
    // https://www.rfc-editor.org/rfc/rfc9562#appendix-A
    for (const [id, v] of [
      ["C232AB00-9414-11EC-B3C8-9F6BDECED846", 1],
      ["1EC9414C-232A-6B00-B3C8-9F6BDECED846", 6],
      ["017F22E2-79B0-7CC3-98C4-DC0C0C07398F", 7],
    ] as const) {
      const d = (await out({ value: id })).details;
      expect([d?.version, d?.timestamp]).toEqual([v, "2022-02-22T19:22:22.000Z"]);
    }
    expect((await out({ value: "919108f7-52d1-4320-9bac-f847db4148a8" })).details?.version).toBe(4);
  });

  it("generates valid, unique v4 with real randomness", async () => {
    const ids = (await out({ kind: "v4", count: 1000 }, createContext())).result.split("\n");
    expect(new Set(ids).size).toBe(1000);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("v7 and ULID batches are sorted and decode back to the clock", async () => {
    for (const version of ["v7", "ulid"]) {
      const ids = (
        await out({ kind: version, count: 1000 }, createContext({ now: () => new Date("2026-12-10T00:00:00Z") }))
      ).result.split("\n");
      expect([...ids].sort()).toEqual(ids);
      expect(new Set(ids).size).toBe(1000);
      expect((await out({ value: ids[999] as string })).details?.timestamp).toBe("2026-12-10T00:00:00.000Z");
    }
  });

  it("formats: uppercase, no hyphens, braces and URNs accepted", async () => {
    const id = (await out({ kind: "v4", count: 1, uppercase: true, hyphens: false })).result;
    expect(id).toMatch(/^[0-9A-F]{32}$/);
    expect((await out({ value: `{${id}}` })).details?.version).toBe(4);
    expect((await out({ value: "urn:uuid:00000000-0000-0000-0000-000000000000" })).details?.kind).toBe("Nil UUID");
    expect((await out({ value: "ffffffff-ffff-ffff-ffff-ffffffffffff" })).details?.kind).toBe("Max UUID");
  });

  it("rejects garbage", async () => {
    for (const value of ["not-a-uuid", "8ZZZZZZZZZZZZZZZZZZZZZZZZZ", "1234"]) expect((await run({ value })).ok).toBe(false);
  });
});
