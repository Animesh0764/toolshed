/**
 * Normalises a dynamically imported CommonJS module. Bundlers targeting Node (tsup for the CLI and MCP
 * server) resolve `yaml` to its CJS build and wrap cron-parser's CJS exports, so named exports end up
 * under `default` there while Vite and Node ESM expose them directly. Named exports win; the rest are
 * taken from `default`. Covered by packages/mcp/test/dist-smoke.test.ts.
 */
export function cjsInterop<T extends object>(mod: T): T {
  const d = (mod as { default?: unknown }).default;
  if (!d || (typeof d !== "object" && typeof d !== "function")) return mod;
  // Null prototype: a missing export must stay undefined, not resolve to Object.prototype.toString.
  const out: Record<string, unknown> = Object.create(null);
  for (const k of Object.getOwnPropertyNames(d)) out[k] = (d as Record<string, unknown>)[k];
  for (const [k, v] of Object.entries(mod)) if (k !== "default" && v !== undefined) out[k] = v;
  return out as T;
}
