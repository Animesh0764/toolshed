/**
 * Top-level "intent" pages: one URL per specific search ("sha256 generator", "hex to rgb", "px to rem"),
 * each a real working tool preset for that job, with its own guide built from per-item facts.
 * Logic stays in the core tools; this file only holds presets and copy. Validated by intent-pages.test.ts.
 */

export interface IntentPage {
  slug: string;
  /** Core tool id that does the work. */
  tool: string;
  group: string;
  /** Short name for link lists ("SHA-256 generator"). */
  name: string;
  /** <title> without the site suffix, ≤ 60 chars. */
  title: string;
  h1: string;
  /** Meta description, 120-160 chars. */
  description: string;
  intro: string;
  input: Record<string, unknown>;
  /** Markdown guide. */
  body: string;
  faq: { q: string; a: string }[];
}

const NOTHING_UPLOADED =
  "It runs in your browser: nothing you type is sent to a server, and the page makes no network requests while you use it.";

/** Pad or trim a description into the 120-160 character window without cutting a word. */
function desc(s: string, tail = " Free, runs in your browser."): string {
  let d = s;
  if (d.length < 120) d += tail;
  if (d.length < 120) d += " Nothing is uploaded.";
  if (d.length > 160) d = `${d.slice(0, 157).replace(/\s+\S*$/, "")}…`;
  return d;
}

// ───────────────────────────── Hashes ─────────────────────────────

const HASHES = [
  {
    slug: "md5-generator",
    alg: "md5",
    pipe: "md5sum",
    label: "MD5",
    bits: 128,
    spec: "RFC 1321 (1992)",
    about:
      "MD5 was designed by Ron Rivest in 1991 and published as RFC 1321. It was the default checksum of the 1990s and is still everywhere: ETags, cache keys, deduplication and file checksums published next to downloads.",
    status:
      "MD5 is **broken for security**. Practical collisions (two different inputs with the same hash) were shown by Wang and Yu in 2004, and the Flame malware used an MD5 collision to forge a Microsoft code-signing certificate in 2012. Don't use it for signatures, certificates, password storage or anything an attacker can influence.",
    uses: [
      "checking that a download wasn't corrupted in transit",
      "cache keys and ETags",
      "deduplicating files you control",
      "legacy systems that only accept MD5",
    ],
    cli: ["md5sum file.txt", "md5 -q file.txt            # macOS", "openssl dgst -md5 file.txt"],
    node: 'crypto.createHash("md5").update(text).digest("hex")',
    py: "hashlib.md5(text.encode()).hexdigest()",
  },
  {
    slug: "sha1-generator",
    alg: "sha1",
    pipe: "sha1sum",
    label: "SHA-1",
    bits: 160,
    spec: "FIPS 180-4",
    about:
      "SHA-1 was published by NIST in 1995. Git identifies every commit, tree and file by its SHA-1 (with work under way to move to SHA-256), and older APIs and HMAC-SHA1 signatures (OAuth 1.0, some webhooks) still use it.",
    status:
      "SHA-1 is **deprecated for security**. Google and CWI published the first practical collision, SHAttered, in 2017, and browsers stopped trusting SHA-1 TLS certificates the same year. HMAC-SHA1 is still considered safe, because HMAC doesn't rely on collision resistance, but new designs should use SHA-256.",
    uses: ["Git object IDs", "verifying HMAC-SHA1 signatures from older APIs", "checksums in legacy formats"],
    cli: ["sha1sum file.txt", "shasum -a 1 file.txt       # macOS", "openssl dgst -sha1 file.txt"],
    node: 'crypto.createHash("sha1").update(text).digest("hex")',
    py: "hashlib.sha1(text.encode()).hexdigest()",
  },
  {
    slug: "sha256-generator",
    alg: "sha256",
    pipe: "sha256sum",
    label: "SHA-256",
    bits: 256,
    spec: "FIPS 180-4",
    about:
      "SHA-256 is the most widely used member of the SHA-2 family, published by NIST in 2001. It secures TLS certificates, Bitcoin's proof of work, AWS Signature Version 4, Docker image digests (`sha256:…`), package lockfiles and Subresource Integrity.",
    status:
      "SHA-256 has **no known practical attacks**: no collisions or preimages have been found. It's the default choice for checksums, signatures and HMACs today. For storing passwords, use a slow password hash such as bcrypt, scrypt or Argon2 instead: SHA-256 is fast by design, which helps attackers guess.",
    uses: [
      "file and download checksums",
      "HMAC-SHA256 webhook signatures (Stripe, GitHub, Slack)",
      "content addressing and deduplication",
      "Docker and OCI image digests",
    ],
    cli: ["sha256sum file.txt", "shasum -a 256 file.txt     # macOS", "openssl dgst -sha256 file.txt"],
    node: 'crypto.createHash("sha256").update(text).digest("hex")',
    py: "hashlib.sha256(text.encode()).hexdigest()",
  },
  {
    slug: "sha384-generator",
    alg: "sha384",
    pipe: "sha384sum",
    label: "SHA-384",
    bits: 384,
    spec: "FIPS 180-4",
    about:
      "SHA-384 is SHA-512 with different starting values, cut to 384 bits. Because it's computed with 64-bit words it is as fast as SHA-512 on modern CPUs. It's the hash used in Subresource Integrity examples (`integrity=\"sha384-…\"`) and in TLS 1.3's AES-256-GCM cipher suite.",
    status:
      "SHA-384 has **no known practical attacks**, and because it's truncated it also resists length-extension attacks, which plain SHA-256 and SHA-512 don't.",
    uses: [
      "Subresource Integrity hashes for scripts and stylesheets",
      "TLS and certificate signatures (ECDSA with P-384)",
      "protocols that need length-extension resistance",
    ],
    cli: ["sha384sum file.txt", "shasum -a 384 file.txt     # macOS", "openssl dgst -sha384 file.txt"],
    node: 'crypto.createHash("sha384").update(text).digest("hex")',
    py: "hashlib.sha384(text.encode()).hexdigest()",
  },
  {
    slug: "sha512-generator",
    alg: "sha512",
    pipe: "sha512sum",
    label: "SHA-512",
    bits: 512,
    spec: "FIPS 180-4",
    about:
      "SHA-512 is the largest SHA-2 function. It works on 64-bit words, so on 64-bit processors it is usually faster than SHA-256 for long inputs. Ed25519 signatures use SHA-512 internally, and Linux's `$6$` password hashes are built on it (with a salt and thousands of rounds).",
    status: "SHA-512 has **no known practical attacks**. Like SHA-256, it's too fast for storing passwords on its own.",
    uses: [
      "checksums for large files",
      "HMAC-SHA512 API signatures (several crypto exchanges)",
      "key derivation inside other algorithms",
    ],
    cli: ["sha512sum file.txt", "shasum -a 512 file.txt     # macOS", "openssl dgst -sha512 file.txt"],
    node: 'crypto.createHash("sha512").update(text).digest("hex")',
    py: "hashlib.sha512(text.encode()).hexdigest()",
  },
  {
    slug: "sha3-256-generator",
    alg: "sha3-256",
    pipe: "openssl dgst -sha3-256",
    label: "SHA3-256",
    bits: 256,
    spec: "FIPS 202 (2015)",
    about:
      "SHA-3 is a completely different design from SHA-2: the Keccak sponge construction, which won NIST's hash competition in 2012 and was standardised as FIPS 202 in 2015. It exists as a backup in case SHA-2 is ever weakened.",
    status:
      'SHA3-256 has **no known practical attacks**. Note that Ethereum\'s "Keccak-256" is *not* SHA3-256: Ethereum adopted Keccak before NIST changed its padding, so the two give different hashes for the same input. This tool offers both.',
    uses: [
      "new protocols that want an alternative to SHA-2",
      "standards that require FIPS 202",
      "comparing against Keccak-256 when debugging Ethereum code",
    ],
    cli: [
      "openssl dgst -sha3-256 file.txt",
      "python3 -c \"import hashlib,sys;print(hashlib.sha3_256(open(sys.argv[1],'rb').read()).hexdigest())\" file.txt",
    ],
    node: 'crypto.createHash("sha3-256").update(text).digest("hex")',
    py: "hashlib.sha3_256(text.encode()).hexdigest()",
  },
];

