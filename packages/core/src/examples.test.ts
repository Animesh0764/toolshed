// Golden tests: every tool example runs through run() with a fixed ctx, and its
// output must validate against the output schema and match `expect`.
import { describe, expect, it } from "vitest";
import { createFixedContext } from "./context";
import { tools } from "./registry";
import { runTool } from "./run";

const only = process.env.TOOL_ID;

for (const [id, load] of Object.entries(tools)) {
  if (only && only !== id) continue;
  describe(`examples: ${id}`, async () => {
    const tool = await load();
    for (const ex of tool.examples) {
      it(ex.name, async () => {
        const r = await runTool(tool, ex.input, createFixedContext());
        if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
        if (typeof ex.expect === "function") {
          expect((ex.expect as (o: unknown) => boolean)(r.output), "expect() predicate").toBe(true);
        } else if (ex.expect !== undefined) {
          expect(r.output).toEqual(ex.expect);
        }
      });
    }
  });
}
