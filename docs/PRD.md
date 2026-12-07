# PRD — Toolshed (working name)

> Developer tools that run in your browser, in your terminal, and inside your AI agent.
> Status: Draft v1.0 · Owner: Animesh · Last updated: 2026-12-04
> "Toolshed" is a placeholder. Find-and-replace it once the name and domain are final.

---

## 0. TL;DR

A free, no-signup collection of **developer tools**: formatters, converters, decoders, generators and validators. It's aimed at backend engineers. Its competitors are jellykit.site, it-tools.tech, CyberChef, DevToys and transform.tools. It differs from them in three ways:

1. **Every tool is also an agent tool.** Each tool is written once as a typed function. That single definition becomes a web page, a CLI command (`npx toolshed-cli …`) and an MCP tool that Claude Code, Cursor or Codex can call. No competitor does this.
2. **Backend-first catalog.** It covers what generic kits skip: webhook signature verification (Stripe, GitHub, Razorpay, Slack, Shopify), JWT verification against a JWKS, a cron explainer that shows the next runs in each timezone, a Postgres EXPLAIN visualizer, OpenAPI → TypeScript, curl → code, .env diffing, X.509 decoding and protobuf decoding.
3. **Safe to paste secrets into, and you can check it.** Everything runs client-side. A strict CSP is set per page, a live "0 network requests" counter shows on each tool, and the core is open source. Developers can paste JWTs, env files and webhook secrets without worrying.

There's also a wedge for Indian developers, which no competitor serves: GSTIN validation, UPI deep links and QR codes, IFSC lookup, Razorpay webhooks, and lakh/crore formatting.

**Launch scope:** about 30 polished tools, the web app, CLI and MCP server, plus programmatic SEO. After launch, ship ~10 new tools a week.

---

## 1. Background & insight

- jellykit.site launched around 2026-11-30 and got about 52M views and 207K likes on one X post within 4 days. It has ~546 basic tools and no login, and runs entirely in the browser. It makes money from donations and sponsor slots, with no display ads.
- **Lesson 1:** distribution and framing beat depth. The hook ("college students thank me later"), the no-signup promise and the sheer number of tools made it highly shareable.
- **Lesson 2:** the market is saturated with _generic_ tools. jellykit already has 134 "developer" tools. Competing on count is a losing game.
- **Lesson 3:** the SEO structure works. That means one page per tool at `/tools/<slug>/`, category landing pages, canonical URLs, OG cards, heavy internal linking and ⌘K search.
- **Gap:** no tools site is built for **AI agents** as a first-class client, and none goes deep on **backend/infra** workflows or **Indian payment and tax formats**.

## 2. Goals & non-goals

### Goals (v1)

| #   | Goal                                         | Measure                                                                             |
| --- | -------------------------------------------- | ----------------------------------------------------------------------------------- |
| G1  | Ship a credible, high-quality launch catalog | ≥30 P0 tools live, every one passes the Definition of Done (§9)                     |
| G2  | Make every tool agent-callable               | 100% of `pure`/`network` tools are reachable through the MCP server and the CLI     |
| G3  | Verifiable privacy                           | 0 network requests from the default tool pages (enforced in CI), CSP published      |
| G4  | Viral launch on X                            | 1 launch post + demo video; target ≥1M impressions in week 1 (stretch goal)         |
| G5  | Organic search compounding                   | Indexed tool and programmatic pages; 10K organic sessions/month by month 3 (target) |
| G6  | Sustainable cadence                          | ≥10 new tools per week after launch via the tool-factory loop (§10)                 |

### Non-goals (v1)

- User accounts, login, cloud sync, teams.
- Server-side processing of user input on the website. The hosted API is a separate, clearly labeled product (Phase 3).
- LLM-powered features inside tools (for example "explain this regex with AI"). Revisit after v1.
- Generic non-developer tools (image editors, PDF merging, resume builders). That's jellykit's lane.
- Native desktop or mobile apps. Use the PWA instead.
- i18n. English only for v1.

## 3. Users & jobs-to-be-done