const hashPages: IntentPage[] = HASHES.map((h) => ({
  slug: h.slug,
  tool: "hash-generator",
  group: "Hash generators",
  name: `${h.label} generator`,
  title: `${h.label} Hash Generator - online, nothing uploaded`,
  h1: `${h.label} hash generator`,
  description: desc(
    `Generate the ${h.label} hash of any text or bytes: ${h.bits}-bit digest as ${h.bits / 4} hex characters or base64, and compare it with an expected value.`,
  ),
  intro: `Type or paste text to get its ${h.label} hash instantly, as hex or base64. ${NOTHING_UPLOADED}`,
  input: { text: "Hello, World!", algorithm: h.alg },
  body: `## What ${h.label} is

${h.about}

A ${h.label} digest is ${h.bits} bits long, written as ${h.bits / 4} hexadecimal characters or ${Math.ceil(h.bits / 8 / 3) * 4} base64 characters. The same input always gives the same digest, and changing a single character changes about half the bits of the output. ${h.label} is specified in ${h.spec}.

## Hex or base64?

Both encode the same ${h.bits / 8} bytes. Command-line tools such as \`${h.pipe.split(" ")[0]}\` print hex, and most APIs compare hex strings. Base64 is shorter and shows up in HTTP headers and HTML: Subresource Integrity attributes (\`integrity="sha384-…"\`) and S3's \`Content-MD5\` header both carry base64 digests, so a hex value pasted there will be rejected.

## Is ${h.label} secure?

${h.status}

## Common uses

${h.uses.map((u) => `- ${u[0]?.toUpperCase()}${u.slice(1)}`).join("\n")}

## ${h.label} in the terminal and in code

\`\`\`sh
${h.cli.join("\n")}
printf '%s' 'Hello, World!' | ${h.pipe}
\`\`\`

\`printf '%s'\` matters: \`echo\` adds a newline, so \`echo 'Hello, World!' | ${h.pipe}\` hashes 14 bytes instead of 13 and gives a different digest. This page hashes exactly what you type, with no trailing newline; switch the input to hex or base64 to hash raw bytes.

\`\`\`js
// Node.js
${h.node}
\`\`\`

\`\`\`python
# Python
${h.py}
\`\`\`

To verify a download, paste the published ${h.label} into the "expected" field: the tool compares it in constant time and tells you whether it matches. The full [hash generator](/tools/hash-generator/) also shows MD5, SHA-1, SHA-2, SHA-3 and Keccak-256 side by side.`,
  faq: [
    {
      q: `How long is a ${h.label} hash?`,
      a: `${h.bits} bits: ${h.bits / 4} hexadecimal characters, or ${Math.ceil(h.bits / 8 / 3) * 4} characters in base64.`,
    },
    {
      q: `Can a ${h.label} hash be reversed?`,
      a: `No. A hash is one-way: you can't compute the input from the digest. Short or common inputs can still be found by guessing and comparing, which is why passwords need a slow, salted password hash instead.`,
    },
    {
      q: "Why does my terminal give a different hash?",
      a: "Almost always a trailing newline: echo adds one. Use printf '%s' 'text' | command, or echo -n. Different text encodings (UTF-16 instead of UTF-8) also change the bytes being hashed.",
    },
    { q: "Is my text uploaded?", a: `No. The ${h.label} hash is computed in your browser and nothing is sent to a server.` },
  ],
}));

// ───────────────────────────── Case ─────────────────────────────

const CASES = [
  {
    slug: "camelcase-converter",
    to: "camel",
    label: "camelCase",
    example: "userAccountId",
    rule: "The first word is lowercase and every following word starts with a capital, with no separators.",
    where:
      "JavaScript and TypeScript variables and functions, Java and Kotlin methods, Go's unexported names, and the JSON keys of many APIs (Google, Stripe's JS SDK).",
    code: ['_.camelCase("user account id")   // lodash', 'import { camelCase } from "change-case"'],
  },
  {
    slug: "pascalcase-converter",
    to: "pascal",
    label: "PascalCase",
    example: "UserAccountId",
    rule: "Every word starts with a capital letter, including the first, with no separators.",
    where:
      "class names in most languages, React and Vue components, TypeScript types and interfaces, C# methods and properties, and Go's exported names.",
    code: ['_.upperFirst(_.camelCase("user account id"))   // lodash', 'import { pascalCase } from "change-case"'],
  },
  {
    slug: "snake-case-converter",
    to: "snake",
    label: "snake_case",
    example: "user_account_id",
    rule: "All letters are lowercase and words are joined with underscores.",
    where:
      "Python variables and functions (PEP 8), Ruby, Rust variables and functions, PostgreSQL and MySQL column names, and the JSON of many APIs (GitHub, Twitter/X, Slack).",
    code: ['_.snakeCase("userAccountId")   // lodash', "re.sub(r'(?<!^)(?=[A-Z])', '_', name).lower()   # Python, simple cases"],
  },
  {
    slug: "kebab-case-converter",
    to: "kebab",
    label: "kebab-case",
    example: "user-account-id",
    rule: "All letters are lowercase and words are joined with hyphens.",
    where:
      "URLs and slugs, CSS class names and custom properties, HTML attributes, command-line flags (`--dry-run`), npm package names and file names in many web projects.",
    code: ['_.kebabCase("userAccountId")   // lodash', 'import { kebabCase } from "change-case"'],
  },
  {
    slug: "constant-case-converter",
    to: "constant",
    label: "CONSTANT_CASE",
    example: "USER_ACCOUNT_ID",
    rule: "All letters are uppercase and words are joined with underscores. It's also called SCREAMING_SNAKE_CASE or MACRO_CASE.",
    where:
      "environment variables (`DATABASE_URL`), constants in JavaScript, Java, C and Python, C preprocessor macros, and enum members in several languages.",
    code: ['_.snakeCase("userAccountId").toUpperCase()   // lodash', 'import { constantCase } from "change-case"'],
  },
  {
    slug: "uppercase-converter",
    to: "upper",
    label: "UPPERCASE",
    example: "USER ACCOUNT ID",
    rule: "Every letter becomes a capital; spaces and punctuation are kept.",
    where:
      "headings and labels in some design systems, acronyms, SQL keywords by convention, and normalising codes such as PAN, GSTIN and IFSC before comparing them.",
    code: ['"user account id".toUpperCase()   // JavaScript', '"user account id".upper()   # Python'],
  },
  {
    slug: "lowercase-converter",
    to: "lower",
    label: "lowercase",
    example: "user account id",
    rule: "Every letter becomes lowercase; spaces and punctuation are kept.",
    where:
      "normalising email addresses and usernames before comparing them, URLs and hostnames, CSS and HTML, and cleaning up text typed with Caps Lock on.",
    code: ['"User Account ID".toLowerCase()   // JavaScript', '"User Account ID".lower()   # Python'],
  },
  {
    slug: "title-case-converter",
    to: "title",
    label: "Title Case",
    example: "User Account Id",
    rule: 'Every word starts with a capital letter and the rest of the word is lowercase. This converter capitalises every word, including short ones such as "of" and "the"; style guides like AP and Chicago keep those lowercase in the middle of a title, so adjust them by hand if you follow one.',
    where:
      "headings, page titles, button labels in some design systems, and turning identifiers like `user_account_id` into readable labels.",
    code: ['_.startCase("user_account_id")   // lodash: "User Account Id"', '"user account id".title()   # Python'],
  },
  {
    slug: "sentence-case-converter",
    to: "sentence",
    label: "Sentence case",
    example: "User account id",
    rule: "Only the first word starts with a capital letter; the rest is lowercase. Proper nouns aren't detected, so names may need fixing by hand.",
    where:
      "UI copy in most modern design systems (Google's Material, Apple's guidelines for most labels), headings in documentation, and error messages.",
    code: ["s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()   // JavaScript", '"user account id".capitalize()   # Python'],
  },
];

