/** Debug helper: print each example's actual output for a tool (fixed clock). `tsx scripts/print-examples.ts <slug>` */
import { createFixedContext, runTool } from "../packages/core/src/index";
import { loadTool } from "./lib";

const tool = await loadTool(process.argv[2] as string);
for (const ex of tool.examples) {
  const r = await runTool(tool, ex.input, createFixedContext());
  console.log(`── ${ex.name}\n${JSON.stringify(r.ok ? r.output : r.error, null, 2)}`);
}
