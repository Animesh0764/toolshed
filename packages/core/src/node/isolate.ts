/**
 * Node-only: run a heavy tool in a worker thread with a hard timeout, so a catastrophic regex or a
 * high bcrypt cost can be stopped (a synchronous computation can't be interrupted any other way).
 * The worker re-runs the caller's own entry file; the entry calls `isolatedWorkerMain()` first.
 */
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import type { RunResult } from "../run";

/** 10 s by default; TOOLSHED_TIMEOUT_MS overrides it (CLI/MCP users, tests). */
export const ISOLATE_TIMEOUT_MS = Number(process.env.TOOLSHED_TIMEOUT_MS) || 10_000;

interface Job {
  __toolshedIsolated: true;
  id: string;
  input: unknown;
  now?: number;
}

/** Call at the very top of a CLI/server entry. Returns true when running as the isolated worker. */
export function isolatedWorkerMain(): boolean {
  const job = workerData as Job | undefined;
  if (isMainThread || !job?.__toolshedIsolated) return false;
  (async () => {
    const [{ loadTool }, { runTool }] = await Promise.all([import("../registry"), import("../run")]);
    const tool = await loadTool(job.id);
    const r: RunResult = tool
      ? await runTool(tool, job.input, job.now !== undefined ? { now: () => new Date(job.now as number) } : {})
      : { ok: false, error: { code: "internal", message: `Unknown tool: ${job.id}` }, ms: 0 };
    parentPort?.postMessage(r);
  })();
  return true;
}

export function runIsolated(
  entry: string | URL,
  id: string,
  input: unknown,
  opts: { timeoutMs?: number; now?: Date } = {},
): Promise<RunResult> {
  const timeoutMs = opts.timeoutMs ?? ISOLATE_TIMEOUT_MS;
  return new Promise((resolve) => {
    const t0 = performance.now();
    const job: Job = { __toolshedIsolated: true, id, input, ...(opts.now ? { now: opts.now.getTime() } : {}) };
    const worker = new Worker(entry, { workerData: job, execArgv: process.execArgv });
    let settled = false;
    const finish = (r: RunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      resolve(r);
    };
    const timer = setTimeout(
      () =>
        finish({
          ok: false,
          error: {
            code: "timeout",
            message: `Stopped after ${timeoutMs / 1000} s.`,
            hint: "The input takes too long to process. Reduce its size or simplify it (for regex: avoid nested quantifiers like (a+)+).",
          },
          ms: performance.now() - t0,
        }),
      timeoutMs,
    );
    worker.once("message", (r: RunResult) => finish(r));
    worker.once("error", (e) =>
      finish({ ok: false, error: { code: "internal", message: `Worker failed: ${e.message}` }, ms: performance.now() - t0 }),
    );
    worker.once("exit", (code) => {
      if (code !== 0)
        finish({
          ok: false,
          error: { code: "internal", message: `Worker exited with code ${code}.` },
          ms: performance.now() - t0,
        });
    });
  });
}