| Persona                                   | Context                                         | Job                                                                                                                                   | What wins them                                       |
| ----------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| **Backend engineer** (primary)            | Debugging prod, integrating APIs, reviewing PRs | "Decode this JWT", "why did this webhook fail its signature check", "when does this cron run in UTC vs IST", "why is this query slow" | Depth, correctness, keyboard speed, safe for secrets |
| **AI-agent user** (primary wedge)         | Using Claude Code, Cursor or Codex              | "Let my agent decode and verify things deterministically instead of guessing"                                                         | MCP install in one command, deterministic outputs    |
| **Student / junior dev** (volume)         | Learning, college projects, interview prep      | "Format JSON", "test regex", "convert timestamp"                                                                                      | Free, fast, no signup, good explanations             |
| **Indian fintech/SaaS dev** (niche wedge) | Building with Razorpay, UPI, GST                | "Validate GSTIN", "make a UPI link and QR", "verify a Razorpay webhook"                                                               | Nobody else has these done well                      |

**Example top tasks:**

1. Paste a JWT → see the header and claims, readable expiry ("expires in 3h 12m"), and verify the signature with a secret or JWKS URL.
2. Paste a webhook body, headers and secret → find out which provider scheme matched and whether it's valid. If not, see exactly why (timestamp tolerance? body whitespace?).
3. Type `*/15 9-18 * * 1-5` → read it in plain English and see the next 10 runs in IST and UTC.
4. Paste EXPLAIN ANALYZE JSON → see a tree that flags the slowest node, bad row estimates and seq scans.
5. In Claude Code: "verify this Stripe signature" → the agent calls `run_tool("webhook-signature-verifier", …)` and gets a deterministic result.

## 4. Product principles

1. **One definition, four surfaces:** web page, CLI, MCP and (later) API all come from one typed tool definition. No tool is web-only unless it genuinely needs the DOM.
2. **Correct beats many.** Security and crypto tools must pass published test vectors (RFCs and provider docs). Better to have 30 correct tools than 300 sloppy ones.
3. **Zero trust needed:** runs locally, no requests unless the user explicitly triggers a fetch to a URL they typed. Privacy is shown in the product, not just claimed.
4. **Keyboard-first and instant:** ⌘K to any tool, output updates live as you type, ⌘↵ to run heavy tools, one key to copy. Under 100ms perceived latency for pure tools.
5. **Explains, not just transforms:** every output has a human-readable layer (for example, a cron in plain English, JWT `exp` as relative time, EXPLAIN hotspots).
6. **Taste:** Linear, Raycast and Resend are the benchmarks. Dark by default, dense, monospace data and quiet chrome. **No** cream backgrounds, gradient blobs, bento grids or AI-default looks.

## 5. Scope — features

### 5.1 Web app

**F1. Home** (`/`)

- Hero: one line of positioning, a ⌘K search box with focus on load, and a row showing "Works in: Browser · CLI · Claude Code / Cursor (MCP)".
- Sections: Most used, New this week, Categories (list layout, not bento), "Use it from your agent" with an install snippet.
- A sponsor slot in the footer area (§7).

**F2. Command palette (⌘K / Ctrl+K / `/`)**

- Available on every page. Fuzzy search over tool name, keywords, aliases and category.
- Recents and favorites show first when the query is empty.
- `Enter` opens the tool, `⌘Enter` opens it in a new tab.
- Also accepts _pasted content_ and suggests tools (content sniffing, P1). For example, pasting `eyJ…` suggests the JWT Decoder, pasting a `* * * * *` pattern suggests the Cron Explainer, and pasting `{` suggests the JSON tools.

**F3. Tool page** (`/tools/<slug>/`)

- Layout: header (name, one-line description, favorite star, share, "Use in CLI/MCP" popover) → **two-pane workspace** (input left, output right; stacked on mobile) → explainer content below the fold (what it does, how it works, examples, FAQ, related tools).
- Inputs: a code editor (CodeMirror 6) for text and code, form controls for options, and a file drop zone where relevant.
- Output: a read-only editor or a structured view (tree/table/badges), copy and download buttons, and an inline error with line and column where possible.
- **Live mode** (debounced 150ms) for cheap tools. **Run mode** (⌘↵) for heavy ones (bcrypt, large diffs, curl conversion).
- **Status bar:** runtime badge (`runs locally`), a live **network request counter** ("0 requests") and execution time ("4.2 ms").
- **Examples dropdown:** load a sample input in one click. Samples come from the tool's `examples`, which are also its tests.
- **Share:** encodes input and options in the URL **fragment** (`#s=…`), which is never sent to a server. Disabled by default for `sensitive` tools, with a warning if the user turns it on.
- **"Use in CLI/MCP" popover:** the exact `npx toolshed-cli <slug> …` command for the current input (secrets redacted), plus an MCP `run_tool` JSON example.

