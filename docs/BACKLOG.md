# Tool Backlog

> The agent loop works top to bottom: first unchecked P0, then P1. Tick `[x]` only after `pnpm verify:tool <slug>` is green.
> Runtime: `pure` (all surfaces) · `network` (user-triggered fetch) · `browser` (web only). `S` = sensitive. `H` = heavy (Worker).

## M0 - Reference tools (build these first, end to end)

- [x] `json-formatter` - JSON & Data · pure - format/validate/minify/sort keys, error line:col
- [x] `jwt-decoder` - Security · pure · S - decode header/claims, exp/iat/nbf as relative time, verify HS*/RS*/ES*/EdDSA with secret/PEM/JWK
- [x] `cron-explainer` - Backend · pure - plain English, next N runs in multiple timezones, warnings

### M0 - Foundation still to do

Done: monorepo, tool contract, registry gen/validation, golden/vector tests, CLI, MCP (meta + direct mode), Astro site (home, category, tool, agents, privacy, changelog, llms.txt, sitemap, JSON-LD), per-path CSP `_headers` with script hashes, Playwright suites under the real CSP, `new:tool` and `verify:tool`.

- [x] Code editor: `CodeArea` (textarea + line gutter + error-line marker) instead of CodeMirror; see TRD §17
- [x] Web Worker runner for `heavy: true` tools (`lib/worker-runner.ts`), 10 s timeout; CLI/MCP run heavy tools in a worker thread with the same limit (`@toolshed/core/node`)
- [x] OG images (satori + resvg at build), `/og/<slug>.png`
- [x] PWA: manifest, icons and a hand-written service worker (offline for visited tools); see TRD §17
- [x] Share links: lz-string compression
- [x] `pnpm dev` registry watch mode (`scripts/dev.ts`)
- [x] CI: GitHub Actions (`.github/workflows/ci.yml`): lint, types, stale-registry check, unit tests, license check, `pnpm audit`, build, bundle budgets (`pnpm check:budgets`, instead of size-limit), bundled MCP/CLI smoke test, e2e
- [x] Lighthouse CI on home + 5 sample tools (TRD §11: ≥ 95 each, LCP ≤ 1.5 s). `lighthouserc.json`, step in the CI `build` job; first run: every category ≥ 0.96, LCP ≈ 1.05 s. Needed the faint-text contrast and inline-link underline fixes.
- [x] Cloudflare deploy: Workers static assets (`wrangler.jsonc`), builds from `main`, served at https://toolshed.co.in (custom domain; workers.dev URL disabled)
- [ ] Cloudflare preview deploys for pull requests
- [x] Palette: lazy-load MiniSearch only when ⌘K opens (saves ~7 KB gz of initial JS)

## P0 - Launch catalog

### JSON & Data

- [x] `json-to-typescript` - pure - interfaces/types from sample JSON
- [x] `json-to-zod` - pure - zod schema from sample JSON
- [x] `json-to-go-struct` - pure - Go structs with json tags
- [x] `yaml-json` - pure - YAML ↔ JSON, multi-doc
- [x] `json-diff` - pure - semantic diff, ignores key order
### Encoding

- [x] `base64` - pure - text ↔ base64/base64url (file mode = browser sub-feature)
- [x] `url-encoder` - pure - encode/decode component vs URI
- [x] `timestamp-converter` - pure - unix s/ms/µs/ns ↔ ISO/RFC2822/relative, multi-TZ
- [x] `number-base` - pure - bin/oct/dec/hex/base36, BigInt
### Security

- [x] `webhook-signature-verifier` - pure · S - Stripe/GitHub/Razorpay/Slack/Shopify/generic + diagnostics (**flagship**)
- [x] `hash-generator` - pure - MD5/SHA-1/SHA-2/SHA-3, hex/base64
- [x] `hmac-generator` - pure · S - HMAC SHA-1/256/384/512
- [x] `bcrypt` - pure · S · H - hash + verify, cost 4–14
- [x] `x509-decoder` - pure - PEM/DER, chain, SANs, expiry countdown, fingerprints
- [x] `keypair-generator` - pure · S - RSA/ECDSA/Ed25519 → PEM + JWK
- [x] `secret-generator` - pure · S - passwords/API keys/hex/base64 secrets, entropy
### Backend & Infra

