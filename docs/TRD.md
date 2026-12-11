# TRD - Toolshed (working name)

> Technical requirements and design. Read with `docs/PRD.md`. Status: Draft v1.0 · 2026-12-04
> Conventions: **MUST / SHOULD / MAY** as in RFC 2119. Versions are minimums; use the latest stable version at scaffold time.

---

## 1. Architecture overview

```
                  ┌──────────────────────────────────────────┐
                  │  packages/core  (pure TS, isomorphic)     │
                  │  defineTool() · tool registry · zod schemas│
                  │  tools/<slug>/{index.ts, *.test.ts}        │
                  └──────┬──────────┬──────────┬──────────────┘
                         │          │          │
        ┌────────────────┘          │          └─────────────────┐
        ▼                           ▼                            ▼
 apps/web (Astro SSG)       packages/cli (Node)          packages/mcp (Node, stdio)
 static pages + React       `npx toolshed-cli <slug>`        search/describe/run_tool
 islands, CF Pages          flags derived from zod       + direct mode
        │                                                        │
        └──────────────── apps/api (Phase 3, CF Workers + Hono) ─┘
                          REST /v1/tools/:id  +  remote MCP /mcp
```

**Core idea:** a tool is a **pure, typed function plus metadata**. Every surface (web, CLI, MCP, API, SEO pages, tests, docs, `llms.txt`) is _generated or derived_ from the registry. Adding a tool means adding one folder.

## 2. Tech stack

| Concern       | Choice                                                                     | Why                                                 |
| ------------- | -------------------------------------------------------------------------- | --------------------------------------------------- |
| Monorepo      | pnpm workspaces + Turborepo                                                | Fast, cached builds                                 |
| Language      | TypeScript (strict), ESM only                                              | One language across all surfaces                    |
| Schemas       | **zod v4** (`z.toJSONSchema` for MCP/API/docs)                             | One schema → validation, UI, CLI flags, JSON Schema |
| Site          | **Astro 5** (static output) + **React 19 islands**                         | Static HTML for SEO, JS only where interactive      |
| Styling       | Tailwind CSS v4 + CSS variable design tokens                               | Fast, consistent                                    |
| Editor        | CodeMirror 6 (languages lazy-loaded)                                       | Much lighter than Monaco                            |
| Search        | MiniSearch, index built at build time                                      | Small and fuzzy                                     |
| PWA           | `@vite-pwa/astro` (Workbox)                                                | Offline                                             |
| OG images     | satori + @resvg/resvg-js at build                                          | No runtime service                                  |
| Hosting       | Cloudflare Pages (`_headers` for per-path CSP)                             | Free, fast, per-route headers                       |
| Analytics     | Cookieless (Plausible / Umami / CF Web Analytics, see PRD open question 3) | Privacy                                             |
| Unit tests    | Vitest + fast-check                                                        | Golden tests + property tests                       |
| E2E           | Playwright                                                                 | Page smoke tests + network-zero assertion           |
| Perf          | Lighthouse CI + size-limit                                                 | Budgets in CI                                       |
| CLI           | `citty` (or commander)                                                     | Small, ESM                                          |
| MCP           | `@modelcontextprotocol/sdk` (stdio; streamable HTTP in Phase 3)            | Official SDK                                        |
| API (Phase 3) | Hono on Cloudflare Workers, D1 (keys), KV / rate-limiting binding          | Shares the runtime with Pages                       |
| Releases      | Changesets → npm                                                           | Versioning for cli/mcp/core                         |
| Lint/format   | Biome (or ESLint + Prettier)                                               | One tool, fast                                      |

**Node 20+** is required for CLI and MCP (global WebCrypto, `fetch`).

## 3. Repository layout

```
toolshed/
├─ CLAUDE.md
├─ docs/ PRD.md TRD.md BACKLOG.md
├─ package.json  pnpm-workspace.yaml  turbo.json  biome.json  tsconfig.base.json
├─ packages/
│  ├─ core/
│  │  ├─ src/
│  │  │  ├─ define.ts            # defineTool, types
│  │  │  ├─ errors.ts            # ToolError
│  │  │  ├─ registry.ts          # GENERATED: imports all tools (lazy)
│  │  │  ├─ categories.ts
│  │  │  ├─ lib/                 # shared helpers (base64url, timingSafeEqual, time fmt…)
│  │  │  └─ tools/
│  │  │     └─ jwt-decoder/
│  │  │        ├─ index.ts       # defineTool(...)
│  │  │        ├─ logic.ts       # pure functions (optional split)
│  │  │        ├─ vectors.ts     # external test vectors (if security tool)
│  │  │        └─ jwt-decoder.test.ts
│  │  └─ package.json            # "@toolshed/core", exports per tool for tree-shaking
│  ├─ ui/                        # React components: ToolShell, Editor, AutoForm, OutputViews…
│  ├─ cli/                       # bin: toolshed
│  └─ mcp/                       # bin: toolshed-mcp
├─ apps/
│  ├─ web/                       # Astro
│  │  ├─ src/pages/
│  │  │  ├─ index.astro
│  │  │  ├─ [category]/index.astro
│  │  │  ├─ tools/[slug].astro
│  │  │  ├─ cron/[expr].astro  http-status/[code].astro  regex/[name].astro …
│  │  │  ├─ agents.astro  changelog.astro  privacy.astro
│  │  │  └─ llms.txt.ts  llms-full.txt.ts  og/[slug].png.ts
│  │  ├─ src/tool-ui/<slug>.tsx  # OPTIONAL custom UIs; otherwise AutoForm
│  │  ├─ src/content/            # seed data for programmatic pages (cron.json, regex.json…)
│  │  └─ public/_headers
│  └─ api/                       # Phase 3
├─ scripts/
│  ├─ new-tool.ts                # scaffold
│  ├─ gen-registry.ts            # writes packages/core/src/registry.ts + registry.json
│  ├─ validate-registry.ts       # meta/SEO lint
│  ├─ gen-headers.ts             # writes _headers (CSP per path)
│  └─ verify-tool.ts             # runs the DoD checks for one slug
└─ e2e/  tools.spec.ts  seo.spec.ts  privacy.spec.ts
```

## 4. Tool contract (the most important section)

### 4.1 Types

