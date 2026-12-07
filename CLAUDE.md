# CLAUDE.md — Toolshed

Developer tools that run in the browser, the CLI and MCP, all from one typed definition per tool.

**Read first:** `docs/PRD.md` (what & why), `docs/TRD.md` (how; §4 Tool contract is the core), `docs/BACKLOG.md` (what next).

## Commands

- `pnpm i` · `pnpm dev` (web + registry watch) · `pnpm build` · `pnpm test` · `pnpm e2e`
- `pnpm new:tool <slug> --category <c> --runtime pure|network|browser`
- `pnpm verify:tool <slug>` — the Definition of Done for one tool. **Must be green before ticking BACKLOG.**
- `pnpm gen:registry` · `pnpm validate:registry`

## Non-negotiable rules

1. **One definition per tool** in `packages/core/src/tools/<slug>/index.ts` via `defineTool`. Never write tool logic in `apps/web`, `cli` or `mcp`. Those only render or expose the registry.
2. `run()` is pure: no `window`/`document`/`localStorage`/`process`/fs. Time and randomness come from `ctx.now` / `ctx.random`. Network only through `ctx.fetch` and only when `runtime: "network"`.
3. Heavy dependencies are imported dynamically inside `run()`. Never import a heavy library at the top of a tool or in `meta.ts`.
4. A validation _answer_ (bad signature, invalid GSTIN) is an output with `valid:false` + `reasons`, not a thrown error. Throw `ToolError` only for unusable input.
5. Security tools need `references` + `vectors.ts` with RFC/provider vectors. Never "fix" a failing vector by changing the expected value. Find the bug.
6. `sensitive: true` for anything that may hold secrets. Never log or echo inputs (web, CLI errors, MCP errors).
7. Zero third-party scripts on the site. No external `<script src>`. No new `connect-src` hosts except via `runtime: "network"` pages.
8. Respect the budgets in TRD §11. If a tool's chunk is >150KB gz, mark it `heavy: true` and run it in the Worker.
9. Design: Linear/Raycast/Resend quality, dark-first, dense, mono for data. **No** gradient blobs, bento grids, cream backgrounds, glassmorphism or emoji UI. Use tokens from `packages/ui`, never hard-coded colors.
10. SEO content must be specific and accurate (≥300 words, ≥3 FAQ). No filler, and no claims the tool doesn't back up.

## Tool-factory loop

1. Pick the first unchecked item in `docs/BACKLOG.md` (P0 before P1).
2. `pnpm new:tool <slug> …` → implement `run` → examples (≥2, with `expect`) → edge-case tests → vectors (security) → `seo` → related (≥3 existing ids) → custom UI only if AutoForm can't present it well.
3. `pnpm verify:tool <slug>`. Fix until green. Never skip a failing check or loosen a validator to pass.
4. Tick `[x]`, add a line to `apps/web/src/content/changelog.md`, commit `feat(tool): <slug>`.
5. Next item. If blocked (license, unclear spec, a library that won't run in the browser), note it under the item as `> blocked: …` and move on.

## Conventions

- TS strict, ESM, named exports except the tool's `default` export. kebab-case files.
- zod field `.describe()` text is user-facing (labels, CLI help, MCP schema), so write it carefully.
- Tests: Vitest, colocated. E2E: Playwright in `/e2e`, which iterates `registry.json`. Don't hand-write a spec per tool.
- Commits: Conventional Commits. Packages are versioned with Changesets.
- Record architectural decisions in TRD §17.
