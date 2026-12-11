/**
 * Post-build: writes apps/web/dist/_headers (Cloudflare Pages) with a strict per-path CSP.
 * - Inline scripts (Astro's island runtime, the theme snippet) are allowed by SHA-256 hash only.
 * - Fails if any page loads an external script (CLAUDE.md rule 7).
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { meta } from "../packages/core/src/meta";
import { ROOT } from "./lib";

const DIST = join(ROOT, "apps/web/dist");
// Set when the analytics provider is chosen (PRD open question 3).
const ANALYTICS_HOST = process.env.ANALYTICS_HOST ?? "";

function htmlFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? htmlFiles(p) : p.endsWith(".html") ? [p] : [];
  });
}

const hashes = new Set<string>();
const violations: string[] = [];
const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

for (const file of htmlFiles(DIST)) {
  const html = readFileSync(file, "utf8");
  for (const m of html.matchAll(SCRIPT_RE)) {
    const attrs = m[1] ?? "";
    const body = m[2] ?? "";
    const src = /\bsrc\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1];
    if (src) {
      if (/^(https?:)?\/\//i.test(src)) violations.push(`${relative(DIST, file)}: external script ${src}`);
      continue;
    }
    if (/type\s*=\s*["']?application\/(ld\+)?json/i.test(attrs)) continue; // data blocks never execute
    if (body.trim()) hashes.add(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
}

if (violations.length) {
  console.error(`✗ External scripts are not allowed:\n  ${violations.join("\n  ")}`);
  process.exit(1);
}

const connect = (extra: string) => ["'self'", ANALYTICS_HOST, extra].filter(Boolean).join(" ");
const csp = (connectSrc: string) =>
  [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${[...hashes].sort().join(" ")}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${connectSrc}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");

const common = [
  "  Referrer-Policy: no-referrer",
  "  X-Content-Type-Options: nosniff",
  "  Permissions-Policy: camera=(), microphone=(), geolocation=()",
  "  Cross-Origin-Opener-Policy: same-origin",
];

const blocks = [["/*", `  Content-Security-Policy: ${csp(connect(""))}`, ...common].join("\n")];
for (const m of meta.filter((x) => x.runtime === "network")) {
  // Cloudflare merges matching rules; "! Content-Security-Policy" drops the default one first.
  blocks.push(
    [`/tools/${m.id}/*`, "  ! Content-Security-Policy", `  Content-Security-Policy: ${csp(connect("https:"))}`].join("\n"),
  );
}
// Markdown copies of tool pages are for LLMs; keep them out of search results so they never compete with the HTML page.
blocks.push(["/tools/*.md", "  X-Robots-Tag: noindex"].join("\n"));
// Discovery documents for agents (RFC 9727 API catalog, MCP server card): typed and readable cross-origin.
blocks.push(
  ["/.well-known/api-catalog", "  Content-Type: application/linkset+json", "  Access-Control-Allow-Origin: *"].join("\n"),
);
blocks.push(["/.well-known/mcp/*", "  Access-Control-Allow-Origin: *"].join("\n"));
blocks.push(["/_astro/*", "  Cache-Control: public, max-age=31536000, immutable"].join("\n"));
// The service worker must be revalidated on every load so updates roll out.
blocks.push(["/sw.js", "  Cache-Control: no-cache"].join("\n"));

writeFileSync(join(DIST, "_headers"), `${blocks.join("\n\n")}\n`);
console.log(
  `_headers: ${hashes.size} inline script hash(es), ${meta.filter((x) => x.runtime === "network").length} network page(s)`,
);
