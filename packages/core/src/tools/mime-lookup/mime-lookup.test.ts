import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  type: string | null;
  extensions: string[];
  header: string;
  alternatives: string[];
  advice: string[];
  compressible: boolean | null;
};
const run = (query: string) => runTool(tool, { query }, createFixedContext());
const out = async (query: string) => {
  const r = await run(query);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("mime-lookup", () => {
  it("rejects empty input and unknown types with hints", async () => {
    for (const q of ["", "application/not-a-real-type"]) {
      const r = await run(q);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("common extensions map to the expected types", async () => {
    const cases: [string, string][] = [
      ["html", "text/html"],
      ["CSS", "text/css"],
      ["js", "text/javascript"],
      ["json", "application/json"],
      ["svg", "image/svg+xml"],
      ["wasm", "application/wasm"],
      ["woff2", "font/woff2"],
      ["pdf", "application/pdf"],
      ["mp4", "video/mp4"],
      ["xml", "application/xml"],
      ["rtf", "application/rtf"],
      ["webmanifest", "application/manifest+json"],
      ["/var/www/Report.FINAL.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ];
    for (const [q, t] of cases) expect((await out(q)).type, q).toBe(t);
  });

  it("headers: charset for text, none for JSON", async () => {
    expect((await out("html")).header).toBe("Content-Type: text/html; charset=utf-8");
    expect((await out("json")).header).toBe("Content-Type: application/json");
  });

  it("alternatives, compound archives and unknown extensions", async () => {
    expect((await out("app.js")).alternatives).toContain("application/javascript");
    expect((await out("backup.tar.gz")).advice[0]).toMatch(/tar archive compressed with gz/);
    const unknown = await out("data.zzqx");
    expect([unknown.type, unknown.header]).toEqual([null, "Content-Type: application/octet-stream"]);
  });

  it("compressibility", async () => {
    expect((await out("css")).compressible).toBe(true);
    expect((await out("zip")).compressible).toBe(false);
  });
});