- [x] `pg-explain-visualizer` - pure - EXPLAIN ANALYZE JSON → tree + hotspots (**flagship**)
- [x] `sql-formatter` - pure - PostgreSQL default, other dialects
- [x] `curl-converter` - pure · H - curl → fetch/axios/Go/Python/Node
- [x] `env-diff` - pure · S - compare two .env files, values masked
- [x] `env-converter` - pure · S - .env ↔ JSON ↔ k8s Secret/ConfigMap ↔ docker -e
- [x] `docker-run-to-compose` - pure - `docker run …` → compose YAML
- [x] `cidr-calculator` - pure - IPv4/IPv6 ranges, contains check
- [x] `chmod-calculator` - pure - symbolic ↔ octal
### APIs & HTTP

- [x] `openapi-to-ts` - pure · H - OpenAPI 3.0/3.1 → TS types (spike first)
- [x] `http-status` - pure - lookup + meaning + framework snippets
- [x] `query-string-parser` - pure - parse/build, nested + arrays
### Text & Regex

- [x] `regex-tester` - pure · H - matches, groups, replace preview, timeout guard
- [x] `text-diff` - pure - side-by-side + unified
### Generators

- [x] `uuid-generator` - pure - v4/v7/ULID, bulk, decode timestamp
### India Stack

- [x] `gstin-validator` - pure - structure + checksum + state
- [x] `upi-link-generator` - pure - upi:// link + SVG QR
- [x] `indian-number-format` - pure - lakh/crore, number ↔ words

## P1 - Weeks 1–4 after launch

- [x] `jwks-verify` - Security · network · S - verify JWT against a JWKS URL
- [x] `jwt-encoder` - Security · pure · S - sign test tokens
- [x] `ifsc-lookup` - India · network - bank/branch from IFSC
- [x] `pan-validator` - India · pure - format + entity type
- [x] `cron-generator` - Backend · pure - build cron from a UI
- [x] `timezone-converter` - Encoding · pure - meeting-time grid, IST-first
- [x] `protobuf-decoder` - Backend · pure - raw wire + .proto typed decode
- [x] `case-converter` - Text · pure - camel/snake/kebab/pascal/constant
- [x] `json-to-csv` / `csv-to-json` - JSON & Data · pure
- [x] `jsonpath-tester` - JSON & Data · pure - JSONPath + jq-like queries
- [x] `json-schema-validator` - JSON & Data · pure - validate data against a schema (ajv)
- [x] `json-to-json-schema` - JSON & Data · pure
- [x] `graphql-formatter` - APIs · pure
- [x] `har-viewer` - APIs · pure - summarize HAR files (timings, sizes)
- [x] `http-headers-analyzer` - APIs · pure - paste response headers → security/caching review
- [x] `cors-debugger` - APIs · pure - paste request + response headers → why CORS fails
- [x] `user-agent-parser` - APIs · pure
- [x] `semver-checker` - Backend · pure - does version X satisfy range Y
- [x] `redis-command-explainer` - Backend · pure - complexity + notes per command
- [x] `k8s-yaml-validator` - Backend · pure - schema-lint common resources
- [x] `nginx-config-formatter` - Backend · pure
- [x] `log-timestamp-normalizer` - Backend · pure - mixed log formats → ISO UTC
- [x] `go-struct-to-ts` - JSON & Data · pure
- [x] `sql-to-prisma` / `sql-to-drizzle` - Backend · pure - CREATE TABLE → schema
- [x] `base32` / `hex-encoder` - Encoding · pure
- [x] `unicode-inspector` - Text · pure - code points, invisible chars, homoglyphs
- [x] `string-escape` - Text · pure - JSON/JS/Go/SQL/HTML escaping
- [x] `fake-data-generator` - Generators · pure - JSON from schema (Indian names/phones option)
- [x] `totp-generator` - Security · pure · S - TOTP codes from a secret (RFC 6238 vectors)
- [x] `password-strength` - Security · pure · S - zxcvbn-style estimate