```ts
// packages/core/src/define.ts
import type { z } from "zod";

export type Runtime =
  | "pure" // deterministic, no IO; runs in browser, Node, Workers
  | "network" // performs a user-triggered fetch to a user-supplied URL
  | "browser"; // needs DOM/Canvas/File APIs; web only

export type CategoryId =
  | "json-data"
  | "encoding"
  | "security"
  | "backend"
  | "api"
  | "text-regex"
  | "generators"
  | "india";

export interface ToolExample<I> {
  name: string; // "Expired HS256 token"
  input: I;
  /** Golden expectation: exact output, or a predicate for non-deterministic tools */
  expect?: unknown | ((out: unknown) => boolean);
}

export interface ToolSeo {
  title: string; // ≤ 60 chars
  description: string; // 120–160 chars
  h1?: string; // defaults to name
  intro: string; // 1–2 sentences above the fold
  body: string; // markdown, ≥ 300 words, below the tool
  faq: { q: string; a: string }[]; // ≥ 3
}

export interface ToolDefinition<I extends z.ZodTypeAny, O extends z.ZodTypeAny> {
  id: string; // == slug, kebab-case, unique, immutable once shipped
  name: string; // "JWT Decoder & Verifier"
  short: string; // ≤ 90 chars one-liner
  category: CategoryId;
  keywords: string[]; // search terms, ≥ 5
  aliases?: string[]; // CLI aliases + ⌘K ("jwt")
  runtime: Runtime;
  sensitive?: boolean; // inputs may contain secrets → no persistence, no share by default
  heavy?: boolean; // run mode (⌘↵) instead of live mode
  status?: "stable" | "beta";
  input: I; // zod schema; field .describe() text becomes labels/help/CLI help
  output: O;
  primary?: keyof z.infer<I>; // main input field → CLI positional + stdin target
  run: (input: z.infer<I>, ctx: ToolContext) => z.infer<O> | Promise<z.infer<O>>;
  examples: ToolExample<z.infer<I>>[]; // ≥ 2; first = default demo
  related: string[]; // ≥ 3 tool ids
  seo: ToolSeo;
  references?: { label: string; url: string }[]; // RFCs/specs (shown on page)
  since: string; // ISO date, for "New this week" + changelog
}

export interface ToolContext {
  signal: AbortSignal; // cancellation for heavy tools
  fetch?: typeof fetch; // only provided when runtime === "network"
  now: () => Date; // injectable for deterministic tests
  random: (n: number) => Uint8Array; // injectable CSPRNG
}

export function defineTool<I extends z.ZodTypeAny, O extends z.ZodTypeAny>(def: ToolDefinition<I, O>) {
  return def;
}
```

**Rules**

- `run` MUST NOT touch `window`, `document`, `localStorage`, `process`, or the filesystem. Use only `ctx` and pure JS / WebCrypto (`globalThis.crypto.subtle`, available in browsers, Node 20+ and Workers).
- Time and randomness MUST come from `ctx.now` / `ctx.random` so tests are deterministic.
- `run` throws `ToolError` for user-facing failures and never returns a half-valid output:

  ```ts
  export class ToolError extends Error {
    constructor(public code: string, message: string,
      public details?: { hint?: string; line?: number; column?: number; path?: string }) { super(message); }
  }
  ```
- "Invalid" results that are _answers_ (for example "signature does not match") are **outputs, not errors**. Model them with a `valid: boolean` field plus `reasons[]`. The CLI maps `valid:false` → exit code 1.
- Output schemas SHOULD include a human layer (for example a `summary` string, `explanation`) alongside the raw data, since agents and humans both benefit.
- Heavy dependencies MUST be dynamically imported inside `run` (`const { format } = await import("sql-formatter")`) so the registry stays light and pages stay within budget.

### 4.2 Example tool

```ts
// packages/core/src/tools/cron-explainer/index.ts
import { z } from "zod";
import { defineTool } from "../../define";

export default defineTool({
  id: "cron-explainer",
  name: "Cron Expression Explainer",
  short: "Read any cron in plain English and see the next runs in any timezone.",
  category: "backend",
  keywords: ["cron", "crontab", "cron expression", "schedule", "next run", "cron to english"],
  aliases: ["cron"],
  runtime: "pure",
  input: z.object({
    expression: z.string().min(1).describe("Cron expression (5 or 6 fields, or @daily etc.)"),
    timezones: z.array(z.string()).default(["UTC", "Asia/Kolkata"]).describe("IANA timezones"),
    count: z.number().int().min(1).max(50).default(10).describe("How many next runs"),
  }),
  output: z.object({
    summary: z.string(),
    fields: z.array(z.object({ name: z.string(), raw: z.string(), meaning: z.string() })),
    nextRuns: z.array(z.record(z.string(), z.string())), // { "UTC": "...", "Asia/Kolkata": "..." }
    warnings: z.array(z.string()),
  }),
  primary: "expression",
  async run({ expression, timezones, count }, ctx) {
    /* cron-parser + cronstrue, lazy */
  },
  examples: [
    {
      name: "Weekday business hours",
      input: { expression: "*/15 9-18 * * 1-5", timezones: ["UTC"], count: 3 },
    },
    { name: "Daily midnight", input: { expression: "@daily", timezones: ["UTC"], count: 2 } },
  ],
  related: ["timestamp-converter", "cron-generator", "timezone-converter"],
  seo: {
    /* … */
  },
  since: "2026-12-10",
});
```

### 4.3 Registry generation

- `scripts/gen-registry.ts` globs `packages/core/src/tools/*/index.ts` and writes:
  - `registry.ts`: `export const tools = { "jwt-decoder": () => import("./tools/jwt-decoder"), … }` (lazy loaders) plus `meta.ts` (eager, metadata only, **no `run`, no heavy imports**).
  - `registry.json`: metadata plus the JSON Schemas (from `z.toJSONSchema`), used by web search, `llms.txt`, MCP `search_tools` and docs.
- Runs as a `prebuild` step and in `pnpm dev` watch mode.

### 4.4 Registry validation (`scripts/validate-registry.ts`, CI-blocking)

- Unique `id`, which matches the folder name and is kebab-case.
- `seo.title` ≤60, `seo.description` 120–160, `seo.body` ≥300 words, `faq.length ≥3`, `keywords ≥5`, `examples ≥2`, `related ≥3`. Every related id must exist in the registry **or** in `docs/BACKLOG.md`. Pages render only related tools that have shipped, so early tools can point at planned ones.
- `runtime:"browser"` tools are excluded from CLI and MCP automatically. Warn if there are more than 10% browser-only tools.
- `security`-category tools MUST have `references` and a `vectors.ts`.
- No duplicate `aliases` across tools.

## 5. Web app

### 5.1 Rendering

- `output: "static"`. `tools/[slug].astro` uses `getStaticPaths()` from `meta.ts`.
- The page HTML contains all SEO content (intro, body, FAQ, related) **server-rendered**. Only the workspace is an island: `<ToolWorkspace client:load slug={…} />`.
- `ToolWorkspace` loads the tool lazily (`tools[slug]()`), then renders either:
  - **AutoForm** (default): derived from the zod input schema. string → CodeMirror if the field is `primary` or `.meta({ widget: "code", lang })`, else a text input; enum → segmented control/select; boolean → toggle; number → number input; array of strings → tag input; `.meta({ widget: "file" })` → drop zone (browser runtime).
  - **Custom UI** if `apps/web/src/tool-ui/<slug>.tsx` exists (for example the EXPLAIN tree, regex match highlighting, diff view).
- **OutputView** picks a renderer by output shape: `summary`/`explanation` → prose callout; strings → read-only CodeMirror with copy; arrays of objects → table; `valid` → a big pass/fail badge with `reasons`; nested objects → collapsible JSON tree.

### 5.2 Execution model