**F4. Category pages** (`/<category>/`): an intro paragraph, a list of tools with one-liners, and popular tasks.

**F5. Programmatic SEO pages** (§6.3): `/cron/<expression-slug>/`, `/http-status/<code>/`, `/regex/<pattern-slug>/`, `/mime/<ext>/` and `/chmod/<mode>/`.

**F6. Local state** (no account)

- Favorites, recents and theme are stored in localStorage.
- Per-tool last input is persisted only for non-sensitive tools. Sensitive tools never persist anything.
- A "Clear all local data" button in settings.

**F7. PWA / offline:** installable, with the shell and visited tools available offline.

**F8. Keyboard shortcuts**

| Keys    | Action                          |
| ------- | ------------------------------- |
| ⌘K, `/` | Command palette                 |
| ⌘↵      | Run (run mode)                  |
| ⌘⇧C     | Copy primary output             |
| ⌘⇧S     | Copy share link (non-sensitive) |
| ⌘⇧E     | Load next example               |
| ⌘⇧X     | Clear input                     |
| ?       | Shortcut help                   |

**F9. Agent landing page** (`/agents/`): MCP install for Claude Code, Cursor, Codex and Windsurf, a CLI guide, a demo GIF, and a link to `llms.txt`.

**F10. `/llms.txt` and `/llms-full.txt`:** a machine-readable index of all tools with their input schemas, so LLMs and crawlers can discover them.

**F11. Changelog** (`/changelog/`): weekly tool drops. Doubles as SEO and content for X.

### 5.2 CLI — `npx toolshed-cli`

- `toolshed <slug> [primary-input] [--option value]`, for example `toolshed jwt-decoder eyJ…`, or `cat payload.json | toolshed json-formatter -` .
- `toolshed list [--category x]`, `toolshed search <query>`, `toolshed describe <slug>`.
- Output: pretty by default with color on a TTY, `--json` for machine-readable output, and exit code 1 on validation failure (for example, a bad signature). That makes it usable in scripts and CI.
- Aliases: `toolshed jwt`, `toolshed cron`, and so on (from `aliases`).

### 5.3 MCP server — `toolshed-mcp`