const casePages: IntentPage[] = CASES.map((c) => ({
  slug: c.slug,
  tool: "case-converter",
  group: "Case converters",
  name: `${c.label} converter`,
  title: `${c.label} Converter - convert text online`,
  h1: `${c.label} converter`,
  description: desc(
    `Convert text, variable names and lists of identifiers to ${c.label} (${c.example}). Handles camelCase, snake_case, kebab-case and acronyms like XMLHttpRequest.`,
  ),
  intro: `Paste words or identifiers, one per line, and get them in ${c.label}. ${NOTHING_UPLOADED}`,
  input: { text: "user account id\nXMLHttpRequest\nmax-retry-count\nHTTP2Server", to: c.to },
  body: `## What ${c.label} is

${c.rule} For example, "user account id" becomes \`${c.example}\`.

## Where it's used

${c.label} is the convention for ${c.where}

## Naming conventions by language

| Language | Variables and functions | Types and classes | Constants |
|---|---|---|---|
| JavaScript / TypeScript | camelCase | PascalCase | CONSTANT_CASE |
| Python (PEP 8) | snake_case | PascalCase | CONSTANT_CASE |
| Go | camelCase (unexported), PascalCase (exported) | PascalCase | PascalCase |
| Rust | snake_case | PascalCase | CONSTANT_CASE |
| Java / Kotlin | camelCase | PascalCase | CONSTANT_CASE |
| CSS and URLs | kebab-case | | |
| SQL columns | snake_case | | |

When a JSON API uses a different style from your code, map it in one place instead of by hand: pydantic's \`alias_generator=to_camel\`, Jackson's \`PropertyNamingStrategies.SNAKE_CASE\` or a small key-mapping function at the API boundary.

## How the converter splits words

Input can already be in any case: spaces, underscores, hyphens, dots and slashes all separate words, and so do changes from lowercase to uppercase (\`userAccount\` → user, account). Runs of capitals are read as acronyms, so \`XMLHttpRequest\` splits into XML, Http, Request and \`HTTP2Server\` into HTTP2, Server. Each line is converted separately, which makes it easy to rename a whole list of fields or columns at once.

The output also shows the same input in every other case (camelCase, PascalCase, snake_case, kebab-case, CONSTANT_CASE, Train-Case, dot.case, path/case, Title Case, Sentence case, UPPERCASE and lowercase), so you can copy whichever you need.

## In code

\`\`\`js
${c.code.join("\n")}
\`\`\`

Library implementations differ on acronyms and numbers (lodash turns \`XMLHttpRequest\` into \`xml_http_request\` but \`HTTP2Server\` into \`http_2_server\`), so check edge cases if you mix a converter with generated code. The full [case converter](/tools/case-converter/) has every style in one place.`,
  faq: [
    { q: `What does ${c.label} look like?`, a: `"user account id" in ${c.label} is ${c.example}.` },
    {
      q: "Can I convert many names at once?",
      a: "Yes. Put one name per line; each line is converted on its own, so you can paste a list of columns, fields or keys.",
    },
    {
      q: "How are acronyms handled?",
      a: "A run of capitals is treated as one word: XMLHttpRequest becomes XML, Http, Request, then each word is re-cased for the target style.",
    },
    { q: "Is my text uploaded?", a: "No. Conversion happens in your browser and nothing is sent anywhere." },
  ],
}));

// ───────────────────────────── Epoch ─────────────────────────────

