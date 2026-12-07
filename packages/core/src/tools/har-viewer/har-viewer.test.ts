import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { SAMPLE_HAR } from "./sample";

type Out = {
  totals: { requests: number; failed: number };
  requests: { status: number; type: string }[];
  byDomain: { domain: string; requests: number }[];
  warnings: string[];
};
const run = (har: string, filter = "") => runTool(tool, { har, filter }, createFixedContext());
const out = async (har: string, filter = "") => {
  const r = await run(har, filter);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("har-viewer", () => {
  it("rejects empty, non-JSON and non-HAR input with hints", async () => {
    for (const bad of ["", "{nope", '{"log":{}}']) {
      const r = await run(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("never echoes the HAR in errors", async () => {
    const r = await run('{"log":{"entries":"Bearer SECRET123"}}');
    expect(JSON.stringify(r)).not.toContain("SECRET123");
  });

  it("groups by domain and type, sorted by size", async () => {
    const o = await out(SAMPLE_HAR);
    expect(o.byDomain.map((d) => d.domain)).toEqual(["cdn.example.net", "www.example.com", "api.example.com"]);
    expect(o.requests.map((r) => r.type)).toEqual(["document", "script", "image", "json", "json"]);
    expect(o.totals).toMatchObject({ requests: 5, failed: 1 });
  });

  it("flags credentials, token URLs and bodies", async () => {
    const o = await out(SAMPLE_HAR);
    expect(o.warnings[0]).toMatch(/authorization/);
    const har = JSON.parse(SAMPLE_HAR);
    har.log.entries[0].request.url = "https://www.example.com/cb?code=abc&state=1";
    har.log.entries[0].response.headers.push({ name: "Set-Cookie", value: "sid=1" });
    const t = await out(JSON.stringify(har));
    expect(t.warnings.join("\n")).toMatch(/set-cookie/);
    expect(t.warnings.join("\n")).toMatch(/1 URL carry/);
  });

  it("tolerates missing fields and status 0 (blocked)", async () => {
    const o = await out(
      JSON.stringify({
        log: {
          entries: [
            { request: { url: "not a url" } },
            { request: { method: "GET", url: "https://x.test/" }, response: { status: 0 } },
          ],
        },
      }),
    );
    expect(o.totals).toMatchObject({ requests: 2, failed: 2 });
    expect(o.byDomain.map((d) => d.domain)).toContain("(invalid URL)");
  });

  it("filter with no matches warns", async () => {
    expect((await out(SAMPLE_HAR, "nomatch")).warnings.at(-1)).toMatch(/No request URL/);
  });
});
