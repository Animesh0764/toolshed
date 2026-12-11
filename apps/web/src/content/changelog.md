## 2026-12-11

- **India calculators for FY 2026-27.**
  - **New:** Income Tax Calculator. New vs old regime side by side: FY 2026-27 slabs, ₹75,000 standard deduction, no tax up to ₹12 lakh with marginal relief, surcharge and cess.
  - **New:** GST Calculator. Add or remove GST with the CGST/SGST or IGST split, aware of the GST 2.0 slabs.
  - **New:** EMI Calculator. EMI, total interest and a year-by-year amortisation schedule.
  - **New:** SIP Calculator. Future value with an optional annual step-up.
  - **New:** FD and RD Calculator. Quarterly compounding as Indian banks calculate it.
  - **New:** PPF Calculator. At the current 7.1% rate, with 5-year extensions.
  - **New:** HRA Exemption Calculator. With the 2026 list of eight 50% cities, including Bengaluru, Hyderabad, Pune and Ahmedabad.
  - **New:** Salary Calculator. CTC to monthly in-hand after PF, professional tax and income tax.

- **Paste anything on the homepage.** A full-screen hero that recognises about 40 kinds of input (JWTs, cron, timestamps, JSON, certificates, colours, GSTIN…) and runs the right tool on your device.
- **66 quick converters at short URLs**, each a working tool preset for one job with its own guide: [SHA-256](/sha256-generator/), [MD5](/md5-generator/) and other hash generators, [camelCase](/camelcase-converter/), [snake_case](/snake-case-converter/) and other case converters, [epoch to date](/epoch-to-date/) and [epoch to IST](/epoch-to-ist/), [MB to GB](/mb-to-gb/) and other size conversions, [px to rem](/px-to-rem/) and other CSS units, [hex to RGB](/hex-to-rgb/), [hex to OKLCH](/hex-to-oklch/), [CMYK to hex](/cmyk-to-hex/) and 17 more colour pairs, and [binary to decimal](/binary-to-decimal/) with every other base pair.
- **Colour converter:** now also reads and writes Lab, LCH, HWB and CMYK, using the CSS Color 4 conversion matrices.

- **New: PDF tools that never upload your files** (new "Files & PDF" category).
  - **New:** Merge PDF. Combine PDFs in the order you choose, pages copied without re-rendering.
  - **New:** Split PDF. By ranges, every page, or every N pages, with zero-padded file names.
  - **New:** Rotate PDF Pages. 90, 180 or 270 degrees on all pages, a list, or odd/even pages; lossless.
  - **New:** PDF Page Organizer. Reorder, delete, duplicate, reverse or extract pages with one page list.
  - **New:** Add a Watermark to a PDF. CONFIDENTIAL, DRAFT or any text, centred or tiled, with size, angle, colour and opacity.
  - **New:** Images to PDF. JPG and PNG to one PDF, at original size or fitted to A4 or Letter, embedded without re-encoding.
  - **New:** PDF Info. Page count, page sizes in mm and points, metadata, PDF version, encryption and form fields.
- **New:** Transfer Time Calculator. Download or upload time, the speed you need, or how much fits in a time, with Mbps vs MB/s and overhead.
- **File input and output everywhere.** The web form takes drag-and-drop uploads, read on your device; the CLI takes file paths and writes results to disk without overwriting (`--out-dir`); MCP accepts local paths and returns the paths of written files instead of base64.
- **For agents.** An installable agent skill at [/skill.md](/skill.md), an RFC 9727 API catalog at `/.well-known/api-catalog`, an MCP server card at `/.well-known/mcp/server-card.json`, and setup for Claude Desktop, VS Code, Windsurf and Gemini CLI on the [agents page](/agents/).

## 2026-12-10