const epochPages: IntentPage[] = [
  {
    slug: "epoch-to-date",
    tool: "timestamp-converter",
    group: "Epoch and Unix time",
    name: "Epoch to date",
    title: "Epoch to Date Converter - Unix timestamp to date",
    h1: "Epoch to date converter",
    description: desc(
      "Convert a Unix epoch timestamp to a human-readable date in UTC, IST and any timezone. Detects seconds, milliseconds, microseconds and nanoseconds automatically.",
    ),
    intro: `Paste a Unix timestamp to see the date and time in UTC, your timezones and ISO 8601. ${NOTHING_UPLOADED}`,
    input: { value: "1796860800", timezones: ["UTC", "Asia/Kolkata", "America/New_York"] },
    body: `## What an epoch timestamp is

Unix time counts the seconds since **1 January 1970 00:00:00 UTC**, the Unix epoch, ignoring leap seconds. \`1796860800\` is 2026-12-10 00:00:00 UTC. Because it's a single number with no timezone, it's how databases, logs, JWTs (\`iat\`, \`exp\`), APIs and file systems usually store moments in time.

## Seconds, milliseconds or nanoseconds?

The converter detects the unit from the number of digits:

| Digits (around 2026) | Unit | Example | Used by |
|---|---|---|---|
| 10 | seconds | 1796860800 | Unix, JWT, most APIs, PostgreSQL \`extract(epoch …)\` |
| 13 | milliseconds | 1796860800000 | JavaScript \`Date.now()\`, Java, Kafka |
| 16 | microseconds | 1796860800000000 | Python \`time.time_ns()//1000\`, BigQuery |
| 19 | nanoseconds | 1796860800000000000 | Go \`UnixNano()\`, Prometheus, OpenTelemetry |

If a value is ambiguous, set the unit by hand. The result shows ISO 8601, RFC 2822, a relative time ("in 3 days") and the date in each timezone you choose.

## Reference timestamps

| Unix seconds | UTC |
|---|---|
| 0 | 1970-01-01 00:00:00 |
| 1000000000 | 2001-09-09 01:46:40 |
| 1700000000 | 2023-11-14 22:13:20 |
| 1800000000 | 2027-01-15 08:00:00 |
| 2000000000 | 2033-05-18 03:33:20 |
| 2147483647 | 2038-01-19 03:14:07 |

A quick sanity check when reading logs: through 2026 a seconds timestamp starts with 17, and from mid-January 2027 it starts with 18. A 13-digit value starting with 17 or 18 is the same moment in milliseconds. If you see 10 digits starting with 1 but the date comes out wrong by hours, the source probably wrote local time instead of UTC.

The last row is the **year 2038 problem**: it's the largest value a signed 32-bit integer can hold, so systems that still store time in 32 bits will overflow one second later. Modern Linux, databases and languages use 64-bit time, but old embedded devices and some file formats don't.

## In code

\`\`\`sh
date -u -d @1796860800          # GNU/Linux
date -u -r 1796860800           # macOS
\`\`\`

\`\`\`js
new Date(1796860800 * 1000).toISOString()   // seconds → ms
\`\`\`

\`\`\`python
datetime.fromtimestamp(1796860800, tz=timezone.utc)
\`\`\`

The most common bug is mixing seconds and milliseconds: a seconds value read as milliseconds lands in January 1970, and a milliseconds value read as seconds lands tens of thousands of years in the future. To go the other way, use [date to epoch](/date-to-epoch/).`,
    faq: [
      { q: "What is the Unix epoch?", a: "00:00:00 UTC on 1 January 1970. Unix timestamps count seconds from that moment." },
      {
        q: "Why is my date in 1970?",
        a: "You probably passed a seconds timestamp where milliseconds were expected (JavaScript's Date takes milliseconds). Multiply by 1000.",
      },
      {
        q: "Does Unix time include leap seconds?",
        a: "No. Unix time pretends every day has exactly 86,400 seconds, so a leap second repeats or smears a second rather than adding one.",
      },
      { q: "Is anything uploaded?", a: "No. The conversion runs in your browser." },
    ],
  },
  {
    slug: "date-to-epoch",
    tool: "timestamp-converter",
    group: "Epoch and Unix time",
    name: "Date to epoch",
    title: "Date to Epoch Converter - date to Unix timestamp",
    h1: "Date to epoch converter",
    description: desc(
      "Convert a date and time to a Unix epoch timestamp in seconds and milliseconds. Reads ISO 8601 and common formats in any timezone, including IST.",
    ),
    intro: `Type a date, pick the timezone it's in, and get the Unix timestamp in seconds and milliseconds. ${NOTHING_UPLOADED}`,
    input: { value: "2026-12-10 09:30", inputTimezone: "Asia/Kolkata", timezones: ["UTC", "Asia/Kolkata"] },
    body: `## How dates become timestamps

A Unix timestamp is the number of seconds between a moment and 1970-01-01 00:00:00 UTC. To compute it, the date has to be pinned to a timezone first: "2026-12-10 09:30" in India (IST, UTC+5:30) is 04:00 UTC, which is \`1796875200\`. The same wall-clock time in New York is a different moment and a different timestamp. That's why the converter asks which timezone a date without an offset is in.

## Accepted formats

- ISO 8601 with an offset or Z: \`2026-12-10T09:30:00+05:30\`, \`2026-12-10T04:00:00Z\`. The offset wins over the timezone setting.
- Date and time without an offset: \`2026-12-10 09:30\` or \`2026-12-10T09:30\`, read in the timezone you choose.
- A date alone, \`2026-12-10\`, is midnight in that timezone.

The result gives seconds and milliseconds, plus ISO 8601 in UTC and the time in other timezones, so you can check you picked the right one.

## Reference timestamps

| Unix seconds | UTC |
|---|---|
| 0 | 1970-01-01 00:00:00 |
| 1000000000 | 2001-09-09 01:46:40 |
| 1700000000 | 2023-11-14 22:13:20 |
| 1800000000 | 2027-01-15 08:00:00 |
| 2000000000 | 2033-05-18 03:33:20 |
| 2147483647 | 2038-01-19 03:14:07 |

A quick sanity check when reading logs: through 2026 a seconds timestamp starts with 17, and from mid-January 2027 it starts with 18. A 13-digit value starting with 17 or 18 is the same moment in milliseconds. If you see 10 digits starting with 1 but the date comes out wrong by hours, the source probably wrote local time instead of UTC.

The last row is the **year 2038 problem**: it's the largest value a signed 32-bit integer can hold, so systems that still store time in 32 bits will overflow one second later. Modern Linux, databases and languages use 64-bit time, but old embedded devices and some file formats don't.

## In code

\`\`\`sh
date -d '2026-12-10 09:30 IST' +%s        # GNU/Linux (TZ abbreviations vary)
TZ=Asia/Kolkata date -j -f '%Y-%m-%d %H:%M' '2026-12-10 09:30' +%s   # macOS
\`\`\`

\`\`\`js
Math.floor(Date.parse("2026-12-10T09:30:00+05:30") / 1000)
\`\`\`

\`\`\`python
int(datetime(2026, 12, 10, 9, 30, tzinfo=ZoneInfo("Asia/Kolkata")).timestamp())
\`\`\`

Watch out for daylight saving time in zones that use it: some local times happen twice in autumn and never in spring. To go the other way, use [epoch to date](/epoch-to-date/).`,
    faq: [
      {
        q: "Does the timezone change the timestamp?",
        a: "Yes. The same wall-clock time in two timezones is two different moments, so the Unix timestamps differ by the offset between them.",
      },
      {
        q: "Seconds or milliseconds?",
        a: "Both are shown. Unix tools and most APIs use seconds; JavaScript and Java use milliseconds.",
      },
      { q: "What does a date without a time mean?", a: "Midnight at the start of that day, in the timezone you selected." },
      { q: "Is anything uploaded?", a: "No. The conversion runs in your browser." },
    ],
  },
  {
    slug: "milliseconds-to-date",
    tool: "timestamp-converter",
    group: "Epoch and Unix time",
    name: "Milliseconds to date",
    title: "Milliseconds to Date - convert ms timestamps",
    h1: "Milliseconds to date converter",
    description: desc(
      "Convert a millisecond Unix timestamp, like JavaScript's Date.now(), to a readable date in UTC and your timezones, with ISO 8601 and relative time.",
    ),
    intro: `Paste a 13-digit millisecond timestamp to see the exact date and time. ${NOTHING_UPLOADED}`,
    input: { value: "1796860800123", unit: "ms", timezones: ["UTC", "Asia/Kolkata"] },
    body: `## Millisecond timestamps

A millisecond timestamp counts milliseconds since 1970-01-01 00:00:00 UTC, so it's the seconds value times 1000 plus the milliseconds. Around 2026 it has 13 digits: \`1796860800123\` is 2026-12-10 00:00:00.123 UTC.

Milliseconds are the native unit of JavaScript (\`Date.now()\`, \`new Date().getTime()\`), Java (\`System.currentTimeMillis()\`), Kafka record timestamps, Elasticsearch \`epoch_millis\` and many browser and mobile analytics events. Unix tools, Python's \`time.time()\` and JWT claims use seconds instead.

## Reading the result

The page keeps the millisecond part in the ISO 8601 output (\`2026-12-10T00:00:00.123Z\`), shows the time in each timezone you add, and gives the equivalent seconds value for systems that need it. The unit is set to milliseconds here; switch it to auto to let the converter guess from the number of digits.

## Reference timestamps

| Unix seconds | UTC |
|---|---|
| 0 | 1970-01-01 00:00:00 |
| 1000000000 | 2001-09-09 01:46:40 |
| 1700000000 | 2023-11-14 22:13:20 |
| 1800000000 | 2027-01-15 08:00:00 |
| 2000000000 | 2033-05-18 03:33:20 |
| 2147483647 | 2038-01-19 03:14:07 |

A quick sanity check when reading logs: through 2026 a seconds timestamp starts with 17, and from mid-January 2027 it starts with 18. A 13-digit value starting with 17 or 18 is the same moment in milliseconds. If you see 10 digits starting with 1 but the date comes out wrong by hours, the source probably wrote local time instead of UTC.

The last row is the **year 2038 problem**: it's the largest value a signed 32-bit integer can hold, so systems that still store time in 32 bits will overflow one second later. Modern Linux, databases and languages use 64-bit time, but old embedded devices and some file formats don't.

## In code

\`\`\`js
new Date(1796860800123).toISOString()          // "2026-12-10T00:00:00.123Z"
\`\`\`

\`\`\`python
datetime.fromtimestamp(1796860800123 / 1000, tz=timezone.utc)
\`\`\`

\`\`\`sql
-- PostgreSQL
SELECT to_timestamp(1796860800123 / 1000.0);
\`\`\`

\`\`\`sh
date -u -d @$((1796860800123 / 1000))     # GNU date takes seconds
\`\`\`

If a millisecond value is treated as seconds, you get a date tens of thousands of years from now; if seconds are treated as milliseconds, you land in January 1970. For seconds, use [epoch to date](/epoch-to-date/).`,
    faq: [
      {
        q: "How many digits does a millisecond timestamp have?",
        a: "13 for dates between 2001 and 2286. Seconds timestamps have 10 digits over the same range.",
      },
      {
        q: "How do I convert milliseconds to seconds?",
        a: "Divide by 1000 and drop the fraction, or keep it if you need sub-second precision.",
      },
      {
        q: "Which languages use milliseconds?",
        a: "JavaScript, Java and Kotlin by default. Python, Go and Unix tools use seconds (or nanoseconds in Go).",
      },
      { q: "Is anything uploaded?", a: "No. The conversion runs in your browser." },
    ],
  },
  {
    slug: "epoch-to-ist",
    tool: "timestamp-converter",
    group: "Epoch and Unix time",
    name: "Epoch to IST",
    title: "Epoch to IST - Unix timestamp to Indian time",
    h1: "Epoch to IST converter",
    description: desc(
      "Convert a Unix epoch timestamp to Indian Standard Time (IST, UTC+5:30), with the UTC time alongside. Works with seconds and milliseconds.",
    ),
    intro: `Paste a Unix timestamp to see it in Indian Standard Time and UTC. ${NOTHING_UPLOADED}`,
    input: { value: "1796860800", timezones: ["Asia/Kolkata", "UTC"] },
    body: `## Unix time in IST

Indian Standard Time is UTC+5:30 all year: India doesn't use daylight saving time, so converting is always "add 5 hours 30 minutes to UTC". The timestamp \`1796860800\` is 2026-12-10 00:00 UTC, which is **05:30 IST** on the same day.

The IANA timezone name for IST is \`Asia/Kolkata\` (older systems may show \`Asia/Calcutta\`, an alias for the same zone). Use the IANA name in code rather than the abbreviation "IST", which also means Irish Standard Time and Israel Standard Time in some libraries.

## Common places you'll see this

- Server logs and cron jobs that run in UTC while your team works in IST: a job scheduled for 03:30 UTC runs at 09:00 IST.
- JWT \`iat\` and \`exp\` claims, which are always UTC seconds.
- Payment gateway and UPI webhooks, which often send epoch seconds or milliseconds.

## Reference timestamps

| Unix seconds | UTC |
|---|---|
| 0 | 1970-01-01 00:00:00 |
| 1000000000 | 2001-09-09 01:46:40 |
| 1700000000 | 2023-11-14 22:13:20 |
| 1800000000 | 2027-01-15 08:00:00 |
| 2000000000 | 2033-05-18 03:33:20 |
| 2147483647 | 2038-01-19 03:14:07 |

A quick sanity check when reading logs: through 2026 a seconds timestamp starts with 17, and from mid-January 2027 it starts with 18. A 13-digit value starting with 17 or 18 is the same moment in milliseconds. If you see 10 digits starting with 1 but the date comes out wrong by hours, the source probably wrote local time instead of UTC.

The last row is the **year 2038 problem**: it's the largest value a signed 32-bit integer can hold, so systems that still store time in 32 bits will overflow one second later. Modern Linux, databases and languages use 64-bit time, but old embedded devices and some file formats don't.

## In code

\`\`\`sh
TZ=Asia/Kolkata date -d @1796860800      # GNU/Linux
TZ=Asia/Kolkata date -r 1796860800       # macOS
\`\`\`

\`\`\`js
new Date(1796860800 * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
\`\`\`

\`\`\`python
datetime.fromtimestamp(1796860800, tz=ZoneInfo("Asia/Kolkata"))
\`\`\`

\`\`\`sql
-- PostgreSQL
SELECT to_timestamp(1796860800) AT TIME ZONE 'Asia/Kolkata';
\`\`\`

Add more timezones to compare, or go from an IST date back to a timestamp with [date to epoch](/date-to-epoch/).`,
    faq: [
      { q: "What is IST in UTC?", a: "UTC+5:30, with no daylight saving time, so the offset never changes." },
      { q: "What's the timezone name for IST in code?", a: "Asia/Kolkata. Asia/Calcutta is an older alias for the same zone." },
      {
        q: "Does it work with milliseconds?",
        a: "Yes. 13-digit values are detected as milliseconds automatically, or you can set the unit.",
      },
      { q: "Is anything uploaded?", a: "No. The conversion runs in your browser." },
    ],
  },
];