- [x] `mime-lookup` - APIs · pure - extension ↔ MIME type (mime-db), Content-Type advice; powers /mime/ pages

## P2 - Batch 1 (2026-12-08)

- [x] `color-converter` - Encoding · pure - hex/RGB/HSL/OKLCH/named, WCAG contrast
- [x] `qr-generator` - Generators · pure - text, URL, Wi-Fi, email, phone, SMS to SVG QR
- [x] `pg-conn-string-parser` - Backend · pure · S - Postgres URL ↔ key/value ↔ PG* env ↔ JDBC
- [x] `dsn-converter` - Backend · pure · S - MySQL, Postgres, Redis, MongoDB connection strings between driver formats
- [x] `aws-arn-parser` - Backend · pure - ARN parts, resource types, validation
- [x] `iam-policy-explainer` - Security · pure - plain English, risky patterns, allow/deny check for an action
- [x] `github-actions-cron` - Backend · pure - GitHub schedule rules, UTC conversion, next runs
- [x] `gitignore-generator` - Generators · pure - combine curated templates
- [x] `markdown-table-generator` - Text · pure - CSV/TSV/JSON ↔ Markdown table
- [x] `e164-phone-formatter` - India · pure - phone numbers to E.164, India-first
- [x] `upi-vpa-validator` - India · pure - UPI ID format and the app/bank behind the handle

## P2 - Batch 2 (2026-12-10)

- [x] `xml-formatter` - JSON & Data · pure - format, minify, validate with line/column; XML → JSON
- [x] `toml-json` - JSON & Data · pure - TOML ↔ JSON with date and table notes
- [x] `jsonc-to-json` - JSON & Data · pure - strip comments and trailing commas (tsconfig, VS Code settings)
- [x] `json-to-sql-insert` - JSON & Data · pure - JSON array → INSERT for Postgres, MySQL, SQLite
- [x] `url-parser` - APIs · pure - URL parts, decoded query params, punycode hosts
- [x] `aes-encrypt-decrypt` - Security · pure - AES-GCM / AES-CBC with a key or PBKDF2 passphrase (Web Crypto)
- [x] `ssh-key-fingerprint` - Security · pure - SHA256/MD5 fingerprints, type and size of an OpenSSH public key
- [x] `jwk-pem-converter` - Security · pure - JWK ↔ PEM, public and private
- [x] `csr-decoder` - Security · pure - PKCS#10 CSR subject, SANs, key, signature check
- [x] `basic-auth-header` - APIs · pure - build and decode Authorization: Basic
- [x] `csp-evaluator` - Security · pure - grade a Content-Security-Policy and suggest fixes
- [x] `cookie-parser` - APIs · pure - Set-Cookie / Cookie attributes explained, with warnings
- [x] `robots-txt-tester` - APIs · pure - test a URL against robots.txt with Google's matching rules
- [x] `dockerfile-linter` - Backend · pure - common Dockerfile mistakes
- [x] `glob-tester` - Text · pure - test glob patterns against paths
- [x] `commit-message-linter` - Backend · pure - Conventional Commits check and the version bump
- [x] `s3-presigned-url-decoder` - Backend · pure - bucket, key, expiry, signer of a SigV4 presigned URL
- [x] `iso8601-duration` - Encoding · pure - PT1H30M ↔ seconds and plain English
- [x] `slugify` - Text · pure - URL slugs with transliteration
- [x] `text-stats` - Text · pure - words, characters, lines, bytes, reading time, token estimate
- [x] `line-tools` - Text · pure - sort, dedupe, reverse, trim, number lines
- [x] `byte-size-converter` - Encoding · pure - KB vs KiB, bits vs bytes
- [x] `css-unit-converter` - Encoding · pure - px, rem, em, vw, pt
- [x] `ascii-tree` - Generators · pure - paths → tree diagram

