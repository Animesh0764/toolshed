#!/usr/bin/env node
import { isolatedWorkerMain, runIsolated } from "@toolshed/core/node";
import { main } from "./cli";

if (!isolatedWorkerMain()) await run();

async function run() {
  async function readStdin(): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString("utf8");
  }

  const code = await main(process.argv.slice(2), {
    runIsolated: (id, input) => runIsolated(new URL(import.meta.url), id, input),
    out: (s) => process.stdout.write(`${s}\n`),
    err: (s) => process.stderr.write(`${s}\n`),
    readStdin,
    stdinIsTTY: Boolean(process.stdin.isTTY),
    fetch: globalThis.fetch,
  });
  process.exitCode = code;
}