// ───────────────────────────── Data sizes ─────────────────────────────

const SIZES = [
  {
    slug: "bits-to-bytes",
    from: "bits",
    to: "bytes",
    value: "64 bits",
    fact: "A byte is 8 bits, so divide the number of bits by 8. 64 bits is 8 bytes.",
    when: "reading protocol specs and data types (a 32-bit integer takes 4 bytes), key sizes (a 256-bit key is 32 bytes) and network speeds, which are always in bits.",
  },
  {
    slug: "kb-to-mb",
    from: "KB",
    to: "MB",
    value: "2048 KB",
    fact: "In decimal (SI) units, 1 MB is 1,000 KB, so 2048 KB is 2.048 MB. If your system means binary units, 1 MiB is 1,024 KiB and 2048 KiB is exactly 2 MiB.",
    when: "upload limits, image sizes and email attachments.",
  },
  {
    slug: "mb-to-gb",
    from: "MB",
    to: "GB",
    value: "1500 MB",
    fact: '1 GB is 1,000 MB in decimal units, so 1500 MB is 1.5 GB. Windows divides by 1,024 but still writes "GB", so it shows the same file as about 1.4 GB.',
    when: "mobile data plans, cloud storage quotas and download sizes.",
  },
  {
    slug: "gb-to-mb",
    from: "GB",
    to: "MB",
    value: "2 GB",
    fact: "Multiply by 1,000 in decimal units: 2 GB is 2,000 MB. In binary units, 2 GiB is 2,048 MiB.",
    when: "splitting data plans or storage between apps, and RAM or disk limits in container settings.",
  },
  {
    slug: "gb-to-tb",
    from: "GB",
    to: "TB",
    value: "500 GB",
    fact: "1 TB is 1,000 GB in decimal units, so 500 GB is 0.5 TB. In binary, 1 TiB is 1,024 GiB.",
    when: "choosing drives and cloud storage tiers.",
  },
  {
    slug: "tb-to-gb",
    from: "TB",
    to: "GB",
    value: "1 TB",
    fact: 'A 1 TB drive holds 1,000,000,000,000 bytes, which is 1,000 GB in decimal units but only about 931 GiB in binary. That\'s why Windows shows a new 1 TB drive as "931 GB": nothing is missing.',
    when: "explaining why a drive looks smaller than advertised.",
  },
  {
    slug: "mib-to-mb",
    from: "MiB",
    to: "MB",
    value: "512 MiB",
    fact: "A mebibyte is 1,048,576 bytes (2²⁰); a megabyte is 1,000,000 bytes. 512 MiB is about 536.87 MB.",
    when: "Kubernetes memory limits (`512Mi`), RAM sizes and Linux tools, which use binary units, compared with cloud pricing in decimal units.",
  },
  {
    slug: "gib-to-gb",
    from: "GiB",
    to: "GB",
    value: "16 GiB",
    fact: "A gibibyte is 1,073,741,824 bytes (2³⁰), about 7.4% more than a gigabyte. 16 GiB is about 17.18 GB.",
    when: "comparing RAM (sold in binary GiB but labelled GB) and VM sizes with storage sold in decimal GB.",
  },
  {
    slug: "mbps-to-mb-per-second",
    from: "Mbps",
    to: "MB/s",
    value: "100 Mbps",
    fact: "Internet speeds are in megabits per second; download managers show megabytes per second. Divide by 8: 100 Mbps is at most 12.5 MB/s, before protocol overhead.",
    when: "working out real download speeds from an internet plan.",
  },
];

const sizePages: IntentPage[] = SIZES.map((z) => ({
  slug: z.slug,
  tool: "byte-size-converter",
  group: "Data size converters",
  name: `${z.from} to ${z.to}`,
  title: `${z.from} to ${z.to} Converter - decimal and binary`,
  h1: `${z.from} to ${z.to} converter`,
  description: desc(
    `Convert ${z.from} to ${z.to} with both decimal (1000) and binary (1024) units side by side, so you can see which one your app, drive or plan means.`,
  ),
  intro: `Type a size in ${z.from} to see it in ${z.to} and every other unit, decimal and binary. ${NOTHING_UPLOADED}`,
  input: { value: z.value },
  body: `## ${z.from} to ${z.to}

${z.fact}

You'll need this conversion for ${z.when}

## Decimal and binary units

Two systems use similar names:

| Decimal (SI) | Bytes | Binary (IEC) | Bytes |
|---|---|---|---|
| 1 kB | 1,000 | 1 KiB | 1,024 |
| 1 MB | 1,000,000 | 1 MiB | 1,048,576 |
| 1 GB | 1,000,000,000 | 1 GiB | 1,073,741,824 |
| 1 TB | 10¹² | 1 TiB | 1,099,511,627,776 |

Drive makers, network speeds, macOS (since 10.6) and most cloud pricing use decimal units. RAM, Windows Explorer, Kubernetes (\`Mi\`, \`Gi\`) and many Linux tools use binary units, and Windows labels them "KB, MB, GB" anyway. The converter shows both, and a convention switch decides how an ambiguous "GB" is read.

## Which tools use which units

- **Decimal:** macOS Finder (since 10.6), drive and memory-card packaging, network speeds, \`df -H\` and \`ls --si\` on Linux.
- **Binary:** Windows Explorer (labelled KB, MB, GB), RAM, \`ls -lh\`, \`du -h\` and \`free -h\` on Linux, Kubernetes \`Mi\` and \`Gi\` quantities, and AWS EBS volume sizes (GiB).
- **Kubernetes** accepts both, which is a classic mistake: \`memory: 512M\` is 512,000,000 bytes, \`512Mi\` is 536,870,912.

## Bits and bytes

Lowercase **b** means bits and uppercase **B** means bytes: 1 MB = 8 Mb. Network speeds are in bits per second, file sizes in bytes. Type sizes like \`1.5 GB\`, \`512 MiB\`, \`100 Mbps\` or plain bytes; the result lists every unit from bytes to petabytes plus download times at common speeds. For a specific connection, use the [transfer time calculator](/tools/transfer-time-calculator/).

## In the terminal

\`\`\`sh
numfmt --to=si 1500000000      # 1.5G   (decimal)
numfmt --to=iec 1500000000     # 1.4G   (binary)
du -h file.iso                 # binary units on Linux
\`\`\``,
  faq: [
    { q: `How many ${z.to} are in one ${z.from}?`, a: z.fact },
    {
      q: "Why does my drive show less space than advertised?",
      a: "Drives are sold in decimal units (1 TB = 10¹² bytes) but Windows reports binary units labelled GB, so 1 TB shows as about 931 GB. The space isn't missing.",
    },
    { q: "What's the difference between MB and Mb?", a: "MB is megabytes, Mb is megabits. One byte is 8 bits, so 1 MB = 8 Mb." },
    { q: "Is anything uploaded?", a: "No. The conversion runs in your browser." },
  ],
}));