- Live mode: debounce 150ms, cancel the previous run with `AbortController`, discard stale results by run ID.
- Heavy tools (`heavy: true`) run in a **Web Worker** (a generic `tool-worker.ts` that imports the registry loader). The main thread never blocks for more than 50ms.
- Timing: `performance.now()` around `run`, shown in the status bar.

### 5.3 Network request counter (privacy badge)

- After hydration, a `PerformanceObserver({ type: "resource", buffered: false })` counts resource entries whose `initiatorType` is `fetch`/`xmlhttprequest`/`beacon` and that occur **after** the first user input. The count shows as "0 requests" with a tooltip that explains how it works.
- The analytics beacon is excluded from the count but disclosed in the tooltip ("1 anonymous page view, no input data"). It's sent before the first input, so it never mixes with user data.

### 5.4 State & URL sharing

- `localStorage` keys are namespaced `ts:v1:*`: `favorites`, `recents` (max 20), `theme`, `input:<slug>`. Input is written only when `!sensitive`. All access is wrapped in try/catch.
- Share: `#s=` + base64url(lz-string compressed JSON `{v:1, input}`). It lives in the fragment, so it's never sent to the server. If the size is over 8KB, the share button is disabled with a hint. For sensitive tools, share is hidden behind "Share anyway (contains your input)".
- On load: if the fragment is present → validate with the input schema → prefill; else last saved input; else example[0].

### 5.5 Command palette

- MiniSearch over `{id, name, short, keywords, aliases, category}`, `fuzzy: 0.2`, `prefix: true`, boost name ×3 and aliases ×3. The index is a static JSON file (~ <50KB for 500 tools), fetched on first ⌘K open and cached by the service worker.
- **Content sniffing (P1):** `sniff(text) → slug[]` rules in `packages/core/src/sniff.ts`, for example `/^eyJ[\w-]+\.[\w-]+\.[\w-]*$/` → jwt-decoder, a 5–6-field cron pattern → cron-explainer, `-----BEGIN CERTIFICATE-----` → x509-decoder, `^curl ` → curl-converter, `^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$` → gstin-validator.

### 5.6 Design system

- Tokens (CSS variables): `--bg`, `--bg-elev`, `--border`, `--text`, `--text-dim`, `--accent`, `--ok`, `--warn`, `--err`, and a mono/sans font pair. Dark is the default; there's also a light theme. Self-host Geist Sans + Geist Mono (or Inter + JetBrains Mono).
- Density: 13–14px UI text, 13px mono, 8px spacing grid, 1px borders, a radius of 6–8px. Motion limited to 120–180ms ease-out opacity/transform transitions; respect `prefers-reduced-motion`.
- **Banned:** gradient blobs, bento grids, cream backgrounds, glassmorphism and emoji-heavy UI.
- Components in `packages/ui`: `ToolShell`, `Pane`, `Editor`, `AutoForm`, `OutputView`, `StatusBar`, `Badge`, `Kbd`, `CommandPalette`, `CopyButton`, `SponsorSlot`, `Toast`.
- Accessibility: WCAG 2.2 AA, visible focus rings, `aria-live="polite"` on output summaries, every control labeled from the zod `.describe()` text.

### 5.7 Pages & generated assets

| Route                                  | Source                                                                                                                           |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                    | meta (most used = static list for now, later from analytics)                                                                     |
| `/<category>/`                         | meta filtered by category                                                                                                        |
| `/tools/<slug>/`                       | meta + seo + workspace island                                                                                                    |
| `/cron/<slug>/`                        | `src/content/cron.json` (`{slug, expression, title}`) → cron-explainer prefilled + SSR explanation (run the tool at build time!) |
| `/http-status/<code>/`                 | `src/content/http-status.json`                                                                                                   |
| `/regex/<name>/`                       | `src/content/regex.json` (`{pattern, flags, tests[]}`)                                                                           |
| `/mime/<ext>/`, `/chmod/<mode>/`       | generated datasets                                                                                                               |
| `/agents/`, `/changelog/`, `/privacy/` | content                                                                                                                          |
| `/llms.txt`, `/llms-full.txt`          | registry.json                                                                                                                    |
| `/og/<slug>.png`                       | satori template                                                                                                                  |
| `/sitemap-index.xml`                   | `@astrojs/sitemap`                                                                                                               |

**Build-time execution:** because tools are `pure`, programmatic pages call `run()` at build time to SSR the real output (cron next runs from a fixed reference date, regex match results). That gives rich, unique HTML for every page, not thin content.

### 5.8 JSON-LD

- Tool pages: `SoftwareApplication` (`applicationCategory: "DeveloperApplication"`, `operatingSystem: "Web"`, `offers.price: 0`), plus `FAQPage` and `BreadcrumbList`.
- Home: `WebSite` with `SearchAction`.

### 5.9 PWA

- Precache: app shell, fonts, CSS, the palette index. Runtime caching uses stale-while-revalidate for tool pages and lazy chunks.
- Manifest: name, icons, `display: standalone`, dark theme color.

## 6. Security & privacy

### 6.1 CSP (generated into `public/_headers` by `scripts/gen-headers.ts`)

Default for all paths:

```
Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://<analytics-host>;
  worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
Permissions-Policy: camera=(), microphone=(), geolocation=()
Cross-Origin-Opener-Policy: same-origin
```

- For `/tools/<slug>/` where `runtime === "network"`: `connect-src 'self' https: <analytics-host>`. The UI MUST show "This tool makes a request to the URL you enter" next to the trigger button, and requests happen **only** on an explicit click.
- Astro inline scripts: configure Astro to bundle scripts as external files (no inline) or use CSP hashes. `'unsafe-inline'` is allowed only for styles.
- `/privacy/` explains the model and links to the CSP header and the GitHub source.

### 6.2 Sensitive tools

- `sensitive: true` → no localStorage, share hidden, the "Paste-safe" badge, and a "Clear" button that wipes the editor buffers. The CLI never echoes secrets in errors.
- The "Use in CLI" popover replaces secret-looking fields (`secret`, `key`, `token`, `password`, or fields marked `.meta({ secret: true })`) with `$ENV_VAR` placeholders.

### 6.3 Crypto correctness

