import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { CATEGORY_IDS, runTool } from "@toolshed/core";
import { meta } from "@toolshed/core/meta";
import { loadTool } from "@toolshed/core/registry";
import { describe, expect, it } from "vitest";
import { INTENT_PAGES } from "./intent-pages";

const words = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, " ")
    .split(/\s+/)
    .filter((w) => /[a-z0-9]/i.test(w)).length;
const reserved = new Set([
  ...CATEGORY_IDS,
  ...readdirSync(new URL("../pages", import.meta.url)).map((f) => f.replace(/\.(astro|ts)$/, "").replace(/\.\w+$/, "")),
]);

describe("intent pages", () => {
  it("have unique slugs that don't collide with other top-level routes", () => {
    const slugs = INTENT_PAGES.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of slugs) {
      expect(s, s).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(reserved.has(s), `${s} collides with a route`).toBe(false);
      // They share the search index with tools, keyed by id.
      expect(
        meta.some((m) => m.id === s),
        `${s} collides with a tool id`,
      ).toBe(false);
    }
  });

  it.each(INTENT_PAGES.map((p) => [p.slug, p] as const))("%s: SEO fields and runnable preset", async (_slug, p) => {
    expect(p.title.length, "title ≤ 60").toBeLessThanOrEqual(60);
    expect(p.description.length, "description ≥ 120").toBeGreaterThanOrEqual(120);
    expect(p.description.length, "description ≤ 160").toBeLessThanOrEqual(160);
    expect(words(p.body), "body ≥ 250 words").toBeGreaterThanOrEqual(250);
    expect(p.faq.length).toBeGreaterThanOrEqual(3);
    expect(p.body).not.toMatch(/—/);
    const tool = await loadTool(p.tool);
    expect(tool, p.tool).toBeDefined();
    const r = await runTool(tool as NonNullable<typeof tool>, p.input);
    expect(r.ok, r.ok ? "" : r.error.message).toBe(true);
  });
});

describe("intent page facts match the tools", () => {
  it.each(INTENT_PAGES.filter((p) => p.tool === "hash-generator").map((p) => [p.slug, p] as const))(
    "%s digest",
    async (_s, p) => {
      const r = await runTool((await loadTool("hash-generator")) as NonNullable<Awaited<ReturnType<typeof loadTool>>>, p.input);
      const alg = String(p.input.algorithm).replace("-", "");
      const node = createHash(alg === "sha3256" ? "sha3-256" : alg)
        .update(String(p.input.text))
        .digest("hex");
      expect(r.ok && (r.output as { result: string }).result).toBe(node);
    },
  );

  it.each(INTENT_PAGES.filter((p) => p.tool === "color-converter").map((p) => [p.slug, p] as const))(
    "%s sample values",
    async (_s, p) => {
      const r = await runTool((await loadTool("color-converter")) as NonNullable<Awaited<ReturnType<typeof loadTool>>>, p.input);
      const out = r.ok ? (r.output as Record<string, string>) : {};
      const target = p.slug.split("-to-")[1] as string;
      // "`sample` is `value` in TARGET": the quoted value must be the tool's own output.
      const claimed = /is `([^`]+)` in /.exec(p.body)?.[1];
      expect(claimed).toBe(out[target]);
      expect(out.hex).toBe("#3654d1");
    },
  );

  it.each(INTENT_PAGES.filter((p) => p.tool === "number-base").map((p) => [p.slug, p] as const))("%s answer", async (_s, p) => {
    const r = await runTool((await loadTool("number-base")) as NonNullable<Awaited<ReturnType<typeof loadTool>>>, p.input);
    const o = r.ok ? (r.output as Record<string, string>) : {};
    const to = p.slug.split("-to-")[1] as string;
    const key = { binary: "binary", octal: "octal", decimal: "decimal", hexadecimal: "hex" }[to] as string;
    const answer = p.faq[0]?.a ?? "";
    expect(answer).toContain(
      String(o[key])
        .replace(/^0[xbo]/, "")
        .replace(/_/g, ""),
    );
  });
});