- **New tools (batch 2).**
  - **New:** Slugify. URL slugs from titles, with accents removed and Hindi, Cyrillic and Greek transliterated; duplicates flagged.
  - **New:** Word & Character Counter. Words, grapheme characters, code points, UTF-16 units and UTF-8 bytes, reading time, a token estimate and common length limits.
  - **New:** Line Tools. Trim, dedupe, sort (natural, by length), reverse, shuffle and number lines, in a fixed, predictable order.
  - **New:** Byte Size Converter. KB vs KiB, bits vs bytes, why a 1 TB drive shows 931 GB, and transfer times.
  - **New:** CSS Unit Converter. px, rem, em, %, vw, vh, pt, cm and more with your root size and viewport; converts whole shorthands.
  - **New:** ASCII Tree Generator. File paths or an indented outline to a tree diagram for READMEs.
  - **New:** JSONC to JSON. Strip comments and trailing commas from tsconfig.json and VS Code settings with VS Code's own parser.
  - **New:** JSON to SQL INSERT. Batched INSERTs for PostgreSQL, MySQL and SQLite with correct escaping, and a CREATE TABLE with inferred types.
  - **New:** URL Parser. Every part of a URL decoded, punycode domains in Unicode, and a copy without tracking parameters.
  - **New:** Basic Auth Header. Build or decode Authorization: Basic, UTF-8 safe, checked against RFC 7617's examples.
  - **New:** ISO 8601 Duration Converter. PT1H30M to seconds, hh:mm:ss and words, and back, with calendar-aware end dates.
  - **New:** Glob Pattern Tester. minimatch-style *, **, braces, ! exclusions and dotfile rules, with the regex each pattern becomes.
  - **New:** XML Formatter & Validator. Pretty-print or minify without changing text or attributes, errors with line and column, and XML to JSON.
  - **New:** TOML ↔ JSON. TOML 1.0 with exact error positions, notes on dates, nulls and big integers.
  - **New:** Cookie & Set-Cookie Parser. Every attribute explained, real expiry (with Chrome's 400-day cap), SameSite and __Host- rules.
  - **New:** robots.txt Tester. RFC 9309 matching: longest rule wins, * and $ wildcards, per-crawler groups, including AI crawlers.
  - **New:** Commit Message Linter. Conventional Commits 1.0 parsing, the usual mistakes, and the semver bump it triggers.
  - **New:** Dockerfile Linter. Unpinned images, root user, apt caches, COPY order, secrets in ENV/ARG and shell-form CMD.
  - **New:** AES Encrypt & Decrypt. AES-256-GCM with a PBKDF2 passphrase, openssl enc -pbkdf2 compatible CBC, or your own key and IV; checked against NIST and GCM-spec vectors.
  - **New:** SSH Key Fingerprint. SHA256 and MD5 fingerprints from .pub, authorized_keys, known_hosts or RFC 4716 blocks, matching ssh-keygen -l.
  - **New:** JWK ↔ PEM Converter. RSA, EC, Ed25519 and X25519, PKCS#1, SEC1, PKCS#8 and SPKI, JWKS in, with RFC 7638 thumbprints.
  - **New:** CSR Decoder. Subject, SANs, key and a verified self-signature for PKCS#10 requests, with the checks CAs apply.
  - **New:** CSP Evaluator. Finds XSS bypasses in a Content-Security-Policy (unsafe-inline, wildcards, JSONP hosts, missing object-src and base-uri) with fixes.
  - **New:** S3 Presigned URL Decoder. Bucket, key, signer and expiry for S3, R2 and GCS signed URLs, and why one returns 403.
- Every tool now has a Markdown version for LLMs and agents at `/tools/<id>.md`: input fields with CLI flags, output fields, examples, FAQ and references. `/llms.txt` links to them.
- On phones, pages no longer scroll sideways, and small links and controls have bigger tap areas.
- The homepage has a "Try the JSON Formatter" button next to search.

## 2026-12-08

- **11 new tools.**
  - **New:** Color Converter & Contrast Checker. Hex, rgb(), hsl(), hwb(), oklab(), oklch() and CSS names in, every format out, with WCAG contrast against white, black or your background. OKLab math checked against the reference values.
  - **New:** QR Code Generator. Links, Wi-Fi logins (with correct escaping), email, phone and SMS as a crisp SVG, with no redirect service in between; the CLI prints the code in your terminal.
  - **New:** Postgres Connection String Parser. URL or key=value in; every part and parameter explained, sslmode and ORM-only parameters flagged, and JDBC, PG env vars, Npgsql, SQLAlchemy, PDO and psql out. Passwords masked by default.
  - **New:** Connection String Converter. MySQL, PostgreSQL, Redis and MongoDB between URLs, Go DSNs, JDBC, PDO, .NET, SQLAlchemy and CLI commands.
  - **New:** AWS ARN Parser. Partition, service, region, account and resource, with S3 URIs, SQS queue URLs, ECR image URIs and role ARNs derived.
  - **New:** AWS IAM Policy Explainer. Each statement in plain English, risky grants flagged (admin, NotAction, iam:PassRole on *, public principals), and an allow/deny check for an action, tested against the AWS documentation's examples.
  - **New:** GitHub Actions Cron Helper. Write the schedule in your time zone (9:30 IST) and get the UTC cron, split into several lines when needed, plus GitHub's schedule limits.
  - **New:** .gitignore Generator & Tester. Curated templates, and a path tester that follows git's rules, including "a file can't be re-included if its parent directory is excluded".
  - **New:** Markdown Table Generator. CSV, spreadsheet cells or JSON to an aligned Markdown table, and back to CSV and JSON.
  - **New:** Phone Number to E.164 Formatter. Clean up Indian and international numbers in bulk, with WhatsApp links.
  - **New:** UPI ID Validator. Checks the format and names the app and bank behind @okicici, @ybl, @paytm and 30 other handles.
- The CLI no longer prints raw SVG markup; use --json or --raw to get it.
- **Live** at toolshed.co.in. The CLI and MCP server are on npm as `toolshed-cli` and `toolshed-mcp`, MIT-licensed.
- **Accessibility:** secondary text has stronger contrast and links inside text are underlined.
- `toolshed --version` and `toolshed-mcp --version` print the real version.

## 2026-12-07

- **Fixed:** cron and YAML tools (cron explainer and generator, YAML↔JSON, Kubernetes validator, docker run to Compose, .env converter, OpenAPI to TypeScript) failed or gave a generic description in the CLI and MCP server. Every example is now checked through the bundled MCP server.
- The header navigation no longer wraps onto two lines.

## 2026-12-05

- **MIME type pages.** 96 extensions at /mime/ with the Content-Type to send and nginx, Apache, Express and S3 configuration, including gotchas like .ts being registered as MPEG video.
- **New:** MIME Type Lookup. Extension, file name or type to Content-Type with mime-db (the Express dataset): IANA-first precedence, charset rules, compressibility and advice for JS, WASM, SVG, fonts and CSV.
- **chmod mode pages.** 48 modes at /chmod/ (644, 755, 600, 2775, 1777…) with who can do what on files and directories, commands, umask notes and typical uses.
- **Regex pattern pages.** 68 tested patterns at /regex/ (email, URL, IPv4/6, UUID, semver, PAN, GSTIN, IFSC, UPI…) with test cases, token-by-token explanations and JavaScript, Python, Go and Java code that's been run against every example.
- **Regex Tester:** the ReDoS warning no longer flags repetitions delimited by a separator the body can't match, like (?:-[a-z0-9]+)*.
- **HTTP status code pages.** 71 codes at /http-status/, each with meaning, when to use it, retry and caching behaviour, Express/FastAPI/Go/Spring snippets and an FAQ.
- **Cron expression pages.** 140 schedules at /cron/, each with the live explainer pre-filled, a field-by-field table, the same schedule for Kubernetes, GitHub Actions, Quartz and AWS, and an FAQ.
- **New:** Protobuf Decoder. Hex, base64, escaped or gRPC-framed bytes to JSON: typed with a .proto (CSP-safe decoder checked against protobufjs, unknown field numbers reported) or raw by wire type with every interpretation, like protoc --decode_raw.
- **New:** SQL to Prisma / Drizzle. PostgreSQL, MySQL or SQLite CREATE TABLE to Prisma models or Drizzle tables with relations (named, self, one-to-one), enums, defaults, identity, composite keys and indexes; checked by Prisma's schema engine and drizzle-orm's types.
- **New:** Fake Data Generator. Seeded, reproducible JSON or NDJSON from a JSON Schema (refs, combinators, formats, ranges) with name-aware values, en-US or en-IN people, valid-checksum GSTINs, and only reserved domains and IPs.
- **New:** Go Struct to TypeScript. Types that match what encoding/json sends: tags, omitempty, ,string, json:"-", embedded-field promotion with Go's dominance rules, nil slices as null, generics and the sql.Null object trap.
- **New:** Log Timestamp Normalizer. Rewrites ISO, nginx, syslog, RFC 2822, Go, klog and epoch timestamps in place as ISO UTC, ISO with offset or epoch ms, and merges lines by time keeping stack traces together.
- **New:** Nginx Config Formatter. Re-indents nginx.conf keeping comments and Lua blocks, reports missing semicolons and unbalanced braces by line, and warns about alias traversal, add_header inheritance, if-in-location and old TLS.
- **New:** Kubernetes YAML Validator. Removed APIs for a target version, selector mismatches, YAML type traps, names, Services, Secrets and Ingress v1, plus optional best practices, with line numbers.
- **New:** Redis Command Explainer. About 120 commands with documented time complexity, read/write/blocking, and argument-aware warnings (KEYS, locks without TTL, DEL vs UNLINK, unbounded streams).
- **New:** HAR File Viewer. Requests with status, size, time and server wait; slowest calls; totals by domain and type; warnings for credentials before you share the file.
- **New:** GraphQL Formatter. Format or minify queries and SDL with graphql-js, exact syntax-error positions, depth, and unused or undeclared variables and fragments.
- **New:** Cron Expression Generator. Plain choices to crontab, Kubernetes, GitHub Actions, Quartz and AWS EventBridge syntax, with next runs in your time zone.
- **New:** Password Strength Checker. zxcvbn estimates with crack times for four attack scenarios and pattern breakdowns that never reveal the password.
- **New:** IFSC Code Lookup. Offline format and bank check, plus optional branch, address, MICR and payment-mode lookup from the open IFSC dataset.
- **New:** JWT Verify with JWKS. Fetches keys from a JWKS or issuer URL (OIDC discovery) or takes pasted JWKS, picks the kid, checks signature, iss, aud and expiry, and refuses HS* key confusion.
- **New:** JSONPath Tester. RFC 9535 queries with filters, slices, recursive descent and functions, tested against the RFC's examples.
- **Fixed:** JSON to Zod now emits a real property for a key named `__proto__`, and email/URL format detection only claims formats strict validators accept.
- **New:** JSON to JSON Schema. Draft 2020-12 schemas inferred from samples, with required, nullable and formats; validated against its own samples in tests.
- **New:** JSON Schema Validator. Drafts 4, 7, 2019-09 and 2020-12 without eval (CSP-safe), with the most specific error per problem and its line.
- **New:** JSON ↔ CSV. Flattening to dot-path columns and back, RFC 4180 quoting, delimiter detection, CSV-injection protection, and IDs and PIN codes kept exact.
- **New:** Time Zone Converter & Meeting Planner. IST-first conversions with DST, a 24-hour working-hours grid and the hours that suit everyone.
- **New:** CORS Debugger. Replays the browser's CORS checks for your origin, request and responses, and names the exact header to fix.
- **New:** HTTP Headers Analyzer. Security (CSP, HSTS, framing, cookies) and caching (Cache-Control, validators, Vary) review of pasted response headers.
- **New:** User-Agent Parser. Browser, engine, OS and device, plus search, AI and link-preview bots and HTTP clients, with UA-reduction caveats explained.
- **New:** Unicode Inspector. Code points, scripts and bytes, with invisible characters, homoglyphs, bidi controls and NFD text flagged, and a cleaned copy.
- **New:** Base32 & Hex encoders. RFC 4648 base32, base32hex and Crockford; hex in plain, colon, 0x, `\x`, C array and xxd dump formats.
- **New:** String Escape & Unescape. JSON, JavaScript, Go, Python, SQL, HTML, XML, CSV, shell and regex, round-trip tested and checked with bash and python3.
- **New:** Semver Range Checker. npm's own semver rules, ranges in plain English, prerelease and 0.x caret explanations.
- **New:** Case Converter. Twelve cases, line by line, with acronym- and digit-aware word splitting.
- **New:** PAN Validator. Format, holder type from the 4th character and a 5th-character name check, with honest limits (the check character's algorithm isn't public).
- **New:** TOTP Generator. 2FA codes from base32 secrets or otpauth:// URIs, code checking with clock-skew diagnosis and setup QR codes; all RFC 6238 vectors pass.
- **New:** JWT Encoder & Signer. HS/RS/PS/ES/EdDSA test tokens with exp and iat, reproducing jwt.io's reference token and verified with jose.
- **New:** works offline. Tools you have opened once keep working without a connection, and the site can be installed as an app.
- **New:** link previews (Open Graph images) for every tool.
- **Improved:** search ranks exact names and aliases first.
- **New:** OpenAPI to TypeScript. Schemas plus per-operation params, body and response types for 3.0 and 3.1, compiled with tsc in tests.
- **New:** curl to Code. fetch, axios, Python requests, Go net/http and raw HTTP from curl commands, checked against the real curl binary.
- **New:** X.509 Certificate Decoder. Subject, SANs, expiry, fingerprints and extensions, plus chain order, signature and hostname checks, verified against node:crypto.
- **New:** bcrypt Generator & Checker. Hash with cost 4–14 or check a password against $2a$/$2b$/$2y$ hashes in a worker, verified with Openwall vectors and htpasswd.
- **New:** Key Pair Generator. Ed25519, ECDSA and RSA as PEM, JWK, JWKS and OpenSSH, checked against node:crypto, ssh-keygen and the RFC 7638 thumbprint vector.
- **New:** Postgres EXPLAIN Visualizer. Plan tree with self time per node, plus findings for row misestimates, wasteful seq scans, disk sorts, hash batches and nested loops.
- **New:** SQL Formatter. 14 dialects, keyword case and indentation, and checks for DELETE without WHERE, = NULL, NOT IN with NULLs and leading-wildcard LIKE.
- **New:** docker run to Compose. Shell-accurate parsing of one or more commands into a compose file with ports, volumes, mounts, env, networks, healthchecks and limits.
- **New:** GSTIN Validator. Format, Luhn mod 36 check character, state, PAN and holder type, entirely offline.
- **New:** Indian Number Format. Lakh/crore grouping, rupees-and-paise words, cheque style, and parsing of 1.5 crore or 45L.
- **New:** UPI Link & QR Generator. upi://pay links with correct encoding and an SVG QR code, plus limit and scam-note warnings.
- **New:** Regex Tester. Matches, named groups, replace and split, a plain-English explanation, ReDoS warnings, and a hard 10 s stop in a worker on web, CLI and MCP.
- **New:** Text Diff. Unified, word and character diffs, verified with patch(1), and explanations for invisible differences (CRLF, NBSP, zero-width, bidi).
- **New:** .env Diff. Missing, extra and changed keys with values masked and compared by fingerprint; exits 1 in CI when keys differ.
- **New:** .env Converter. To and from JSON, Kubernetes Secret/ConfigMap, docker -e, compose, shell export and GitHub Actions, with correct quoting.
- **New:** chmod Calculator. Octal, rwx, ls -l and chmod syntax with setuid/setgid/sticky, umask, and private-key warnings.
- **New:** CIDR / Subnet Calculator. IPv4 and IPv6, AWS/Azure/GCP reserved addresses, subnet splits, range to CIDR, contains check.
- **New:** HTTP Status Codes. All registered codes plus nginx and Cloudflare ones, with retry and caching rules and framework snippets.
- **New:** Query String Parser & Builder. qs-style nested keys and arrays, four array formats, tracking-parameter cleanup.
- **New:** JSON Diff. Value-based comparison, arrays by position, key or as a set, and an RFC 6902 JSON Patch verified by applying it.
- **New:** YAML ↔ JSON. Multi-document, merge keys, exact big integers, and warnings for values YAML 1.1 and 1.2 read differently.
- **New:** JSON to TypeScript. Merges samples into optional and nullable fields, dedupes shapes, output type-checked by tsc in tests.
- **New:** JSON to Zod. zod 4 or 3 schemas with format detection, verified by running the generated schemas against their samples.
- **New:** JSON to Go Struct. Go initialisms, omitempty and pointers, gofmt-aligned and tested with the Go toolchain.
- **New:** Hash Generator. MD5, SHA-1, SHA-2, SHA-3 and Keccak-256 at once, checksum comparison that names the matching algorithm.
- **New:** HMAC Generator & Verifier. Text, hex or base64 keys, constant-time checking, and diagnostics for key-encoding and newline mismatches.
- **New:** UUID Generator. v7, v4 and monotonic ULIDs in bulk, plus a decoder for version, variant and embedded timestamps.
- **New:** Password & Secret Generator. Unbiased sampling from crypto.getRandomValues, API-key prefixes, entropy in bits.
- **New:** Base64 Encode & Decode. UTF-8 safe (unlike btoa), base64url, binary shown as hex, invalid characters pinpointed.
- **New:** URL Encode & Decode. component, strict RFC 3986, form (+) and whole-URI rules, with double-encoding and Latin-1 detection.
- **New:** Unix Timestamp Converter. Seconds to nanoseconds detected by digit count, any timezone, DST-aware local times.
- **New:** Number Base Converter. BigInt precision, two's complement for 8–128 bit widths, digit grouping.
- **New:** Webhook Signature Verifier. Stripe, GitHub, Slack, Shopify, Razorpay, Standard Webhooks (Svix) and generic HMAC, with diagnostics that find re-serialized bodies, newline changes, wrong secrets and stale timestamps. Tested against the GitHub and Slack docs examples.
- **Fixed:** YAML output for strings with whitespace-only lines or trailing newlines now reads back exactly (falls back to quoted strings where block scalars would lose data).
- **Fixed:** JSON Diff no longer treats keys such as `toString` as present on every object.
- **Improved:** code inputs show line numbers and mark the line of a syntax error.

## 2026-12-04

- **New:** JSON Formatter & Validator. Exact error positions, big integers kept exact, duplicate-key warnings.
- **New:** JWT Decoder & Verifier. HS/RS/PS/ES/EdDSA verification with a secret, PEM, JWK or JWKS, tested against the RFC 7515 and RFC 8037 vectors.
- **New:** Cron Expression Explainer. Plain English, next runs in any timezone, and warnings for the day-of-week OR trap, DST and 6-field expressions.
- **New:** `npx toolshed-cli` CLI and the `toolshed-mcp` server, generated from the same tool definitions.
