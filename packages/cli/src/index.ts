#!/usr/bin/env node
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, parse } from "node:path";
import { isolatedWorkerMain, runIsolated } from "@toolshed/core/node";
import { main } from "./cli";

/** Write into dir without overwriting: report.pdf, then "report (1).pdf", "report (2).pdf"… */
async function writeNew(dir: string, name: string, bytes: Uint8Array): Promise<string> {
  await mkdir(dir, { recursive: true });
  // Tool output names are plain file names; never let one point outside dir.
  const { name: stem, ext, base } = parse(parse(name).base || "output");
  let path = join(dir, base);
  for (let i = 1; existsSync(path); i++) path = join(dir, `${stem} (${i})${ext}`);
  await writeFile(path, bytes, { flag: "wx" });
  return path;
}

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
    writeFile: writeNew,
  });
  process.exitCode = code;
}