// ───────────────────────────── CSS units ─────────────────────────────

const CSS = [
  {
    slug: "px-to-rem",
    from: "px",
    to: "rem",
    value: "24px",
    res: "24px = 1.5rem",
    how: "Divide pixels by the root font size: with the default 16px root, 24px ÷ 16 = 1.5rem.",
  },
  {
    slug: "rem-to-px",
    from: "rem",
    to: "px",
    value: "1.5rem",
    res: "1.5rem = 24px",
    how: "Multiply rem by the root font size: 1.5rem × 16px = 24px with the browser default.",
  },
  {
    slug: "px-to-em",
    from: "px",
    to: "em",
    value: "18px",
    res: "18px = 1.125em",
    how: "Divide pixels by the parent element's font size: 18px ÷ 16px = 1.125em.",
  },
  {
    slug: "em-to-px",
    from: "em",
    to: "px",
    value: "1.25em",
    res: "1.25em = 20px",
    how: "Multiply em by the parent's font size: 1.25em × 16px = 20px.",
  },
  {
    slug: "pt-to-px",
    from: "pt",
    to: "px",
    value: "12pt",
    res: "12pt = 16px",
    how: "CSS defines 1pt as 1/72 inch and 1px as 1/96 inch, so px = pt × 96 ÷ 72 = pt × 4/3. 12pt is exactly 16px.",
  },
  {
    slug: "px-to-vw",
    from: "px",
    to: "vw",
    value: "320px",
    res: "320px = 22.22vw at a 1440px viewport",
    how: "1vw is 1% of the viewport width, so vw = px ÷ viewport width × 100. 320px on a 1440px-wide screen is 22.22vw.",
  },
];

const cssPages: IntentPage[] = CSS.map((c) => ({
  slug: c.slug,
  tool: "css-unit-converter",
  group: "CSS unit converters",
  name: `${c.from} to ${c.to}`,
  title: `${c.from.toUpperCase()} to ${c.to.toUpperCase()} Converter - CSS units`,
  h1: `${c.from} to ${c.to} converter`,
  description: desc(
    `Convert CSS ${c.from} to ${c.to} with your own root font size, parent size and viewport. Converts whole values like "16px 24px" and shows every unit at once.`,
  ),
  intro: `Type a ${c.from} value to get ${c.to} and every other CSS unit, using your root size and viewport. ${NOTHING_UPLOADED}`,
  input: { value: c.value },
  body: `## ${c.from} to ${c.to}

${c.how} So **${c.res}**.

Change the root font size, parent font size or viewport in the options if your project uses different values, for example a 10px root (\`html { font-size: 62.5% }\`) that makes 1rem equal 10px.

## The units

- **px**: a CSS pixel, 1/96 of an inch. Not a physical screen pixel: on a 2× display one CSS pixel covers four device pixels.
- **rem**: relative to the root (\`html\`) font size. 16px by default in every browser, and it follows the user's font-size setting, which is why rem is the accessible choice for type and spacing.
- **em**: relative to the font size of the element's parent (or the element itself for properties other than \`font-size\`). It compounds when nested, so 1.2em inside 1.2em is 1.44 times the root.
- **pt**: a typographic point, 1/72 inch. Mostly used in print stylesheets.
- **vw / vh**: 1% of the viewport's width or height. Useful for fluid layouts, often inside \`clamp()\`.

## Common sizes at a 16px root

| px | rem | | px | rem |
|---|---|---|---|---|
| 10 | 0.625 | | 20 | 1.25 |
| 12 | 0.75 | | 24 | 1.5 |
| 14 | 0.875 | | 32 | 2 |
| 16 | 1 | | 48 | 3 |
| 18 | 1.125 | | 64 | 4 |

Tailwind CSS uses the same root: one spacing unit is 0.25rem (4px), so \`p-6\` is 1.5rem (24px).

## Whole values

You can paste several values separated by spaces, such as a padding shorthand \`16px 24px\`, and every value is converted, keeping the order. The table lists the result in px, rem, em, %, pt, vw, vh and physical units.

## In code

\`\`\`css
/* 24px heading that scales with the user's font size */
h2 { font-size: 1.5rem; }
/* fluid size between 16px and 24px */
p { font-size: clamp(1rem, 0.75rem + 1vw, 1.5rem); }
\`\`\`

\`\`\`scss
@function rem($px, $root: 16px) { @return math.div($px, $root) * 1rem; }
\`\`\``,
  faq: [
    { q: `How do I convert ${c.from} to ${c.to}?`, a: c.how },
    {
      q: "What is 1rem in pixels?",
      a: "16px by default, because browsers use a 16px root font size. If a user or your CSS changes the root size, 1rem changes with it.",
    },
    {
      q: "Should I use rem or px?",
      a: "Use rem for font sizes and most spacing so text scales with the user's browser setting. px is fine for borders and fine details.",
    },
    { q: "Is anything uploaded?", a: "No. The conversion runs in your browser." },
  ],
}));

// ───────────────────────────── Colours ─────────────────────────────

type ColorFmt = "hex" | "rgb" | "hsl" | "hwb" | "oklch" | "oklab" | "lab" | "lch" | "cmyk";

const FMT: Record<ColorFmt, { label: string; sample: string; what: string; css: string }> = {
  hex: {
    label: "HEX",
    sample: "#3654d1",
    what: "a hex colour writes the red, green and blue channels as two hexadecimal digits each (00-ff), so #3654d1 is red 0x36 (54), green 0x54 (84), blue 0xd1 (209). An optional fourth pair is the alpha.",
    css: "every browser, in CSS, SVG and HTML; the most common format in design handoff",
  },
  rgb: {
    label: "RGB",
    sample: "rgb(54, 84, 209)",
    what: "rgb() gives the red, green and blue channels of an sRGB colour from 0 to 255 (or as percentages), with an optional alpha: rgb(54 84 209 / 50%).",
    css: "every browser; also the format most image editors and canvas APIs use",
  },
  hsl: {
    label: "HSL",
    sample: "hsl(228.4, 62.75%, 51.57%)",
    what: "hsl() describes a colour by hue (0-360°), saturation and lightness. It's easy to reason about, but its lightness isn't perceptual: hsl(60 100% 50%) yellow looks much lighter than hsl(240 100% 50%) blue.",
    css: "every browser; common in design tokens and theme systems",
  },
  hwb: {
    label: "HWB",
    sample: "hwb(228.4 21.18% 18.04%)",
    what: "hwb() is hue plus how much white and black to mix in, a model designed to be easier for people to pick colours with than HSL.",
    css: "all current browsers (CSS Color 4)",
  },
  oklch: {
    label: "OKLCH",
    sample: "oklch(50.19% 0.1954 268.09)",
    what: "oklch() describes a colour by perceptual lightness, chroma and hue in the OKLab space designed by Björn Ottosson in 2020. Equal L values look equally light, which makes it the best format for palettes and accessible design tokens, and it can express colours beyond sRGB (Display P3).",
    css: "all current browsers since 2023 (CSS Color 4); used by Tailwind CSS v4's default palette",
  },
  oklab: {
    label: "OKLab",
    sample: "oklab(50.19% -0.0065 -0.1953)",
    what: "oklab() is the rectangular form of OKLCH: lightness plus a (green-red) and b (blue-yellow) axes. It's the best space for mixing and gradients, which is why color-mix() and gradients can interpolate in it.",
    css: "all current browsers (CSS Color 4)",
  },
  lab: {
    label: "Lab",
    sample: "lab(39.65% 23.83 -69.18)",
    what: "lab() is CIE L*a*b* with the D50 white point that CSS uses: lightness 0-100 plus a and b axes. It's the classic device-independent colour space of print and photo software.",
    css: "all current browsers (CSS Color 4); Photoshop, Figma and colour-management tools",
  },
  lch: {
    label: "LCH",
    sample: "lch(39.65% 73.17 289)",
    what: "lch() is CIE Lab in polar form: lightness, chroma and hue. It predates OKLCH and is less uniform in blues, but it's still common in design tools.",
    css: "all current browsers (CSS Color 4)",
  },
  cmyk: {
    label: "CMYK",
    sample: "cmyk(74.16% 59.81% 0% 18.04%)",
    what: "CMYK gives the cyan, magenta, yellow and black ink percentages used in printing. Converting from a screen colour with the plain formula (K = 1 - max(R, G, B)) gives a reasonable starting point, but real print colours depend on the paper and press profile, so final values should come from your printer's ICC profile.",
    css: "not CSS colour you can render (browsers don't support device-cmyk() yet); used in print and brand guidelines",
  },
};

