export interface ToolErrorDetails {
  hint?: string;
  line?: number;
  column?: number;
  path?: string;
}

/** A user-facing failure: the input is unusable. Validation *answers* are outputs, not errors. */
export class ToolError extends Error {
  override name = "ToolError";
  constructor(
    public code: string,
    message: string,
    public details: ToolErrorDetails = {},
  ) {
    super(message);
  }
}

export function isToolError(e: unknown): e is ToolError {
  return e instanceof ToolError || (typeof e === "object" && e !== null && (e as { name?: string }).name === "ToolError");
}