- Install in Claude Code: `claude mcp add toolshed -- npx -y toolshed-mcp`
- **Default mode (meta-tools, to avoid flooding the agent's context):**
  - `search_tools(query, category?)` → `[{id, name, description}]`
  - `describe_tool(id)` → full JSON Schema for input and output, plus examples
  - `run_tool(id, input)` → structured output
- **Direct mode:** `--expose jwt-decoder,cron-explainer` or `--category security` registers those tools directly as first-class MCP tools with their own schemas.
- Deterministic and runs locally. No telemetry by default.

### 5.4 Hosted API + remote MCP (Phase 3, not in launch)

- `POST https://api.<domain>/v1/tools/<id>` and a remote MCP endpoint at `https://api.<domain>/mcp`.
- Free tier rate-limited by IP. Paid API keys for higher limits. Clearly labeled as server-side processing.

## 6. Catalog, IA & SEO

### 6.1 Categories (v1)

| Slug         | Name                  | Examples                                                                |
| ------------ | --------------------- | ----------------------------------------------------------------------- |
| `json-data`  | JSON & Data           | formatter, JSON→TS/Zod/Go, YAML↔JSON, JSON diff                         |
| `encoding`   | Encoding & Conversion | Base64, URL encode, number base, timestamp                              |
| `security`   | Security & Crypto     | JWT, hashes, HMAC, bcrypt, keys, X.509, webhook verify                  |
| `backend`    | Backend & Infra       | cron, curl→code, EXPLAIN, SQL format, .env, CIDR, chmod, docker→compose |
| `api`        | APIs & HTTP           | OpenAPI→TS, HTTP status, query string, headers                          |
| `text-regex` | Text & Regex          | regex tester, diff, case converter                                      |
| `generators` | Generators            | UUID/ULID, secrets, Lorem JSON / fake data                              |
| `india`      | India Stack           | GSTIN, UPI link/QR, IFSC, lakh/crore                                    |

### 6.2 Launch catalog

The full list with priorities lives in `docs/BACKLOG.md`. **P0 = needed for launch (~30). P1 = weeks 1–4 after launch.**

### 6.3 SEO strategy

- **URLs:** `/tools/<slug>/` (canonical), `/<category>/`, plus the programmatic patterns below. Slugs match search terms ("jwt-decoder", not "jwt-tool").
- **Per tool page:** unique `<title>` (≤60 chars, pattern `<Tool name> — <benefit> | Toolshed`), meta description (120–160 chars), one H1, ≥300 words of explainer content below the tool, ≥3 FAQs, ≥3 related tools, JSON-LD (`SoftwareApplication`, `FAQPage`, `BreadcrumbList`), and a build-generated OG image.
- **Programmatic pages (the long-tail moat), each a real working page rather than thin content:**
  - `/cron/every-5-minutes/`, `/cron/0-9-*-*-1-5/` → the cron explainer pre-filled with that expression, plus plain English, next runs and common variants. Start with ~150 curated expressions.
  - `/http-status/<code>/` → meaning, when to use it, framework snippets (Express/Go/FastAPI). ~65 pages.
  - `/regex/<name>/` (email, IPv4, UUID, Indian mobile, PAN, GSTIN…) → the tester pre-filled with test cases. ~60 pages.
  - `/mime/<ext>/`, `/chmod/<mode>/` → ~100 pages each.
- **Internal linking:** related tools, category breadcrumbs, a "people also use" block, and changelog links.
- **Technical:** sitemap index, robots.txt, canonical tags, no JS needed for content (static HTML), Core Web Vitals green.

## 7. Monetization

| Stream                  | When    | Notes                                                                                                                                                                                                                                 |
| ----------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sponsor slots           | Launch  | One clearly labeled slot per page (category-targeted, for example an auth provider on the security pages). A static image and link with UTM tags. **No third-party scripts.** Self-serve "Your brand here" contact via email or X DM. |
| Donations               | Launch  | GitHub Sponsors / Buy Me a Coffee.                                                                                                                                                                                                    |
| Hosted API + remote MCP | Phase 3 | Free tier plus paid keys (INR and USD pricing).                                                                                                                                                                                       |
| Pro / Teams (maybe)     | Later   | Saved workspaces, team-shared snippets. Only if demand shows up.                                                                                                                                                                      |

Sponsor pricing is set after we have 30 days of traffic data.

## 8. Launch & distribution

**Pre-launch (week −1)**

- Teaser posts on X: "building the dev tools site your AI agent can use", plus 2–3 short clips of individual tools (EXPLAIN visualizer, webhook verifier).
- Get @toolshed / `toolshed` on npm and X (or choose the final name to match).

**Launch day**

- **Main post:** a 30–45s video. Open with the web tool, then cut to Claude Code calling the same tool through MCP mid-task. Hook options:
  - "I built 30 dev tools. Your AI agent can use all of them."
  - "Every dev tools site is for humans. This one is also for Claude Code."
- Reply thread: the install command, the privacy proof (CSP + 0-requests counter), the India stack tools, and the GitHub link.
- Show HN (lead with the privacy and agent angle), r/webdev, r/node, r/golang, dev.to, Indian dev communities and Discords, Product Hunt (a separate day).

**Post-launch**

- Weekly "N new tools" drops (X thread + changelog). Each tool gets a 10–20s clip.
- Programmatic SEO rollout in waves of about 100 pages.

## 9. Definition of Done — per tool

A tool is shippable only if **all** of these hold. CI enforces every item that can be automated.

- [ ] The definition passes registry validation (meta fields, SEO lengths, ≥3 FAQ, ≥3 related, ≥2 examples, keywords).
- [ ] The core function has unit tests. Each `example` runs as a golden test. Crypto/security tools pass the referenced test vectors.
- [ ] The web page renders, the example runs and there are no console errors (Playwright).
- [ ] **0 network requests** during the example run (Playwright), unless `runtime: "network"`.
- [ ] The CLI works with both `--json` and pretty output. The MCP `run_tool` returns output that matches the schema.
- [ ] Errors are human-readable with a hint, plus line and column for parse errors.
- [ ] Sensitive tools: no persistence, sharing off by default, the "Paste-safe" badge shown.
- [ ] Lighthouse ≥95 for performance, accessibility, best practices and SEO. Initial JS within budget (TRD §11).
- [ ] Keyboard: reachable through ⌘K, ⌘↵/⌘⇧C work, focus states visible.

## 10. Success metrics

- **North star:** weekly tool runs (anonymous count per tool ID, no input data) across web + CLI + MCP.
- **Acquisition:** X impressions at launch; organic sessions per month; indexed pages.
- **Agent adoption:** npm weekly downloads of `toolshed-mcp` and `toolshed-cli`; GitHub stars.
- **Engagement:** runs per session; share of returning visitors; ⌘K usage rate.
- **Quality:** zero correctness bugs open on security tools for more than 48h; CWV pass rate 100%.
- **Revenue (Phase 2+):** sponsor fill rate; MRR from the API.

Targets (assumptions to revisit after launch): week 1 ≥1M X impressions and ≥50K visitors; month 1 ≥2K MCP/CLI weekly downloads; month 3 ≥10K organic sessions/month and ≥150 tools.

## 11. Roadmap

| Phase                   | Scope                                                                                                                                                                    | Exit criteria                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| **M0 — Foundation**     | Monorepo, tool contract, registry, auto-UI, tool page template, ⌘K, CI gates, 3 reference tools (JSON formatter, JWT decoder, Cron explainer) end-to-end on all surfaces | All 3 pass the DoD, deployed to a preview URL |
| **M1 — Launch catalog** | ~30 P0 tools via the tool-factory loop, home/category/agents pages, OG images, PWA, sponsor slot, analytics                                                              | DoD green for all P0, Lighthouse ≥95          |
| **M2 — Launch**         | npm publish for CLI and MCP, launch video, posts                                                                                                                         | Live on the domain, launch posted             |
| **M3 — SEO & cadence**  | Programmatic pages (cron/http-status/regex/mime/chmod), P1 tools, content sniffing in ⌘K                                                                                 | 500+ indexed pages, 100+ tools                |
| **M4 — API**            | Hosted API + remote MCP, API keys, billing                                                                                                                               | First paid API customer                       |

## 12. Risks & mitigations

| Risk                                             | Mitigation                                                                                                      |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Saturated market, launch flops                   | Lead with the agent/MCP angle (new) instead of tool count; India wedge; launch content prepared in advance      |
| A correctness bug in a crypto tool damages trust | RFC and provider test vectors in CI; mark experimental tools `beta`; a public "report a bug" link on every tool |
| Copycats (jellykit adds MCP)                     | Speed plus depth on backend tools; open-source community; programmatic SEO head start                           |
| Heavy dependencies slow pages                    | Lazy-load per tool, per-page JS budgets enforced in CI                                                          |
| MCP context bloat annoys users                   | Meta-tool default mode; direct mode is opt-in                                                                   |
| Sponsor scripts break the privacy claim          | Policy: static image and link only, never third-party JS                                                        |
| Dataset licensing (IFSC etc.)                    | Use permissively licensed sources only; check the license before bundling; attribute                            |
| Name/npm collisions                              | Check the domain, npm and X handle before M2                                                                    |

## 13. Open questions

1. Final name and domain (check npm scope + X handle together).
2. Open-source scope: recommendation is MIT for `core`, `cli` and `mcp`, with the site source also public. Is that okay?
3. Analytics: Plausible vs Umami vs Cloudflare Web Analytics (all cookieless). Needs custom events for `tool_run`.
4. Does the IFSC lookup bundle the dataset (bigger, offline) or fetch it (`runtime: network`)?
5. Hindi/regional language pages for the India tools in M3?
