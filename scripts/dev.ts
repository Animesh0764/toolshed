/**
 * `pnpm dev`: generate the registry, start `astro dev`, and regenerate whenever a tool
 * definition changes. Each regeneration runs in a fresh process so edited modules are re-imported.
 */
import { spawn, spawnSync } from "node:child_process";
import { watch } from "node:fs";
import { join } from "node:path";
import { ROOT, TOOLS_DIR } from "./lib";

const gen = () => spawnSync("pnpm", ["exec", "tsx", "scripts/gen-registry.ts"], { cwd: ROOT, stdio: "inherit" }).status === 0;

if (!gen()) console.error("registry: initial generation failed; fix the tool and save to retry");

let timer: NodeJS.Timeout | undefined;
let running = false;
let again = false;
const regen = () => {
  if (running) {
    again = true;
    return;
  }
  running = true;
  const ok = gen();
  running = false;
  if (!ok) console.error("registry: generation failed (the site keeps the last good registry)");
  if (again) {
    again = false;
    regen();
  }
};

watch(TOOLS_DIR, { recursive: true }, (_event, file) => {
  if (!file || !/\.ts$/.test(file) || /\.test\.ts$/.test(file)) return;
  clearTimeout(timer);
  timer = setTimeout(regen, 200);
});

const astro = spawn("pnpm", ["--filter", "@toolshed/web", "exec", "astro", "dev", ...process.argv.slice(2)], {
  cwd: ROOT,
  stdio: "inherit",
});
let detached = false;
astro.on("exit", (code) => {
  if (code) process.exit(code);
  // Astro 7 backgrounds itself when it isn't attached to a TTY (agents, CI). Keep watching.
  detached = true;
  console.log("registry: astro is running in the background; this process keeps the registry fresh (Ctrl-C stops both)");
});
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    if (detached)
      spawnSync("pnpm", ["--filter", "@toolshed/web", "exec", "astro", "dev", "stop"], { cwd: ROOT, stdio: "inherit" });
    else astro.kill(sig);
    process.exit(0);
  });
console.log(`registry: watching ${join("packages/core/src/tools")}`);
