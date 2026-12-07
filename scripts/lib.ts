import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import type { AnyTool, RegistryEntry, ToolMeta } from "../packages/core/src/index";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CORE = join(ROOT, "packages/core");
export const TOOLS_DIR = join(CORE, "src/tools");

export function toolSlugs(): string[] {
  return readdirSync(TOOLS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(TOOLS_DIR, d.name, "index.ts")))
    .map((d) => d.name)
    .sort();
}

export async function loadTool(slug: string): Promise<AnyTool> {
  const mod = await import(pathToFileURL(join(TOOLS_DIR, slug, "index.ts")).href);
  if (!mod.default) throw new Error(`${slug}: index.ts has no default export`);
  return mod.default as AnyTool;
}

export async function loadAllTools(): Promise<AnyTool[]> {
  return Promise.all(toolSlugs().map(loadTool));
}

export function toMeta(t: AnyTool): ToolMeta {
  return {
    id: t.id,
    name: t.name,
    short: t.short,
    category: t.category,
    keywords: t.keywords,
    aliases: t.aliases ?? [],
    runtime: t.runtime,
    sensitive: t.sensitive ?? false,
    heavy: t.heavy ?? false,
    status: t.status ?? "stable",
    ...(t.primary ? { primary: t.primary } : {}),
    related: t.related,
    since: t.since,
    seo: t.seo,
    references: t.references ?? [],
    examples: t.examples.map((e) => ({ name: e.name, input: e.input })),
  };
}

export function toRegistryEntry(t: AnyTool): RegistryEntry {
  return {
    ...toMeta(t),
    inputSchema: z.toJSONSchema(t.input, { io: "input", unrepresentable: "any" }),
    outputSchema: z.toJSONSchema(t.output, { io: "output", unrepresentable: "any" }),
  };
}

/** Slugs mentioned in docs/BACKLOG.md as `slug` (planned tools are valid `related` targets). */
export async function backlogSlugs(): Promise<Set<string>> {
  const { readFileSync } = await import("node:fs");
  const text = readFileSync(join(ROOT, "docs/BACKLOG.md"), "utf8");
  return new Set([...text.matchAll(/`([a-z0-9]+(?:-[a-z0-9]+)*)`/g)].map((m) => m[1] as string));
}
