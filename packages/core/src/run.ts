import type { z } from "zod";
import { createContext } from "./context";
import type { AnyTool, ToolContext } from "./define";
import { ToolError } from "./errors";

export interface RunSuccess {
  ok: true;
  output: unknown;
  ms: number;
}
export interface RunFailure {
  ok: false;
  error: { code: string; message: string; hint?: string; line?: number; column?: number; path?: string };
  ms: number;
}
export type RunResult = RunSuccess | RunFailure;

export function formatZodIssues(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`).join("; ");
}

/**
 * Validate input → run → validate output. Never echoes input values in errors
 * (sensitive tools must not leak secrets through error messages).
 */
export async function runTool(tool: AnyTool, rawInput: unknown, ctx: Partial<ToolContext> = {}): Promise<RunResult> {
  const t0 = performance.now();
  const parsed = tool.input.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: "invalid_input",
        message: formatZodIssues(parsed.error),
        hint: "Check the tool's input schema.",
      },
      ms: performance.now() - t0,
    };
  }
  // Network tools get ctx.fetch only where allowed; they call requireFetch() when they actually need it,
  // so inputs that need no request (e.g. a pasted JWKS) still work everywhere.
  try {
    const out = await tool.run(parsed.data, createContext(ctx));
    const checked = tool.output.safeParse(out);
    if (!checked.success) {
      return {
        ok: false,
        error: {
          code: "invalid_output",
          message: `Tool produced invalid output: ${formatZodIssues(checked.error)}`,
        },
        ms: performance.now() - t0,
      };
    }
    return { ok: true, output: checked.data, ms: performance.now() - t0 };
  } catch (e) {
    if (e instanceof ToolError) {
      return {
        ok: false,
        error: { code: e.code, message: e.message, ...e.details },
        ms: performance.now() - t0,
      };
    }
    if ((e as Error)?.name === "AbortError") {
      return { ok: false, error: { code: "aborted", message: "Run cancelled." }, ms: performance.now() - t0 };
    }
    return {
      ok: false,
      error: { code: "internal", message: `Unexpected error: ${(e as Error)?.message ?? String(e)}` },
      ms: performance.now() - t0,
    };
  }
}
