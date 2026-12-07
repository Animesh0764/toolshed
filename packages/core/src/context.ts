import type { ToolContext } from "./define";
import { ToolError } from "./errors";

export function createContext(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    signal: overrides.signal ?? new AbortController().signal,
    now: overrides.now ?? (() => new Date()),
    random:
      overrides.random ??
      ((n: number) => {
        const out = new Uint8Array(n);
        globalThis.crypto.getRandomValues(out);
        return out;
      }),
    ...(overrides.fetch ? { fetch: overrides.fetch } : {}),
  };
}

/** Deterministic context used for golden tests and build-time rendering. */
export const FIXED_NOW = new Date("2026-12-10T00:00:00.000Z");

export function createFixedContext(now: Date = FIXED_NOW): ToolContext {
  let counter = 0;
  return createContext({
    now: () => new Date(now.getTime()),
    random: (n) => {
      const out = new Uint8Array(n);
      for (let i = 0; i < n; i++) out[i] = (counter++ * 37 + 11) & 0xff;
      return out;
    },
  });
}

/** For network tools: the allowed fetch, or a clear error where network access is off (MCP without --allow-network, build time). */
export function requireFetch(ctx: ToolContext): NonNullable<ToolContext["fetch"]> {
  if (!ctx.fetch)
    throw new ToolError("network_disabled", "This needs a network request, which isn't enabled here.", {
      hint: "Paste the content instead of a URL, or enable network access (MCP: --allow-network).",
    });
  return ctx.fetch;
}
