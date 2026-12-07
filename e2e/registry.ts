import { readFileSync } from "node:fs";
import type { RegistryEntry } from "../packages/core/src/meta-types";

export const registry: RegistryEntry[] = JSON.parse(
  readFileSync(new URL("../packages/core/registry.json", import.meta.url), "utf8"),
);
/** `pnpm verify:tool <slug>` sets TOOL_ID to run one tool only. */
export const selected = process.env.TOOL_ID ? registry.filter((t) => t.id === process.env.TOOL_ID) : registry;