## P2 - Ideas pool

`kafka-config-explainer`, `mermaid-live`, `svg-optimizer` (browser), `image-to-base64` (browser), `aadhaar-format-masker` (mask only, never validate or store), `ist-business-days`, `razorpay-order-mock`.

## Programmatic page datasets (M3)

- [x] `src/content/cron.json` - ~150 expressions (every-N-minutes, hourly, weekdays, month ends, common k8s/GitHub Actions schedules) - 140 curated, `/cron/` index + `/cron/<slug>/` pages
- [x] `src/content/http-status.json` - all registered codes + framework snippets - built from the http-status tool's own dataset (no copy): 71 `/http-status/<code>/` pages + index
- [x] `src/content/regex.json` - ~60 patterns (email, URL, IPv4/6, UUID, semver, Indian mobile, PAN, GSTIN, pincode, IFSC…) with tests - 68 patterns, `/regex/` pages; snippets in JS/Python/Go/Java are compiled and run against every example
- [x] `src/content/mime.json` - extension ↔ MIME - 96 extensions; the type data comes from mime-db through the new `mime-lookup` tool, `/mime/<ext>/` pages
- [x] `src/content/chmod.json` - common modes - 48 modes with real uses (incl. setuid/setgid/sticky), `/chmod/<mode>/` pages; rare modes left to the calculator rather than thin pages

## P2 - Files & agent discovery (2026-12-11)

- [x] `pdf-merge` - Files & PDF · pure · heavy - merge PDFs in order (pdf-lib)
- [x] `pdf-split` - Files & PDF · pure · heavy - ranges, every page, every N pages
- [x] `pdf-rotate` - Files & PDF · pure · heavy - rotate all/listed/odd/even pages
- [x] `pdf-organize` - Files & PDF · pure · heavy - reorder, delete, duplicate, reverse pages
- [x] `pdf-watermark` - Files & PDF · pure · heavy - text watermark, centred or tiled
- [x] `image-to-pdf` - Files & PDF · pure · heavy - JPG/PNG to PDF, fit or A4/Letter
- [x] `pdf-info` - Files & PDF · pure · heavy - pages, sizes, metadata, version, encryption, form fields
- [x] `transfer-time-calculator` - Encoding · pure - time, speed or size, with overhead
- [ ] `pdf-to-image` - Files & PDF · browser - render pages to PNG/JPG
  > blocked: needs pdf.js plus a canvas; the CLI and MCP have no canvas without a native dependency
- [ ] `pdf-compress` - Files & PDF
  > blocked: pdf-lib can't re-encode images, so real compression needs a different engine; won't ship a tool that barely shrinks files
- [x] Agent skill at `/skill.md`, RFC 9727 `/.well-known/api-catalog`, MCP server card, per-client setup on /agents/

## P2 - Homepage, quick converters, India calculators (2026-12-11)

- [x] Paste-anything hero (`detectInput` in core, `PasteAnything` island)
- [x] 66 top-level intent pages (hash, case, epoch, sizes, CSS units, colour pairs, number bases) in `apps/web/src/lib/intent-pages.ts`
- [x] `color-converter`: Lab, LCH, HWB, CMYK
- [x] `income-tax-calculator`, `gst-calculator`, `emi-calculator`, `sip-calculator`, `fd-rd-calculator`, `ppf-calculator`, `hra-exemption-calculator`, `salary-calculator` - India · pure
- [ ] Yearly: update `lib/india-tax.ts` RULES after each Union Budget, `PPF_RATE` each quarter, and GST slabs if the Council changes them