- Use WebCrypto for SHA-*, HMAC, RSA, ECDSA, Ed25519 (where supported) and key generation. Use `jose` for JWS/JWT/JWK/JWKS. Use `hash-wasm` for MD5/SHA-3/xxhash/etc.
- Constant-time comparison helper `timingSafeEqual(a, b)` in `core/lib` (verification outputs MUST use it, even though it's mostly symbolic client-side).
- Test vectors (in `vectors.ts`, run in CI):
  - HMAC: RFC 4231 test cases.
  - SHA: NIST FIPS 180-4 examples.
  - JWT/JWS: RFC 7515 Appendix A and RFC 7519 examples. `jose`'s own cookbook vectors (RFC 7520) where applicable.
  - Base64/Base32: RFC 4648 §10 vectors.
  - UUID: RFC 9562 (v4/v7 format and version/variant bits).
  - Webhooks: build vectors from each provider's documented scheme (§7.2). Each `vectors.ts` must cite the doc URL.

### 6.4 Supply chain

- Lockfile committed, `pnpm audit` in CI (fail on high), Renovate weekly. Prefer dependencies that are well maintained and MIT/Apache/BSD licensed. A license check runs in CI (`license-checker` allowlist).
- Sponsor slots are a static `<a><img></a>` from our own origin. Third-party scripts are **never** allowed (CI greps the built HTML for external `<script src>`).

## 7. Tool implementation notes (P0)

### 7.1 Library map

| Tool                                 | Library                                                                      | Notes                                                                                                                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| json-formatter                       | native `JSON` + `jsonc-parser`                                               | Error line/col via jsonc-parser offsets; options: indent, sort keys, minify                                                                                                             |
| json-to-typescript / zod / go-struct | custom inference (`quicktype-core` is heavy; spike first)                    | Merge array element shapes; optional fields when missing in some elements                                                                                                               |
| yaml-json                            | `yaml`                                                                       | Preserve comments where possible; multi-doc support                                                                                                                                     |
| base64                               | native + `core/lib/base64url`                                                | text ↔ base64/base64url, file → base64 (browser)                                                                                                                                        |
| url-encoder                          | native                                                                       | component vs full URI, form encoding                                                                                                                                                    |
| jwt-decoder                          | `jose`                                                                       | Decode without verifying; verify with HS* secret / PEM / JWK / **JWKS URL** (`runtime: network` sub-mode → split into `jwt-decoder` (pure) and `jwks-verify` (network) if cleaner)      |
| hash-generator                       | WebCrypto + `hash-wasm`                                                      | Text or file; hex/base64 output                                                                                                                                                         |
| hmac-generator                       | WebCrypto                                                                    | SHA-1/256/384/512; key as utf8/hex/base64                                                                                                                                               |
| bcrypt                               | `bcryptjs`                                                                   | heavy → Worker; cost 4–14                                                                                                                                                               |
| uuid-generator                       | `uuid` (v4, v7), `ulid`                                                      | Bulk N; decode v7/ULID timestamp                                                                                                                                                        |
| secret-generator                     | `ctx.random`                                                                 | Charset presets, entropy bits display                                                                                                                                                   |
| timestamp-converter                  | native `Intl`                                                                | s/ms/µs/ns auto-detect, ISO, RFC 2822, relative, multiple timezones                                                                                                                     |
| cron-explainer                       | `cron-parser`, `cronstrue`                                                   | 5/6 field, macros, timezone-aware next runs, warnings (for example DOM+DOW OR semantics)                                                                                                |
| regex-tester                         | native RegExp                                                                | JS flavor; match/group highlighting; replace preview; catastrophic-backtracking guard (run in Worker with timeout)                                                                      |
| text-diff / json-diff                | `diff`, `jsondiffpatch`                                                      | Side-by-side + unified; JSON semantic diff ignores key order                                                                                                                            |
| curl-converter                       | `curlconverter` (tree-sitter WASM)                                           | heavy, lazy; targets: fetch, axios, Go net/http, Python requests, Node http                                                                                                             |
| sql-formatter                        | `sql-formatter`                                                              | dialects; default PostgreSQL                                                                                                                                                            |
| pg-explain-visualizer                | custom                                                                       | Input: `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`; tree, inclusive/exclusive time, row-estimate error ratio, seq scans on large relations, top-3 hotspots summary; text-format parser P1 |
| openapi-to-ts                        | spike: `openapi-typescript` in browser; fallback `json-schema-to-typescript` | YAML/JSON input, 3.0/3.1                                                                                                                                                                |
| env-diff                             | custom                                                                       | Parse dotenv (quotes, export, multiline), show missing/extra/changed keys; values masked by default                                                                                     |
| env-converter                        | custom                                                                       | .env ↔ JSON ↔ k8s Secret/ConfigMap YAML ↔ docker `-e` flags                                                                                                                             |
| docker-run-to-compose                | custom parser (or `composerize` if license OK)                               |                                                                                                                                                                                         |
| x509-decoder                         | `@peculiar/x509`                                                             | PEM/DER, chain, SANs, validity countdown, fingerprints                                                                                                                                  |
| keypair-generator                    | WebCrypto                                                                    | RSA 2048/4096, ECDSA P-256/P-384, Ed25519 → PEM + JWK                                                                                                                                   |
| cidr-calculator                      | custom                                                                       | IPv4 + IPv6, range, mask, host count, contains-IP check                                                                                                                                 |
| chmod-calculator                     | custom                                                                       | symbolic ↔ octal, checkboxes                                                                                                                                                            |
| http-status                          | static dataset                                                               | Also powers the programmatic pages                                                                                                                                                      |
| query-string-parser                  | native `URLSearchParams`                                                     | Arrays, nested `a[b]` notation toggle                                                                                                                                                   |
| protobuf-decoder                     | `protobufjs` + custom raw wire decoder                                       | Without a schema: field numbers/wire types; with a `.proto`: typed decode                                                                                                               |
| number-base                          | native BigInt                                                                | bin/oct/dec/hex/base36, arbitrary size                                                                                                                                                  |
| gstin-validator                      | custom                                                                       | Structure (state code, PAN, entity, `Z`, check char) + mod-36 checksum; state name lookup; fixtures from real public GSTINs (verify the algorithm against them)                         |
| upi-link-generator                   | `qrcode` (SVG string, isomorphic)                                            | `upi://pay?pa=&pn=&am=&cu=INR&tn=&tr=`; validate VPA format; output link + SVG QR                                                                                                       |
| ifsc-lookup                          | `runtime: network` (or bundled dataset, PRD open question 4)                 | Format validation is pure; lookup is network                                                                                                                                            |
| indian-number-format                 | `Intl.NumberFormat("en-IN")`                                                 | lakh/crore words + digits, number ↔ words                                                                                                                                               |

### 7.2 Webhook signature verifier (flagship, spec)

Input: `{ provider: "auto"|"stripe"|"github"|"razorpay"|"slack"|"shopify"|"generic", body: string (raw), headers: string (raw header block or JSON), secret: string, toleranceSec?: number, generic?: { algo, encoding, headerName, template } }`

Schemes (verify each against the provider's current docs and cite the URL in `vectors.ts`):

| Provider | Header                                                 | Signed payload                        | Algo / encoding                                                               |
| -------- | ------------------------------------------------------ | ------------------------------------- | ----------------------------------------------------------------------------- |
| Stripe   | `Stripe-Signature: t=…,v1=…`                           | `${t}.${body}`                        | HMAC-SHA256 hex; check tolerance on `t` (default 300s); multiple `v1` allowed |
| GitHub   | `X-Hub-Signature-256: sha256=…`                        | body                                  | HMAC-SHA256 hex                                                               |
| Razorpay | `X-Razorpay-Signature`                                 | body                                  | HMAC-SHA256 hex                                                               |
| Slack    | `X-Slack-Signature: v0=…`, `X-Slack-Request-Timestamp` | `v0:${ts}:${body}`                    | HMAC-SHA256 hex; tolerance 300s                                               |
| Shopify  | `X-Shopify-Hmac-Sha256`                                | body                                  | HMAC-SHA256 base64                                                            |
| Generic  | user-defined                                           | template with `{body}`, `{timestamp}` | user-selected                                                                 |

Output: `{ valid, provider, expected, received, reasons[], diagnostics[] }`. Diagnostics should catch common mistakes: a body that looks re-serialized (pretty-printed JSON vs a minified original), trailing newline differences, a timestamp outside tolerance, a secret that looks like the wrong one (for example a Stripe `whsec_` prefix used in another provider), and header case issues. **This diagnostics layer is the differentiator.**

## 8. CLI (`packages/cli`)

- `bin: { "toolshed": "dist/index.js" }`. ESM, Node ≥20, bundled with tsup.
- Commands: `<slug|alias> [primary] [flags]`, `list`, `search`, `describe`, `--version`, `--help`.
- Flag derivation from zod: field `fooBar` → `--foo-bar`; booleans → `--flag/--no-flag`; arrays → repeatable; enums validated with choices in help; `.describe()` → help text.
- Primary input: positional arg; `-` or no arg with a piped stdin → read stdin; `@file` → read the file.
- Output: TTY → a pretty renderer (summary + key fields, colors via `picocolors`); `--json` → the exact output JSON; `--raw` → the primary string field only (for piping).
- Exit codes: 0 ok; 1 `valid:false`; 2 input validation error; 3 tool error; 4 network error.
- Only `pure` + `network` tools are included. Network calls show the target URL on stderr.

## 9. MCP server (`packages/mcp`)

- `bin: { "toolshed-mcp": "dist/index.js" }`, stdio transport via `@modelcontextprotocol/sdk`.
- **Default meta mode** registers 3 tools:
  - `search_tools` `{ query: string, category?: CategoryId, limit?: number=10 }` → `[{ id, name, short, category }]`
  - `describe_tool` `{ id: string }` → `{ id, name, short, inputSchema, outputSchema, examples }` (JSON Schema via `z.toJSONSchema`)
  - `run_tool` `{ id: string, input: object }` → validates against the tool's input schema, runs it, returns `structuredContent` = output and a `text` content block with a compact summary. Validation errors return `isError: true` with zod issues formatted.
- **Direct mode:** `--expose a,b,c` / `--category security` / `--all` (warns about context size). Registers each tool with its own name (`jwt_decoder`; snake_case for client compatibility), description = `short` + key notes, and input schema.
- Tool descriptions SHOULD tell the agent when to use the tool (for example "Use this instead of guessing when you need to verify an HMAC webhook signature").
- `network` tools are disabled unless `--allow-network` is passed (safe default for agents).
- No telemetry. `--log-level` goes to stderr only (stdout is the protocol).
- Docs snippets (README + `/agents/`):
  - Claude Code: `claude mcp add toolshed -- npx -y toolshed-mcp`
  - Cursor / others: `{ "mcpServers": { "toolshed": { "command": "npx", "args": ["-y", "toolshed-mcp"] } } }`

## 10. Hosted API (Phase 3, design sketch)

- `apps/api`: Hono on Workers. `POST /v1/tools/:id` (JSON body = input) → output; `GET /v1/tools` (registry); `GET /v1/tools/:id` (schemas).
- Remote MCP: streamable HTTP at `/mcp`, same three meta tools.
- Auth: anonymous = rate limit by IP (Workers rate-limiting binding); `Authorization: Bearer ts_live_…` keys in D1 (store SHA-256 of the key only). Usage counters in D1 / Analytics Engine.
- Only `pure` tools in the hosted API; `network` tools stay out (SSRF risk).
- Request bodies are never logged. Limits: 1MB body, 5s CPU.

## 11. Performance budgets (CI-enforced)

| Metric                                                       | Budget                                                                                                     |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Tool page initial JS (gz, excluding lazily loaded tool deps) | ≤ 90 KB                                                                                                    |
| Tool chunk incl. deps (gz)                                   | ≤ 150 KB typical; tools above it need `heavy: true` + a Worker; documented exceptions (curlconverter WASM) |
| LCP (Lighthouse mobile, simulated)                           | ≤ 1.5 s                                                                                                    |
| CLS                                                          | 0                                                                                                          |
| INP for live tools                                           | ≤ 100 ms                                                                                                   |
| Lighthouse (perf / a11y / best practices / SEO)              | ≥ 95 each                                                                                                  |
| Palette index JSON                                           | ≤ 60 KB gz at 500 tools                                                                                    |

## 12. Testing strategy

| Layer    | What                                                                                                                                     | Where                                       |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Golden   | Every `example` with an `expect` runs through `run()` with fixed `ctx.now`/`ctx.random`                                                  | auto-generated `examples.test.ts` in core   |
| Unit     | Edge cases per tool (empty input, unicode, huge input, malformed)                                                                        | `tools/<slug>/*.test.ts`                    |
| Vectors  | RFC / provider vectors for security tools                                                                                                | `vectors.ts` + test                         |
| Property | Round-trips: base64 enc/dec, url enc/dec, yaml↔json, number base, env↔json                                                               | fast-check                                  |
| Schema   | Every output from examples validates against the `output` schema                                                                         | auto                                        |
| E2E      | For every tool page: load → apply example[0] → output visible → no console errors → **0 fetch/XHR after input** (except `network` tools) | `e2e/tools.spec.ts`, iterates registry.json |
| SEO      | Title/description lengths, one H1, canonical, JSON-LD parses, OG image 200                                                               | `e2e/seo.spec.ts`                           |
| Privacy  | Built `_headers` contains the CSP; no external `<script src>` in `dist/**/*.html`                                                        | `e2e/privacy.spec.ts` + script              |
| CLI      | Snapshot `--json` output for examples; exit codes                                                                                        | `packages/cli/test`                         |
| MCP      | In-process client: list tools, describe, run, error paths                                                                                | `packages/mcp/test`                         |
| Perf     | Lighthouse CI on home + 5 sample tools; size-limit on chunks                                                                             | CI                                          |

`pnpm verify:tool <slug>` runs, for one tool: registry validation → unit + golden + vectors → build that page only (or a full build if needed) → Playwright for that slug → CLI and MCP smoke tests. **This is the agent loop's verifier.**

## 13. CI/CD

- GitHub Actions on PR: install (pnpm cache) → `biome check` → `tsc -b` → `validate-registry` → `vitest run` → `astro build` → Playwright (against `astro preview`) → Lighthouse CI (sampled) → size-limit → license check → `pnpm audit`.
- Main branch → Cloudflare Pages production deploy. PRs → preview deploys.
- Release: Changesets PR → on merge publish `@toolshed/core`, `toolshed-cli` (CLI), `toolshed-mcp` to npm with provenance.

## 14. Analytics events (cookieless)

| Event                                                                                                                                   | Props                                            | Never includes |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------------- |
| pageview                                                                                                                                | path                                             | input          |
| tool_run                                                                                                                                | tool id, surface=web, mode=live/run, ok/err code | input, output  |
| palette_open / palette_select                                                                                                           | tool id                                          | query text     |
| share_link                                                                                                                              | tool id                                          | the link       |
| copy_output                                                                                                                             | tool id                                          | content        |
| `tool_run` is throttled to one per tool per 10s per tab. CLI and MCP send **no** telemetry. Adoption is measured through npm downloads. |

## 15. Tool-factory loop (for agents)

1. `pnpm new:tool <slug> --category <c> --runtime pure` → scaffolds `index.ts` (with TODOs), a test file, and optionally `tool-ui/<slug>.tsx`.
2. Implement logic → examples → tests → vectors (security) → SEO content.
3. `pnpm verify:tool <slug>` until green.
4. Tick the box in `docs/BACKLOG.md`, commit `feat(tool): <slug>`.
5. Repeat with the next unchecked P0/P1 item. Never move on with a red verifier.

## 16. Milestone task breakdown

**M0 - Foundation**

1. Scaffold the monorepo (pnpm, turbo, tsconfig, biome, changesets).
2. `core`: define.ts, errors.ts, lib helpers, gen-registry, validate-registry.
3. Three reference tools: json-formatter, jwt-decoder, cron-explainer (with vectors/tests).
4. `ui`: tokens, ToolShell, Editor, AutoForm, OutputView, StatusBar (with request counter), CommandPalette.
5. `web`: layout, home, category, tool page, `_headers` generation, sitemap, JSON-LD, OG generation.
6. `cli` + `mcp` packages, wired to the registry.
7. `verify-tool` script, Playwright suites, GitHub Actions, CF Pages preview.
   **Exit:** 3 tools pass `verify:tool`, preview URL live.

**M1 - Launch catalog:** remaining P0 tools from BACKLOG via the loop; `/agents/`, `/privacy/`, `/changelog/`; PWA; sponsor slot; analytics.
**M2 - Launch:** final name/domain, npm publish, README with GIFs, launch assets.
**M3 - SEO & cadence:** content datasets + programmatic routes (build-time `run()`), content sniffing, P1 tools.
**M4 - API:** apps/api, keys, billing, remote MCP.

## 17. Decisions log (append here)

| Date       | Decision                             | Why                                                 |
| ---------- | ------------------------------------ | --------------------------------------------------- |
| 2026-12-04 | Astro static + React islands         | SEO-first static HTML, React familiarity for agents |
| 2026-12-04 | zod v4 as the single schema source   | Drives UI, CLI, MCP, API, docs                      |
| 2026-12-04 | MCP meta-tool default mode           | Avoid flooding agent context with 100s of tools     |
| 2026-12-04 | Per-path CSP via CF Pages `_headers` | Makes "runs locally" verifiable                     |
| 2026-12-04 | CLI flags via `node:util` `parseArgs`, derived from zod (`packages/core/src/fields.ts`), not citty | Zero dependencies; one schema-introspection module shared by AutoForm and CLI |
| 2026-12-04 | MCP uses the SDK's low-level `Server` with JSON Schema from `z.toJSONSchema` | Avoids coupling the server to the SDK's zod version; the same schemas go into registry.json |
| 2026-12-04 | CLI and MCP are bundled with tsup, all dependencies inlined; core is consumed as TS source inside the workspace | `npx` installs one package; tool libraries stay lazy chunks |
| 2026-12-04 | Input field names `json`, `raw`, `help`, `version` are reserved (validator error) | They collide with global CLI flags; found when json-formatter's `json` field shadowed `--json` |
| 2026-12-04 | `ToolError` messages carry no position; `line`/`column` go in `details` and each surface formats them | Avoids "…at line 3, column 14" being printed twice |
| 2026-12-04 | CLI `@path` reads a file only if it exists; otherwise the literal is used | `@daily` (cron macro) must stay a valid positional |
| 2026-12-04 | Validators return `valid: null` when nothing was verified (e.g. JWT without a key); CLI exits 1 only on `false` | Decode-only isn't a failure |
| 2026-12-04 | Inline scripts (Astro island runtime, theme snippet) are allowed by SHA-256 hash, computed post-build by `scripts/gen-headers.ts`; E2E runs against `scripts/serve-dist.ts`, which applies `_headers` | `astro preview` ignores `_headers`, so CSP breakage would otherwise go unnoticed |
| 2026-12-04 | Tool pages run `examples[0]` at build time and pass the result to the island | Real output in the static HTML (SEO, no-JS, no layout shift) |
| 2026-12-04 | `<title>` drops the ` \| Toolshed` suffix when the result would exceed 60 chars; `seo.title` itself stays ≤ 60 | PRD §6.3 limit applies to the full title |
| 2026-12-04 | Request counter counts fetch/XHR/beacon after the first user input and excludes `/search-index.json` (disclosed in its tooltip); lazy code chunks aren't data requests | The palette index contains no user input |
| 2026-12-04 | `cron-explainer` takes a `scheduleTimezone` input (default UTC) separate from display `timezones` | When a job fires depends on the scheduler's clock (crontab vs Kubernetes vs GitHub Actions) |
| 2026-12-04 | Biome doesn't format Markdown (`**/*.md` excluded) | Keep docs as written |
| 2026-12-05 | Code inputs use `CodeArea` (native textarea + line gutter + error-line marker) instead of CodeMirror 6 for now | ~1 KB vs ~120 KB gz; keeps native undo/IME/a11y and Playwright `fill`. Revisit if a tool needs real highlighting or folding |
| 2026-12-05 | `heavy` tools run in a module Worker created per run and terminated on finish, abort or a 10 s timeout (`error.code: "timeout"`) | Terminating the worker is the only way to actually stop a runaway regex or bcrypt; a fresh worker per run keeps state isolated |
| 2026-12-05 | `pnpm dev` = `scripts/dev.ts`: registry regenerated in a child process on tool-file change; generator writes only changed files | Fresh process re-imports edited modules; unchanged writes would trigger needless Vite reloads |
| 2026-12-05 | `webhook-signature-verifier` adds Standard Webhooks (Svix) as a provider beyond §7.2's list | Used by Svix-backed providers; the key is base64 after `whsec_`, a common source of mismatches the diagnostics can explain |
| 2026-12-05 | Field meta `exact: true` makes the CLI pass stdin through unchanged (no final-newline trim) | Signed bodies must be byte-exact; every other tool keeps the friendlier trim |
| 2026-12-05 | Webhook timestamp tolerance `0` means "don't check" | Verifying saved deliveries from logs is a core debugging case; the default stays 300 s as Stripe and Slack recommend |
| 2026-12-05 | Heavy tools run live too (400 ms debounce) because each run is a fresh Worker that is terminated when superseded | Regex testing needs live feedback; terminating stale workers keeps CPU bounded |
| 2026-12-05 | CLI and MCP run `heavy` tools in a `worker_threads` Worker that re-executes the entry file (`isolatedWorkerMain()` / `runIsolated()` in `@toolshed/core/node`), 10 s default, `TOOLSHED_TIMEOUT_MS` overrides | A synchronous regex can't be interrupted in-thread; reusing the entry file keeps the bundle single-file |
| 2026-12-05 | YAML output goes through `stringifySafe`: re-parsed under YAML 1.1 and 1.2 (also after trimming trailing whitespace), falling back to quoted scalars when block scalars wouldn't round-trip | Found by property tests: the `yaml` library loses whitespace-only first lines in block scalars |
| 2026-12-05 | CLI treats any `-x…` token other than `-h` as a value (negative numbers, `-rw-r--r--`) | The CLI has no other short options, and these are common positional values |
| 2026-12-05 | `@path` file reading also applies to non-primary textarea/code flags (`--right @b.json`) | Two-input tools (diffs) need both sides from files |
| 2026-12-05 | `curl-converter` uses an in-house parser on the shared POSIX tokenizer instead of `curlconverter` (tree-sitter WASM), so it isn't `heavy` | Covers the common flags in ~25 KB; behavior is checked against the real curl binary in tests; unsupported flags are reported, not dropped |
| 2026-12-05 | `x509-decoder` uses an in-house DER parser plus WebCrypto signature checks instead of pkijs/@peculiar/x509 | Small chunk; every field is cross-checked against Node's `X509Certificate` |
| 2026-12-05 | `keypair-generator` uses WebCrypto's own randomness (not `ctx.random`); its examples use predicate `expect`s | `generateKey` can't take external entropy |
| 2026-12-05 | PWA via a ~60-line hand-written `public/sw.js` (cache-first for hashed `/_astro/*`, network-first for pages) instead of `@vite-pwa/astro`/Workbox | No third-party runtime code; offline works for any tool visited once, verified by an e2e test with the network off |
| 2026-12-05 | OG images are rendered at build time by an Astro endpoint (satori + resvg, Geist .woff), colors read from `tokens.css` | Static PNGs per tool; no runtime image service |
| 2026-12-05 | `verify:tool` also enforces the 90 KB gz initial-JS budget per tool page | The budget was documented but not checked; currently ~81 KB |
| 2026-12-05 | Search ranks exact id/alias, then name prefix, then fuzzy score | With 36 tools, "json" or "sql" otherwise surfaced a related tool first |
| 2026-12-05 | Network gating moved from `runTool` to `requireFetch(ctx)` inside tools; MCP lists network tools but only passes `fetch` with `--allow-network` | Network tools also accept pasted content (e.g. a JWKS), which should work at build time, in tests and for agents without network access |
| 2026-12-05 | Network tools' first example is pre-rendered at build time too (only `browser` tools skip it); e2e aborts every non-local request on network-tool pages | Examples use pasted data or `lookup:false`, so they need no fetch; tests must never reach the internet and must show graceful degradation |
| 2026-12-05 | `z.array(z.enum(...))` is a `string-array` field with `options`: toggle chips in the UI, `--days MON,TUE` or repeated flags in the CLI, validated against the options | Day-of-week pickers and similar multi-selects; JSON input was the previous fallback |
| 2026-12-05 | `password-strength` uses `@zxcvbn-ts/core` + `language-common` + `language-en`, loaded dynamically and run in the Worker (`heavy`) | Dictionaries are ~1 MB raw; the patterns found are described by type and length, never by the matched text |
| 2026-12-05 | `validate:registry` rejects unknown field `.meta()` keys and `showWhen` references to missing fields; `verify:tool` runs Biome on the tool folder with warnings as errors | Seven tools used `language` instead of `lang` (silently ignored by the UI), and lint findings had slipped past ticked tools |
| 2026-12-05 | `sql-to-prisma` (also `sql-to-drizzle`) is one tool with a target option; its tests validate Prisma output with `@prisma/prisma-schema-wasm` and type-check Drizzle output against `drizzle-orm` (both devDependencies of core, never shipped) | Generated schemas must work as pasted; the real engines catch relation and API mistakes a golden file can't |
| 2026-12-05 | `protobuf-decoder` uses protobufjs only to parse `.proto` files; decoding is our own reflection-driven reader (`typed.ts`) | protobufjs compiles decoders with `new Function`, which the CSP (no `'unsafe-eval'`) blocks; a property test checks our output equals protobufjs `toObject` on random messages |
| 2026-12-05 | Programmatic pages pass `initialInput` to `ToolWorkspace`, which wins over saved input; content datasets live in `apps/web/src/content/*.json` and are validated by `scripts/content.test.ts` (every entry runs through its tool) | A visitor's last input must not replace the page's subject; a dataset entry that the tool rejects would ship a broken page |
| 2026-12-05 | Cross-platform cron syntax (Quartz, EventBridge, Kubernetes, GitHub Actions) is `cronPlatforms()` in core, tested against `cron-generator`'s output | Page content derived from tool logic stays in core (CLAUDE.md rule 1) |
| 2026-12-05 | `/http-status/<code>/` pages read the http-status tool's dataset through `@toolshed/core/data/*` instead of a separate `src/content/http-status.json` | One source of truth: the tool, the CLI, MCP and the pages can't disagree |
| 2026-12-05 | Regex page snippets come from `regexSnippets()` in core; `scripts/content.test.ts` compiles and runs the Python, Go and Java versions against every example (skipped when a runtime is missing), cross-checks IPs, semver and JSON numbers with real parsers, and guards each pattern against catastrophic backtracking | Copy-pasted regex code is only useful if it works in the reader's language; the guard caught a real exponential pattern (2 s on 26 characters) |
| 2026-12-05 | Programmatic hubs (`/cron/`, `/http-status/`, `/regex/`, `/mime/`, `/chmod/`) are linked from the footer of every page; only modes/extensions with something specific to say get a page (48 chmod modes, 96 extensions) | Crawlable internal links; thin auto-generated pages would hurt the site rather than help it |
| 2026-12-07 | Dynamically imported CJS libraries (`yaml`, `cron-parser`, `cronstrue`) go through `cjsInterop()` (`core/src/lib/interop.ts`); `packages/mcp/test/dist-smoke.test.ts` runs every example through the **bundled** MCP server over stdio and compares with the source output | tsup resolves `yaml` to its CJS build and wraps CJS exports under `default`, so cron/YAML tools failed, or silently fell back to a generic description, only in the CLI/MCP bundles. Source-level tests could not see it |
| 2026-12-07 | Playwright serves `dist` on port 4329 (`E2E_PORT`), not 4321 | With `reuseExistingServer`, a running `pnpm dev` on 4321 was silently reused: no `_headers`, no sitemap, so CSP/PWA/sitemap tests failed (or could pass against the wrong server) |
| 2026-12-07 | Header nav uses short category labels (`nav` in `categories.ts`, full name as `title`) and appears from `lg` up | Full names wrapped to two lines at common laptop widths; below `lg` the ⌘K palette is the navigation |
| 2026-12-07 | npm packages are `toolshed-cli` (bin `toolshed`) and `toolshed-mcp` (bin `toolshed-mcp`), version 0.1.0; `@toolshed/core` and `@toolshed/ui` stay private workspace packages | `toolshed` is taken on npm (unrelated 2022 utilities). Both packages bundle everything with tsup, so all their dependencies are devDependencies and installs pull nothing else (verified by installing the packed tarballs in an empty folder) |
| 2026-12-08 | CI is two GitHub Actions jobs: `check` (lint, types, stale-registry diff, unit, licenses, audit) and `build` (build, budgets, bundled MCP/CLI smoke test, e2e); runs with `TZ=UTC` on Node 24 | Fast feedback on cheap checks; the build job covers what only a built site or bundle can show. Budgets use our own `scripts/check-budgets.ts` (shared with `verify:tool` via `scripts/budgets.ts`) instead of size-limit, because it measures what a tool page actually loads, including lazy chunks |
| 2026-12-08 | `scripts/check-licenses.ts`: permissive allowlist plus named build-time-only exceptions (MPL-2.0 lightningcss/resvg/satori, LGPL libvips, OFL fonts) | None of the exceptions' code ships to users; any new non-permissive or unknown license fails CI |
| 2026-12-08 | The MCP "run_tool matches core" test runs one test per tool | As one test over every example it ran close to Vitest's 5 s limit and timed out under full-suite load (it would on 2-core CI runners) |
| 2026-12-08 | Site deploys as Cloudflare Workers static assets (`wrangler.jsonc` at the root, `assets.directory` = `apps/web/dist`, `auto-trailing-slash`, `404-page`) at `toolshed.pulseapi.workers.dev`, set as Astro `site` | Cloudflare's Git builds now create Workers, not Pages; static assets honour the same `_headers` file (checked live: per-path CSP with `!` detach works) |
| 2026-12-08 | Lighthouse CI runs `@lhci/cli` via `npx` (pinned) against `scripts/serve-dist.ts`, 3 runs per URL, median, asserting the §11 thresholds | Served with the real headers; via `npx` so its large dependency tree stays out of the lockfile, license check and audit |
| 2026-12-08 | `--text-faint` raised to #7f838d (dark) / #6b6c74 (light) and `.link` is always underlined | Lighthouse a11y was 0.92–0.93: faint text was 3.0:1 (AA needs 4.5:1) and inline links differed from text by colour only (WCAG 1.4.1) |
| 2026-12-08 | Project is open source under MIT (copyright Animesh Singh); CLI/MCP read their version from package.json; commits use the GitHub noreply email | Resolves PRD open question 2; `--version` previously printed a hard-coded 0.0.0 |
| 2026-12-08 | Production domain is `toolshed.co.in` (Workers custom domain, zone on Cloudflare); Astro `site`, robots.txt and package homepages use it; the workers.dev URL is disabled | One canonical host; Cloudflare WAF/bot settings on the zone apply to all traffic |
| 2026-12-08 | Connection-string parsing and writing live in `packages/core/src/lib/dsn.ts`, shared by `pg-conn-string-parser` (Postgres depth: sslmode, libpq vs ORM parameters) and `dsn-converter` (MySQL, Redis, MongoDB, Postgres between driver formats); both mask passwords by default and are `sensitive` | One parser, two pages with different search intent; masked by default because these strings are often pasted during screen shares |
| 2026-12-08 | `iam-policy-explainer` evaluates one policy only (explicit deny > allow > implicit deny, statements with a Condition reported as "depends on conditions"); vectors come from the AWS IAM documentation's examples | Conditions need request context the tool doesn't have; multi-policy evaluation (SCPs, boundaries) is out of scope and stated on the page |
| 2026-12-08 | `e164-phone-formatter` uses a small calling-code table and India/NANP rules instead of libphonenumber | libphonenumber metadata is far over the 150 KB chunk budget; Indian numbers starting 7 or 8 are labelled "mobile or landline" rather than guessed |
| 2026-12-08 | CLI pretty output replaces `*Svg` fields with their size; `--json` and `--raw` still return the markup | Same rule as the web OutputView; raw SVG drowned the terminal output |
| 2026-12-08 | MCP Registry entry `io.github.Animesh0764/toolshed` in `packages/mcp/server.json`; `mcpName` in the MCP package.json proves npm ownership; a test keeps name and versions in sync | The registry rejects a publish when server.json and the npm package disagree; a version bump would otherwise forget one of them |
| 2026-12-10 | `smol-toml` (BSD-3-Clause) and `fast-xml-parser` (MIT) added to core, imported dynamically inside `run()` | TOML 1.0 and XML well-formedness are easy to get subtly wrong; both are small and stay out of every other page's JS. XML formatting uses an own tokenizer so text and attributes are never rewritten |
| 2026-12-10 | Security tools in batch 2 verify against generated vectors where no RFC vector exists: CSRs and keys made with OpenSSL, SSH keys with ssh-keygen, AES with NIST SP 800-38A and the GCM spec | Each vector records the command that produced it; expected values come from the reference tool's own output |
| 2026-12-10 | `csr-decoder` and `jwk-pem-converter` reuse the DER parser in `tools/x509-decoder/der.ts` | One ASN.1 reader for all PKI tools; a cross-tool import is acceptable while it has a single owner |
| 2026-12-10 | A tool's `primary` field must not be hidden by `showWhen` for any example | e2e fills the primary input per example; `basic-auth-header` therefore has no primary and the CLI uses `--header` |
| 2026-12-11 | Binary files cross every surface as base64 strings: input fields use `.meta({ widget: "file", accept })`; tools return produced files as `files: [{ name, mimeType, bytes, base64 }]` (`outputFile` in `lib/files.ts`) | Keeps `run()` pure and the same input valid in web, CLI and MCP. The web reads uploads into base64 and builds Blob downloads on click; the CLI reads paths and writes files without overwriting (`--out-dir`); MCP reads absolute paths and writes outputs to a temp folder, returning paths so large files don't fill agent context |
| 2026-12-11 | `pdf-lib` (MIT; its deflate dependency `pako` is MIT AND Zlib, added to the permissive allowlist) for the PDF tools, loaded inside `run()`; PDF tools are `heavy` (Worker) and `sensitive` (no storage, no share links). Output is deterministic: `updateMetadata: false`, object streams on | pdf-lib runs unchanged in browsers and Node with no native deps. PDF-to-image and compression are not offered: both need a renderer/re-encoder pdf-lib lacks |
| 2026-12-11 | New category `files` ("Files & PDF") | PDF tools are general-audience, not developer-specific; a separate category keeps the developer categories focused |
| 2026-12-11 | Agent discovery: `/skill.md` (Agent Skill), `/.well-known/api-catalog` (RFC 9727 linkset), `/.well-known/mcp/server-card.json` (MCP Registry `server.json` plus tool list, following the draft server-card proposal) | Lets agents find and install the CLI/MCP on their own. The server card is generated from `packages/mcp/server.json`, so versions can't drift |
| 2026-12-11 | Intent pages are web-only presets of existing tools at top-level URLs; categories and intents share the `[slug]` route, and a test forbids slug collisions | Short URLs that match searches without duplicating tool logic; the CLI and MCP already expose the underlying tools |
| 2026-12-11 | Indian tax rules live in one table (`lib/india-tax.ts`, FY 2026-27, Income-tax Act 2025); rates that change by notification (PPF, GST) are editable inputs with current defaults | Budgets and quarterly notifications change numbers, not logic; one place to update, and users can override a stale default |
