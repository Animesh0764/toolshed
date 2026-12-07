/// <reference lib="webworker" />
/**
 * Runs one tool off the main thread. Used for `heavy: true` tools so a slow run (bcrypt cost 14,
 * a catastrophic regex) can't freeze the page, and can be killed by terminating the worker.
 */
import { runTool } from "@toolshed/core";
import { loadTool } from "@toolshed/core/registry";

export interface WorkerRequest {
  id: string;
  input: unknown;
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const tool = await loadTool(e.data.id);
  if (!tool) {
    self.postMessage({ ok: false, error: { code: "internal", message: `Unknown tool: ${e.data.id}` }, ms: 0 });
    return;
  }
  // No fetch: heavy tools are pure. Input never leaves this worker except as the tool's output.
  self.postMessage(await runTool(tool, e.data.input));
};
