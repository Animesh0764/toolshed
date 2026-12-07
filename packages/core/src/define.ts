import type { z } from "zod";
import type { CategoryId } from "./categories";

export type { CategoryId };

export type Runtime =
  | "pure" // deterministic, no IO; runs in browser, Node, Workers
  | "network" // performs a user-triggered fetch to a user-supplied URL
  | "browser"; // needs DOM/Canvas/File APIs; web only

export interface ToolExample<I> {
  name: string;
  input: I;
  /** Golden expectation: exact output, or a predicate for non-deterministic tools. */
  expect?: unknown | ((out: unknown) => boolean);
}

export interface ToolSeo {
  title: string; // ≤ 60 chars
  description: string; // 120–160 chars
  h1?: string;
  intro: string;
  body: string; // markdown, ≥ 300 words
  faq: { q: string; a: string }[]; // ≥ 3
}

export interface ToolContext {
  signal: AbortSignal;
  fetch?: typeof fetch;
  now: () => Date;
  random: (n: number) => Uint8Array;
}

export interface ToolDefinition<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  id: string;
  name: string;
  short: string; // ≤ 90 chars
  category: CategoryId;
  keywords: string[];
  aliases?: string[];
  runtime: Runtime;
  sensitive?: boolean;
  heavy?: boolean;
  status?: "stable" | "beta";
  input: I;
  output: O;
  primary?: keyof z.input<I> & string;
  run: (input: z.output<I>, ctx: ToolContext) => z.input<O> | Promise<z.input<O>>;
  examples: ToolExample<z.input<I>>[];
  related: string[];
  seo: ToolSeo;
  references?: { label: string; url: string }[];
  since: string;
}

// biome-ignore lint/suspicious/noExplicitAny: registry-level erasure of the generic types
export type AnyTool = ToolDefinition<any, any>;

export function defineTool<I extends z.ZodType, O extends z.ZodType>(def: ToolDefinition<I, O>) {
  return def;
}
