/**
 * pnpm check:licenses - every installed dependency must have a permissive license (TRD §9).
 * A few packages under weak-copyleft licenses are allowed by name because they only run at build time
 * and none of their code ships to users. Anything else, including an unknown license, fails CI.
 */
import { execFileSync } from "node:child_process";

const PERMISSIVE = new Set([
  "MIT",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "BlueOak-1.0.0",
  "CC0-1.0",
  "Python-2.0",
  "Unlicense",
  "MIT OR Apache-2.0",
  "Apache-2.0 OR MIT",
  "Zlib",
  "(MIT AND Zlib)", // pako (pdf-lib's deflate): zlib port, both licenses permissive
]);

/** Build-time only, never shipped: license → package-name prefixes (platform builds share the prefix). */
const BUILD_ONLY: Record<string, string[]> = {
  "MPL-2.0": ["lightningcss", "@resvg/resvg-js", "satori"], // CSS build, OG image rendering
  "LGPL-3.0-or-later": ["@img/sharp-libvips-"], // sharp's libvips binary, image processing at build time
  "OFL-1.1": ["@fontsource/", "@fontsource-variable/"], // self-hosted fonts; the OFL allows bundling with software
};

const out = execFileSync("pnpm", ["licenses", "list", "--json", "-r"], { encoding: "utf8", maxBuffer: 64 << 20 });
const byLicense = JSON.parse(out) as Record<string, { name: string; versions: string[] }[]>;

const bad: string[] = [];
let total = 0;
for (const [license, pkgs] of Object.entries(byLicense)) {
  for (const p of pkgs) {
    total++;
    if (PERMISSIVE.has(license)) continue;
    if (BUILD_ONLY[license]?.some((prefix) => p.name.startsWith(prefix))) continue;
    bad.push(`${p.name}@${p.versions.join(",")}: ${license}`);
  }
}
console.log(`${total} packages checked.`);
if (bad.length) {
  console.error(`Not on the license allowlist (scripts/check-licenses.ts):\n${bad.join("\n")}`);
  process.exit(1);
}
