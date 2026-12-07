const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The text a user most likely wants to copy/pipe: the first long-form string output that isn't the summary. */
export function primaryOutput(out: unknown): string | undefined {
  if (!isObj(out)) return typeof out === "string" ? out : undefined;
  for (const k of ["formatted", "output", "result", "text"]) if (typeof out[k] === "string") return out[k] as string;
  const first = Object.entries(out).find(([k, v]) => k !== "summary" && typeof v === "string");
  return first?.[1] as string | undefined;
}
