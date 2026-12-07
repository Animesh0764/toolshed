import type { RunResult } from "@toolshed/core";

export const WORKER_TIMEOUT_MS = 10_000;

/**
 * Run a tool in a fresh module Worker. The worker is terminated when the run finishes, times out,
 * or the signal aborts, so a runaway computation is actually stopped rather than ignored.
 */
export function runInWorker(id: string, input: unknown, signal: AbortSignal, timeoutMs = WORKER_TIMEOUT_MS): Promise<RunResult> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const worker = new Worker(new URL("./tool-worker.ts", import.meta.url), { type: "module", name: `tool:${id}` });
    const done = (r: RunResult) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      worker.terminate();
      resolve(r);
    };
    const fail = (code: string, message: string, hint?: string) =>
      done({ ok: false, error: { code, message, ...(hint ? { hint } : {}) }, ms: performance.now() - t0 });
    const onAbort = () => fail("aborted", "Run cancelled.");
    const timer = setTimeout(
      () =>
        fail(
          "timeout",
          `Stopped after ${timeoutMs / 1000} s.`,
          "The input takes too long to process. Reduce its size or simplify it (for regex: avoid nested quantifiers like (a+)+).",
        ),
      timeoutMs,
    );
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort);
    worker.onmessage = (e: MessageEvent<RunResult>) => done(e.data);
    worker.onerror = (e) => {
      e.preventDefault();
      fail("internal", "The tool worker failed to start.");
    };
    worker.postMessage({ id, input });
  });
}