const HOW: Partial<Record<string, string>> = {
  "hex>rgb": "Split the hex into three pairs and read each as a base-16 number: 36 → 54, 54 → 84, d1 → 209.",
  "rgb>hex": "Write each channel (0-255) as two hexadecimal digits and join them: 54 → 36, 84 → 54, 209 → d1, giving #3654d1.",
  "rgb>hsl":
    "Scale the channels to 0-1, take the max and min: lightness is their average, saturation depends on their difference and the lightness, and hue comes from which channel is largest.",
  "hsl>rgb":
    "Compute chroma from saturation and lightness, place it on the colour wheel by hue (six 60° sectors), then add the lightness offset to each channel.",
};

function how(from: ColorFmt, to: ColorFmt): string {
  const direct = HOW[`${from}>${to}`];
  if (direct) return direct;
  const via = (f: ColorFmt) => (f === "hex" || f === "rgb" || f === "hsl" || f === "hwb" || f === "cmyk" ? "sRGB" : f);
  const steps: Record<string, string> = {
    oklch: "sRGB → linear light → LMS cone response (Ottosson's matrices) → cube root → OKLab → polar OKLCH",
    oklab: "sRGB → linear light → LMS cone response (Ottosson's matrices) → cube root → OKLab",
    lab: "sRGB → linear light → CIE XYZ (D65) → Bradford adaptation to D50 → CIE Lab",
    lch: "sRGB → linear light → CIE XYZ (D65) → Bradford adaptation to D50 → CIE Lab → polar LCH",
    cmyk: "sRGB → K = 1 - max(R, G, B) → C, M and Y from what's left of each channel",
  };
  const target = steps[to] ?? (via(to) === "sRGB" ? `sRGB → ${FMT[to].label}` : "");
  const source =
    from === "hex" || from === "rgb" ? "" : `First ${FMT[from].label} is converted to sRGB (the inverse of its own formula). `;
  return `${source}Then the colour goes ${target}. The same matrices browsers use are applied, so the values match what DevTools shows.`;
}

/** Where rounding in the source sample shifts the last digit of the target (tested against the tool). */
const CLAIM: Record<string, string> = { "hsl>oklch": "oklch(50.19% 0.1954 268.1)" };

const PAIRS: [ColorFmt, ColorFmt][] = [
  ["hex", "rgb"],
  ["rgb", "hex"],
  ["hex", "hsl"],
  ["hsl", "hex"],
  ["rgb", "hsl"],
  ["hsl", "rgb"],
  ["hex", "oklch"],
  ["oklch", "hex"],
  ["rgb", "oklch"],
  ["oklch", "rgb"],
  ["hsl", "oklch"],
  ["hex", "oklab"],
  ["hex", "lab"],
  ["lab", "hex"],
  ["hex", "lch"],
  ["hex", "hwb"],
  ["hex", "cmyk"],
  ["cmyk", "hex"],
  ["rgb", "cmyk"],
  ["cmyk", "rgb"],
];

const colorPages: IntentPage[] = PAIRS.map(([from, to]) => {
  const F = FMT[from];
  const T = FMT[to];
  const slug = `${from}-to-${to}`;
  return {
    slug,
    tool: "color-converter",
    group: "Colour converters",
    name: `${F.label} to ${T.label}`,
    title: `${F.label} to ${T.label} Converter - colour codes`,
    h1: `${F.label} to ${T.label} converter`,
    description: desc(
      `Convert ${F.label} colours to ${T.label} (and HEX, RGB, HSL, OKLCH, Lab, CMYK) with a live swatch and WCAG contrast check against white and black.`,
    ),
    intro: `Enter a ${F.label} colour to get its ${T.label} value and every other format, with a contrast check. ${NOTHING_UPLOADED}`,
    input: { color: F.sample },
    body: `## ${F.label} to ${T.label}

The sample ${F.label} colour \`${F.sample}\` is \`${CLAIM[`${from}>${to}`] ?? T.sample}\` in ${T.label}. ${how(from, to)}

## About ${F.label}

In short, ${F.what} Supported by ${F.css}.

## About ${T.label}

In short, ${T.what} Supported by ${T.css}.

## Every format at once

The converter reads hex (\`#rgb\`, \`#rrggbb\`, \`#rrggbbaa\`), rgb(), hsl(), hwb(), lab(), lch(), oklab(), oklch(), cmyk() and the 148 CSS colour names, and always shows the result in all of them, so the same page works for ${T.label} to ${F.label} too. Colours outside sRGB (possible in OKLCH, OKLab, Lab and LCH) are flagged, and hex, RGB and HSL show the nearest sRGB colour.

It also checks WCAG 2.2 contrast against white and black (AA needs 4.5:1 for normal text) and, if you add a background, against that colour. The full [colour converter](/tools/color-converter/) has the same features with the background field.

## Which format to use

Hex and rgb() are universal and the safest for handoff and email templates. For design tokens and palettes, OKLCH is the better source of truth: lightness steps look even, and adjusting chroma or hue doesn't shift perceived brightness the way HSL does. Keep CMYK for print specs only, and get final print values from your printer's profile.

## In CSS

\`\`\`css
.brand {
  color: ${F.sample.startsWith("cmyk") ? "#3654d1" : F.sample};
  /* same colour */
  color: ${T.sample.startsWith("cmyk") ? "oklch(50.19% 0.1954 268.09)" : T.sample};
}
\`\`\``,
    faq: [
      {
        q: `How do I convert ${F.label} to ${T.label}?`,
        a: `Enter the ${F.label} value; the ${T.label} value appears instantly. ${how(from, to).split(". ")[0]}.`,
      },
      {
        q: "Why can a converted colour look slightly different?",
        a: "Rounding, and gamut: OKLCH, Lab and LCH can describe colours outside sRGB, which hex and RGB can't show, so the nearest sRGB colour is used. CMYK also depends on the print profile.",
      },
      {
        q: "Does it check contrast?",
        a: "Yes. Every colour is checked against white and black using the WCAG 2.2 formula, and against any background you add.",
      },
      { q: "Is anything uploaded?", a: "No. The conversion runs in your browser." },
    ],
  };
});

// ───────────────────────────── Number bases ─────────────────────────────

