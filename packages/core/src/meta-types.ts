import type { CategoryId, Runtime, ToolSeo } from "./define";

/** Serializable tool metadata: everything except `run` and the zod schemas. */
export interface ToolMeta {
  id: string;
  name: string;
  short: string;
  category: CategoryId;
  keywords: string[];
  aliases: string[];
  runtime: Runtime;
  sensitive: boolean;
  heavy: boolean;
  status: "stable" | "beta";
  primary?: string;
  related: string[];
  since: string;
  seo: ToolSeo;
  references: { label: string; url: string }[];
  examples: { name: string; input: unknown }[];
}

export interface RegistryEntry extends ToolMeta {
  inputSchema: unknown;
  outputSchema: unknown;
}
