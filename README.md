# Toolshed

**Developer tools that run locally, in your browser, your terminal and your AI agent.**

[toolshed.co.in](https://toolshed.co.in) · [`toolshed-cli`](https://www.npmjs.com/package/toolshed-cli) · [`toolshed-mcp`](https://www.npmjs.com/package/toolshed-mcp) · [Changelog](https://toolshed.co.in/changelog/)

![Toolshed home page](docs/images/home.png)

120 tools for the things developers paste into random websites every day: JWTs, cron expressions, JSON, webhook signatures, hashes, certificates, .env files, SQL, regexes and more. Each tool is written once and works in three places:

- **Website:** every tool runs in your browser. Nothing you paste is uploaded, and each tool page shows a live count of its network requests (0 for all but two tools, which look things up only when you ask).
- **CLI:** `npx toolshed-cli <tool>` gives the same output in your terminal and scripts, with exit codes you can use in CI.
- **MCP server:** Claude Code, Cursor and other agents call the same tools for exact answers instead of guessing what a token, cron schedule or signature means.

<table>
<tr>
<td><img src="docs/images/jwt-decoder.png" alt="JWT decoder verifying an HS256 token"></td>
<td><img src="docs/images/cron-explainer.png" alt="Cron explainer showing next runs in UTC and Asia/Kolkata"></td>
</tr>
</table>

## Use it

### In the browser

Open [toolshed.co.in](https://toolshed.co.in) and press `⌘K` (or `Ctrl K`) to find a tool. Pages work offline once visited, and share links carry their input in the URL fragment, which browsers never send to the server. Tools that handle secrets turn share links off.

### In the terminal

```sh
npx toolshed-cli list                                          # every tool
npx toolshed-cli jwt "$TOKEN" --key "$JWT_SECRET"              # exit code 1 if the signature is invalid
cat payload.json | npx toolshed-cli json - --sort-keys
npx toolshed-cli cron "0 9 * * 1-5" --schedule-timezone Asia/Kolkata
npx toolshed-cli gstin 27AAPFU0939F1ZV
```

Install it globally with `npm i -g toolshed-cli` and the command is `toolshed`. Input can be text, `-` for stdin or `@path` for a file. Every tool takes `--help`; `--json` prints the full structured output and `--raw` only the main result.

Exit codes: `0` ok · `1` a valid answer of "no" (bad signature, invalid GSTIN) · `2` bad input · `3` tool error · `4` network error.

### In your AI agent (MCP)

```sh
# Claude Code
claude mcp add toolshed -- npx -y toolshed-mcp
```

Cursor and other MCP clients:

```json
{ "mcpServers": { "toolshed": { "command": "npx", "args": ["-y", "toolshed-mcp"] } } }
```

By default the server registers three small tools, `search_tools`, `describe_tool` and `run_tool`, so all 120 tools cost very little context. Options:

| Flag | What it does |
|---|---|
| `--expose jwt-decoder,cron-explainer` | also register these tools directly |
| `--category security,backend` | register every tool in these categories directly |
| `--all` | register every tool directly (uses a lot of context) |
| `--allow-network` | let the two network tools (IFSC lookup, JWKS verify) make requests; off by default |

Inputs that may hold secrets are never logged or echoed in errors. More at [toolshed.co.in/agents](https://toolshed.co.in/agents/).

Both packages need Node.js 20 or later.

## Tools

| Category | Tools |
|---|---|
| **JSON & Data** | JSON formatter, JSON diff, JSON Schema validator, JSONPath tester, JSON ↔ CSV, YAML ↔ JSON, TOML ↔ JSON, JSONC to JSON, XML formatter and XML to JSON, JSON to SQL INSERT, JSON to TypeScript / Zod / Go struct / JSON Schema, Go struct to TypeScript |
| **Security & Crypto** | JWT decoder, JWT encoder, JWT verify with JWKS, webhook signature verifier (Stripe, GitHub, Slack, Shopify, Svix), HMAC, hashes (MD5 to SHA-3), bcrypt, key pair generator, X.509 decoder, TOTP, password strength, secret generator, AWS IAM policy explainer, AES encrypt/decrypt (OpenSSL compatible), JWK ↔ PEM, CSR decoder, SSH key fingerprints, CSP evaluator |
| **Backend & Infra** | cron explainer and generator, Postgres EXPLAIN visualizer, SQL formatter, SQL to Prisma / Drizzle, curl to code, docker run to Compose, .env converter and diff, Kubernetes YAML validator, nginx formatter, CIDR calculator, chmod, semver, Redis commands, protobuf decoder, log timestamp normalizer, Postgres connection strings, connection string converter (MySQL, Redis, MongoDB), AWS ARN parser, GitHub Actions cron, Dockerfile linter, Conventional Commits linter, S3 / R2 / GCS presigned URL decoder |
| **APIs & HTTP** | OpenAPI to TypeScript, HTTP status codes, HTTP headers analyzer, CORS debugger, HAR viewer, GraphQL formatter, query string parser, URL parser, MIME lookup, user-agent parser, Basic auth header, cookie / Set-Cookie parser, robots.txt tester |
| **Encoding** | base64, base32, hex, URL encoding, number bases, Unix timestamps, time zone converter, color converter and contrast checker, ISO 8601 durations, byte sizes (KB vs KiB), transfer time calculator, CSS units (px, rem, em, vw) |
| **Text & Regex** | regex tester, text diff, case converter, string escape, Unicode inspector, Markdown table generator, slugify, word and character counter, line tools (sort, dedupe, trim), glob tester |
| **Generators** | UUID v4 / v7 / ULID, fake data from a JSON Schema, QR codes, .gitignore generator and tester, ASCII tree from file paths |
| **Files & PDF** | merge, split, rotate, reorder / delete pages, watermark, JPG / PNG to PDF, PDF info (all on your device; the CLI and MCP take file paths) |
| **India** | income tax (new vs old regime, FY 2026-27), GST, EMI, SIP, FD and RD, PPF, HRA exemption and CTC-to-in-hand salary calculators, GSTIN validator, PAN validator, IFSC lookup, UPI payment link and QR, UPI ID validator, E.164 phone formatter, lakh / crore formatting |

The site also has reference pages built from the same tools: [cron schedules](https://toolshed.co.in/cron/), [HTTP status codes](https://toolshed.co.in/http-status/), [regex patterns](https://toolshed.co.in/regex/), [MIME types](https://toolshed.co.in/mime/) and [chmod modes](https://toolshed.co.in/chmod/).

## Why trust the output

- **Tested against the specs.** Security tools are checked against RFC and provider test vectors (JWT, HMAC, TOTP, webhook signatures and more). Every tool's examples are checked against their expected output in unit tests, run in a real browser under the production CSP, and run through the published MCP bundle, whose output must match the source.
- **Local by default.** The site sends a strict Content-Security-Policy that blocks connections to other sites on every page except the two lookup tools, and loads no third-party scripts. The CLI and MCP server make no network requests unless a tool's job is a lookup (and MCP needs `--allow-network` for that).
- **Fast.** Each tool page loads under 90 KB of compressed JavaScript, and Lighthouse runs in CI on every push.

## How it works

Each tool is one TypeScript file, `packages/core/src/tools/<slug>/index.ts`, made with `defineTool`: a zod input and output schema, a pure `run()` function, examples with expected output, and the page's documentation. From that file:

- the website builds the form, output view, SEO page and social image,
- the CLI derives flags and `--help` from the zod schema,
- the MCP server derives the tool's JSON Schema and description.

| Path | What |
|---|---|
| `packages/core` | `defineTool`, the tools, the generated registry, schema introspection, search |
| `packages/ui` | React components: `ToolWorkspace`, `AutoForm`, `OutputView`, `CommandPalette`, design tokens |
| `packages/cli` | the `toolshed` binary |
| `packages/mcp` | the `toolshed-mcp` stdio server |
| `apps/web` | the Astro static site |
| `scripts` | `new-tool`, `verify-tool`, registry generation, CSP headers, budget and license checks |
| `e2e` | Playwright suites that run every tool from `registry.json` under the real CSP |

## Contributing

Bug reports and tool ideas are welcome in [issues](https://github.com/Animesh0764/toolshed/issues). To work on the code you need Node.js 24 and pnpm.

```sh
pnpm i
pnpm dev                      # registry watch + site on http://localhost:4321
pnpm test                     # unit, golden, RFC vectors, CLI and MCP tests
pnpm build                    # registry, CLI and MCP bundles, static site and _headers
pnpm e2e                      # Playwright against the built site
```

Try the CLI and MCP server from source:

```sh
pnpm toolshed cron "*/15 9-18 * * 1-5" --timezones UTC --timezones Asia/Kolkata
claude mcp add toolshed-dev -- pnpm --dir "$PWD" mcp
```

Adding a tool:

```sh
pnpm new:tool base64 --category encoding --runtime pure
# implement run → examples (with expect) → tests → vectors for security tools → seo → related
pnpm verify:tool base64       # must pass before the tool is done
```

Read [`CLAUDE.md`](CLAUDE.md) for the rules every tool follows, then [`docs/PRD.md`](docs/PRD.md), [`docs/TRD.md`](docs/TRD.md) and [`docs/BACKLOG.md`](docs/BACKLOG.md).

## License

[MIT](LICENSE) © Animesh Singh