type Base = "bin" | "oct" | "dec" | "hex";
const BASE: Record<Base, { label: string; radix: number; digits: string; where: string; prefix: string }> = {
  bin: {
    label: "Binary",
    radix: 2,
    digits: "0 and 1",
    where: "bit flags and masks, network subnet masks, hardware registers, and understanding how integers are stored",
    prefix: "0b",
  },
  oct: {
    label: "Octal",
    radix: 8,
    digits: "0 to 7",
    where: "Unix file permissions (`chmod 755`), where each digit is three permission bits, and some older C and Python literals",
    prefix: "0o",
  },
  dec: {
    label: "Decimal",
    radix: 10,
    digits: "0 to 9",
    where: "everyday numbers, and how most APIs and databases display integers",
    prefix: "",
  },
  hex: {
    label: "Hexadecimal",
    radix: 16,
    digits: "0 to 9 and a to f",
    where: "colours (#ff8800), memory addresses, byte dumps, hashes, UUIDs and Unicode code points (U+1F600)",
    prefix: "0x",
  },
};
const SAMPLE: Record<Base, string> = { bin: "101010", oct: "755", dec: "255", hex: "1f4" };

function worked(from: Base, to: Base): string {
  const s = SAMPLE[from];
  const n = Number.parseInt(s, BASE[from].radix);
  const out = n.toString(BASE[to].radix);
  if (from !== "dec") {
    const digits = [...s].reverse();
    const terms = digits
      .map((d, i) => ({ d: Number.parseInt(d, 16), i }))
      .filter((t) => t.d !== 0)
      .reverse()
      .map((t) => `${t.d}×${BASE[from].radix}^${t.i}`);
    const toDec = `${s} in ${BASE[from].label.toLowerCase()} = ${terms.join(" + ")} = ${n}`;
    if (to === "dec") return `${toDec}.`;
    return `${toDec} in decimal, which is \`${out}\` in ${BASE[to].label.toLowerCase()}.`;
  }
  // From decimal: repeated division.
  const steps: string[] = [];
  let q = n;
  while (q > 0) {
    steps.push(
      `${q} ÷ ${BASE[to].radix} = ${Math.floor(q / BASE[to].radix)} remainder ${(q % BASE[to].radix).toString(BASE[to].radix)}`,
    );
    q = Math.floor(q / BASE[to].radix);
  }
  return `Divide by ${BASE[to].radix} repeatedly and read the remainders from the bottom up: ${steps.join("; ")}. So ${n} is \`${out}\`.`;
}

const BASES: Base[] = ["bin", "oct", "dec", "hex"];
const basePages: IntentPage[] = BASES.flatMap((from) =>
  BASES.filter((to) => to !== from).map((to) => {
    const F = BASE[from];
    const T = BASE[to];
    const slug = `${F.label.toLowerCase()}-to-${T.label.toLowerCase()}`;
    const n = Number.parseInt(SAMPLE[from], F.radix);
    const grouping =
      (from === "bin" && (to === "hex" || to === "oct")) || (to === "bin" && (from === "hex" || from === "oct"))
        ? `\n\nThere's a shortcut between binary and ${from === "bin" ? T.label.toLowerCase() : F.label.toLowerCase()}: each ${from === "hex" || to === "hex" ? "hex digit is exactly 4 bits" : "octal digit is exactly 3 bits"}, so you can convert digit by digit by grouping bits from the right.`
        : "";
    return {
      slug,
      tool: "number-base",
      group: "Number base converters",
      name: `${F.label} to ${T.label.toLowerCase()}`,
      title: `${F.label} to ${T.label} Converter - with steps`,
      h1: `${F.label} to ${T.label.toLowerCase()} converter`,
      description: desc(
        `Convert ${F.label.toLowerCase()} to ${T.label.toLowerCase()} instantly, with binary, octal, decimal and hex shown together. Handles big integers, negatives and 0x/0b/0o prefixes.`,
      ),
      intro: `Type a ${F.label.toLowerCase()} number to get it in ${T.label.toLowerCase()}, plus binary, octal, decimal and hex. ${NOTHING_UPLOADED}`,
      input: { value: SAMPLE[from], from },
      body: `## ${F.label} to ${T.label.toLowerCase()}

${worked(from, to)}${grouping}

## The two bases

- **${F.label}** (base ${F.radix}) uses the digits ${F.digits}. You'll meet it in ${F.where}.
- **${T.label}** (base ${T.radix}) uses the digits ${T.digits}. You'll meet it in ${T.where}.

Every number base works the same way: each digit is worth the base raised to its position, counting from 0 on the right. In code, prefixes mark the base: \`0b\` for binary, \`0o\` for octal and \`0x\` for hex, with plain digits meaning decimal.

## 0 to 16 in each base

| Decimal | Binary | Octal | Hex |
|---|---|---|---|
| 0 | 0 | 0 | 0 |
| 1 | 1 | 1 | 1 |
| 2 | 10 | 2 | 2 |
| 4 | 100 | 4 | 4 |
| 7 | 111 | 7 | 7 |
| 8 | 1000 | 10 | 8 |
| 10 | 1010 | 12 | a |
| 15 | 1111 | 17 | f |
| 16 | 10000 | 20 | 10 |
| 255 | 11111111 | 377 | ff |

## Using the converter

The input base is set to ${F.label.toLowerCase()} here, so \`${SAMPLE[from]}\` is read as base ${F.radix} (${n} in decimal). You can also type a prefixed value such as \`0x1f4\` or \`0b1010\` with the base on auto. Numbers of any size work exactly, using big integers, and negative numbers are supported. The output shows all four bases, the bit length and the value in common fixed widths (8, 16, 32 and 64-bit two's complement), and you can add any base from 2 to 36.

## In code

\`\`\`js
parseInt("${SAMPLE[from]}", ${F.radix}).toString(${T.radix})   // "${n.toString(T.radix)}"
\`\`\`

\`\`\`python
${to === "dec" ? `int("${SAMPLE[from]}", ${F.radix})` : to === "hex" ? `hex(int("${SAMPLE[from]}", ${F.radix}))` : to === "oct" ? `oct(int("${SAMPLE[from]}", ${F.radix}))` : `bin(int("${SAMPLE[from]}", ${F.radix}))`}   # ${to === "dec" ? n : `${T.prefix}${n.toString(T.radix)}`}
\`\`\`

\`\`\`sh
echo $((${F.radix}#${SAMPLE[from]}))          # bash: ${F.label.toLowerCase()} to decimal
${to === "bin" ? `echo 'obase=2; ${n}' | bc       # decimal to binary` : `printf '%${to === "hex" ? "x" : to === "oct" ? "o" : "d"}\\n' ${n}         # decimal to ${T.label.toLowerCase()}`}
\`\`\`

For other bases and two's complement views, use the full [number base converter](/tools/number-base/).`,
      faq: [
        {
          q: `What is ${SAMPLE[from]} in ${T.label.toLowerCase()}?`,
          a: `${SAMPLE[from]} in ${F.label.toLowerCase()} is ${n.toString(T.radix)} in ${T.label.toLowerCase()}.`,
        },
        {
          q: `How do I convert ${F.label.toLowerCase()} to ${T.label.toLowerCase()} by hand?`,
          a:
            from === "dec"
              ? `Divide by ${T.radix} repeatedly and write the remainders from last to first.`
              : `Multiply each digit by ${F.radix} to the power of its position (from 0 on the right), add them up to get decimal${to === "dec" ? "" : `, then divide by ${T.radix} repeatedly`}.`,
        },
        {
          q: "Does it handle very large numbers?",
          a: "Yes. It uses arbitrary-precision integers, so 64-bit and larger values convert exactly.",
        },
        { q: "Is anything uploaded?", a: "No. The conversion runs in your browser." },
      ],
    };
  }),
);

export const INTENT_PAGES: IntentPage[] = [
  ...hashPages,
  ...casePages,
  ...epochPages,
  ...sizePages,
  ...cssPages,
  ...colorPages,
  ...basePages,
];

export const intentBySlug = Object.fromEntries(INTENT_PAGES.map((p) => [p.slug, p]));

/** Groups in display order, for link lists. */
export const INTENT_GROUPS = [...new Set(INTENT_PAGES.map((p) => p.group))].map((g) => ({
  group: g,
  pages: INTENT_PAGES.filter((p) => p.group === g),
}));

export const intentsForTool = (tool: string) => INTENT_PAGES.filter((p) => p.tool === tool);
