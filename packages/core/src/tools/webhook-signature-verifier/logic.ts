import { ToolError } from "../../errors";
import { base64ToBytes, bytesToBase64, bytesToHex } from "../../lib/base64url";
import { formatRelative } from "../../lib/time";
import { timingSafeEqual } from "../../lib/timing-safe-equal";

export const PROVIDERS = ["stripe", "github", "slack", "shopify", "razorpay", "standard", "generic"] as const;
export type Provider = (typeof PROVIDERS)[number];
export type Algo = "sha1" | "sha256" | "sha512";
export type Encoding = "hex" | "base64";

export const PROVIDER_NAMES: Record<Provider, string> = {
  stripe: "Stripe",
  github: "GitHub",
  slack: "Slack",
  shopify: "Shopify",
  razorpay: "Razorpay",
  standard: "Standard Webhooks (Svix)",
  generic: "Generic HMAC",
};

// ───────────────────────────── headers ─────────────────────────────

export interface Header {
  name: string;
  value: string;
}

export interface ParsedHeaders {
  list: Header[];
  /** Lines that weren't `Name: value`. A lone line is treated as a bare signature value. */
  bare: string[];
}

const TOKEN = /^([!#$%&'*+.^_`|~0-9A-Za-z-]+):[ \t]*(.*)$/;

/** Accepts a raw header block (as copied from logs, devtools or `curl -H`), or a JSON object. */
export function parseHeaders(text: string): ParsedHeaders {
  const t = text.trim();
  if (!t) return { list: [], bare: [] };
  if (t.startsWith("{")) {
    let obj: unknown;
    try {
      obj = JSON.parse(t);
    } catch {
      throw new ToolError("invalid_headers", "Headers look like JSON but don't parse.", {
        hint: 'Use a JSON object like {"Stripe-Signature": "t=…,v1=…"}, or paste raw "Name: value" lines.',
      });
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj))
      throw new ToolError("invalid_headers", "Headers JSON must be an object of name → value.");
    const list: Header[] = [];
    for (const [name, v] of Object.entries(obj as Record<string, unknown>)) {
      for (const value of Array.isArray(v) ? v : [v]) list.push({ name, value: String(value) });
    }
    return { list, bare: [] };
  }
  const list: Header[] = [];
  const bare: string[] = [];
  for (let line of t.split(/\r?\n/)) {
    line = line.trim();
    if (!line) continue;
    // curl: -H 'Name: value' / --header "Name: value" (trailing backslash continuation)
    const curl = /^(?:-H|--header)\s+(['"])(.*)\1\s*\\?$/.exec(line);
    if (curl) line = curl[2] as string;
    if (/^[A-Z]+ \S+ HTTP\/\d/.test(line) || /^HTTP\/\d/.test(line)) continue; // request/status line
    const m = TOKEN.exec(line);
    if (m) list.push({ name: m[1] as string, value: (m[2] as string).trim() });
    else bare.push(line);
  }
  return { list, bare };
}

function getAll(h: ParsedHeaders, ...names: string[]): Header[] {
  const want = names.map((n) => n.toLowerCase());
  return h.list.filter((x) => want.includes(x.name.toLowerCase()));
}
const get = (h: ParsedHeaders, ...names: string[]) => getAll(h, ...names)[0];

// ───────────────────────────── crypto ─────────────────────────────

const enc = new TextEncoder();
const HASH: Record<Algo, string> = { sha1: "SHA-1", sha256: "SHA-256", sha512: "SHA-512" };

export async function hmac(algo: Algo, key: Uint8Array, message: string): Promise<Uint8Array> {
  // An empty HMAC key is legal (RFC 2104) but WebCrypto rejects zero-length keys; pad as HMAC would.
  const k = key.length ? key : new Uint8Array(1);
  const ck = await crypto.subtle.importKey("raw", k as BufferSource, { name: "HMAC", hash: HASH[algo] }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", ck, enc.encode(message) as BufferSource));
}

export const encode = (bytes: Uint8Array, e: Encoding) => (e === "hex" ? bytesToHex(bytes) : bytesToBase64(bytes));

/** Decode a received signature; undefined if it isn't valid in that encoding. */
export function decodeSig(s: string, e: Encoding): Uint8Array | undefined {
  if (e === "hex") {
    if (!/^(?:[0-9a-fA-F]{2})+$/.test(s)) return undefined;
    return Uint8Array.from(s.match(/../g) as string[], (b) => Number.parseInt(b, 16));
  }
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return undefined;
  try {
    return base64ToBytes(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="));
  } catch {
    return undefined;
  }
}

const DIGEST_LEN: Record<Algo, number> = { sha1: 20, sha256: 32, sha512: 64 };

// ───────────────────────────── schemes ─────────────────────────────

export interface Scheme {
  provider: Provider;
  algo: Algo;
  encoding: Encoding;
  /** Which header(s) the signature came from, for the output. */
  source: string;
  /** Candidate signatures as found (prefixes stripped). Any match is valid. */
  received: string[];
  /** Builds the signed message. */
  message: (body: string) => string;
  /** Human-readable signed-payload template. */
  format: string;
  key: (secret: string) => Uint8Array | undefined;
  /** How the expected signature is presented (provider header format). */
  present: (sig: string) => string;
  timestamp?: number | undefined;
  /** Problems that make verification impossible (missing headers…). */
  blockers: string[];
  notes: string[];
}

export interface GenericOptions {
  header: string;
  timestampHeader: string;
  algo: Algo;
  encoding: Encoding;
  template: string;
}

const utf8Key = (s: string) => enc.encode(s);

/** Standard Webhooks: the secret is base64 after an optional `whsec_` prefix. */
export function standardKey(secret: string): Uint8Array | undefined {
  const raw = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  return decodeSig(raw, "base64");
}

const num = (s: string | undefined) => (s && /^\d+$/.test(s.trim()) ? Number(s.trim()) : undefined);

export function detectProvider(h: ParsedHeaders): { provider: Provider; by: string } | undefined {
  const byHeader: [string[], Provider][] = [
    [["stripe-signature"], "stripe"],
    [["webhook-signature", "svix-signature"], "standard"],
    [["x-slack-signature"], "slack"],
    [["x-shopify-hmac-sha256"], "shopify"],
    [["x-razorpay-signature"], "razorpay"],
    [["x-hub-signature-256", "x-hub-signature"], "github"],
  ];
  for (const [names, provider] of byHeader) {
    const found = get(h, ...names);
    if (found) return { provider, by: `${found.name} header` };
  }
  const bare = h.bare.length === 1 ? (h.bare[0] as string) : undefined;
  if (!bare) return undefined;
  if (/(^|,)\s*t=\d+/.test(bare) && /v1=/.test(bare)) return { provider: "stripe", by: "value format t=…,v1=…" };
  if (/^sha(1|256)=/.test(bare)) return { provider: "github", by: "value format sha256=…" };
  if (/^v1,/.test(bare)) return { provider: "standard", by: "value format v1,…" };
  return undefined;
}

export function buildScheme(provider: Provider, h: ParsedHeaders, g: GenericOptions): Scheme {
  const bare = h.bare.length === 1 ? (h.bare[0] as string) : undefined;
  const blockers: string[] = [];
  const notes: string[] = [];
  const base = { provider, blockers, notes, key: utf8Key, algo: "sha256" as Algo, encoding: "hex" as Encoding };

  switch (provider) {
    case "stripe": {
      const hdr = get(h, "stripe-signature");
      const value = hdr?.value ?? bare;
      if (!value) blockers.push("No Stripe-Signature header found.");
      const parts = (value ?? "").split(",").map((p) => p.trim().split("="));
      const t = num(parts.find(([k]) => k === "t")?.[1]);
      const v1 = parts.filter(([k]) => k === "v1").map(([, v]) => v ?? "");
      if (value && t === undefined) blockers.push("Stripe-Signature has no t= timestamp.");
      if (value && !v1.length) {
        blockers.push("Stripe-Signature has no v1= signature.");
        if (parts.some(([k]) => k === "v0"))
          notes.push("Only a v0 signature is present. Stripe says v0 is for sandbox events and isn't used for verification.");
      }
      if (v1.length > 1)
        notes.push(
          `${v1.length} v1 signatures present (this happens while a signing secret is being rolled). Any one matching is valid.`,
        );
      return {
        ...base,
        source: hdr ? hdr.name : "pasted value",
        received: v1,
        message: (b) => `${t}.${b}`,
        format: `${t ?? "{t}"}.{body}`,
        present: (s) => `v1=${s}`,
        timestamp: t,
      };
    }
    case "github": {
      const h256 = get(h, "x-hub-signature-256");
      const h1 = get(h, "x-hub-signature");
      const value = h256?.value ?? h1?.value ?? bare;
      const legacy = !h256 && (h1 !== undefined || /^sha1=/.test(bare ?? ""));
      if (!value) blockers.push("No X-Hub-Signature-256 header found.");
      else if (!/^sha(1|256)=/.test(value)) notes.push('GitHub signatures start with "sha256=". The value was used as-is.');
      if (legacy)
        notes.push(
          "Only the legacy SHA-1 X-Hub-Signature header was found. GitHub recommends X-Hub-Signature-256 (HMAC-SHA256).",
        );
      const algo: Algo = legacy ? "sha1" : "sha256";
      return {
        ...base,
        algo,
        source: (h256 ?? h1)?.name ?? "pasted value",
        received: value ? [value.replace(/^sha(1|256)=/, "")] : [],
        message: (b) => b,
        format: "{body}",
        present: (s) => `${algo}=${s}`,
      };
    }
    case "slack": {
      const sig = get(h, "x-slack-signature");
      const ts = get(h, "x-slack-request-timestamp");
      const value = sig?.value ?? bare;
      if (!value) blockers.push("No X-Slack-Signature header found.");
      const t = num(ts?.value);
      if (!ts) blockers.push("No X-Slack-Request-Timestamp header found. Slack signs it together with the body.");
      else if (t === undefined) blockers.push("X-Slack-Request-Timestamp isn't a Unix timestamp.");
      return {
        ...base,
        source: sig?.name ?? "pasted value",
        received: value ? [value.replace(/^v0=/, "")] : [],
        message: (b) => `v0:${t}:${b}`,
        format: `v0:${t ?? "{timestamp}"}:{body}`,
        present: (s) => `v0=${s}`,
        timestamp: t,
      };
    }
    case "shopify":
    case "razorpay": {
      const name = provider === "shopify" ? "X-Shopify-Hmac-Sha256" : "X-Razorpay-Signature";
      const hdr = get(h, name);
      const value = hdr?.value ?? bare;
      if (!value) blockers.push(`No ${name} header found.`);
      return {
        ...base,
        encoding: provider === "shopify" ? "base64" : "hex",
        source: hdr?.name ?? "pasted value",
        received: value ? [value] : [],
        message: (b) => b,
        format: "{body}",
        present: (s) => s,
      };
    }
    case "standard": {
      const sig = get(h, "webhook-signature", "svix-signature");
      const id = get(h, "webhook-id", "svix-id");
      const ts = get(h, "webhook-timestamp", "svix-timestamp");
      const value = sig?.value ?? bare;
      if (!value) blockers.push("No webhook-signature (or svix-signature) header found.");
      if (!id) blockers.push("No webhook-id (or svix-id) header found. It is part of the signed content.");
      const t = num(ts?.value);
      if (!ts) blockers.push("No webhook-timestamp (or svix-timestamp) header found. It is part of the signed content.");
      const sigs = (value ?? "")
        .split(/\s+/)
        .filter(Boolean)
        .map((s) => s.split(","));
      const v1 = sigs.filter(([v]) => v === "v1").map(([, s]) => s ?? "");
      if (value && !v1.length) blockers.push('webhook-signature has no "v1,<base64>" entry.');
      if (v1.length > 1) notes.push(`${v1.length} v1 signatures present (secret rotation). Any one matching is valid.`);
      return {
        ...base,
        encoding: "base64",
        source: sig?.name ?? "pasted value",
        received: v1,
        message: (b) => `${id?.value}.${t}.${b}`,
        format: `${id?.value ?? "{webhook-id}"}.${t ?? "{timestamp}"}.{body}`,
        key: standardKey,
        present: (s) => `v1,${s}`,
        timestamp: t,
      };
    }
    case "generic": {
      const hdr = g.header ? get(h, g.header) : undefined;
      let value = hdr?.value ?? bare;
      if (!value) blockers.push(g.header ? `No ${g.header} header found.` : "No signature found. Set the signature header name.");
      // Strip a scheme prefix such as "sha256=" or "v1=".
      const pre = value ? /^([A-Za-z0-9_-]{1,16})=(.{8,})$/.exec(value) : null;
      if (pre) {
        notes.push(`Stripped the "${pre[1]}=" prefix from the signature.`);
        value = pre[2];
      }
      const tsHdr = g.timestampHeader ? get(h, g.timestampHeader) : undefined;
      if (g.timestampHeader && !tsHdr) blockers.push(`No ${g.timestampHeader} header found.`);
      const t = tsHdr ? tsHdr.value : undefined;
      if (g.template.includes("{timestamp}") && t === undefined)
        blockers.push("The template uses {timestamp}; set the timestamp header name.");
      return {
        ...base,
        algo: g.algo,
        encoding: g.encoding,
        source: hdr?.name ?? "pasted value",
        received: value ? [value] : [],
        message: (b) => g.template.replaceAll("{timestamp}", t ?? "").replaceAll("{body}", b),
        format: g.template.replaceAll("{timestamp}", t ?? "{timestamp}"),
        present: (s) => s,
        timestamp: num(t),
      };
    }
  }
}

// ───────────────────────────── verify ─────────────────────────────

export interface VerifyInput {
  provider: Provider | "auto";
  body: string;
  headers: string;
  secret: string;
  toleranceSec: number;
  generic: GenericOptions;
}

export interface VerifyOutput {
  summary: string;
  valid: boolean | null;
  provider: Provider;
  detectedBy: string;
  algorithm: string;
  signedPayload: string;
  signatureValid: boolean | null;
  timestamp: { unix: number; iso: string; age: string; withinTolerance: boolean | null } | null;
  expected: string | null;
  received: string[];
  reasons: string[];
  diagnostics: string[];
}

async function matches(scheme: Scheme, key: Uint8Array, body: string): Promise<{ ok: boolean; digest: Uint8Array }> {
  const digest = await hmac(scheme.algo, key, scheme.message(body));
  const ok = scheme.received.some((r) => {
    const got = decodeSig(r, scheme.encoding);
    return got !== undefined && timingSafeEqual(got, digest);
  });
  return { ok, digest };
}

export async function verify(input: VerifyInput, now: Date): Promise<VerifyOutput> {
  const h = parseHeaders(input.headers);
  if (!h.list.length && !h.bare.length)
    throw new ToolError("no_headers", "Paste the request headers.", {
      hint: "Include the signature header, e.g. Stripe-Signature, X-Hub-Signature-256 or X-Slack-Signature (and its timestamp header).",
    });
  if (h.bare.length > 1 && !h.list.length)
    throw new ToolError("invalid_headers", "Couldn't read the headers.", {
      hint: 'Paste one "Name: value" per line, a JSON object, or just the signature value on its own.',
    });

  let provider: Provider;
  let detectedBy: string;
  if (input.provider === "auto") {
    const d = detectProvider(h);
    if (!d)
      throw new ToolError("unknown_provider", "Couldn't detect the provider from these headers.", {
        hint: "Pick the provider explicitly, or choose Generic HMAC and name the signature header.",
      });
    provider = d.provider;
    detectedBy = d.by;
  } else {
    provider = input.provider;
    detectedBy = "selected";
  }

  const scheme = buildScheme(provider, h, input.generic);
  const reasons = [...scheme.blockers];
  const diagnostics = [...scheme.notes];
  const secret = input.secret;
  const algorithm = `HMAC-${scheme.algo.toUpperCase().replace("SHA", "SHA-")} (${scheme.encoding})`;

  diagnostics.push(...caseDuplicates(h));
  diagnostics.push(...secretShape(provider, secret));
  if (!input.body)
    diagnostics.push("The body is empty. Providers sign the exact raw request body, so it must be pasted unchanged.");

  // Timestamp
  let timestamp: VerifyOutput["timestamp"] = null;
  if (scheme.timestamp !== undefined) {
    let ts = scheme.timestamp;
    if (ts > 1e12) {
      diagnostics.push("The timestamp looks like milliseconds. These schemes use Unix seconds.");
      ts = Math.floor(ts / 1000);
    }
    const age = (now.getTime() / 1000 - ts) | 0;
    const within = input.toleranceSec > 0 ? Math.abs(age) <= input.toleranceSec : null;
    timestamp = {
      unix: scheme.timestamp,
      iso: new Date(ts * 1000).toISOString(),
      age: formatRelative(new Date(ts * 1000), now),
      withinTolerance: within,
    };
    if (within === false)
      reasons.push(
        `Timestamp is ${timestamp.age.replace(/ ago$/, " old").replace(/^in /, "in the future by ")}, outside the ${input.toleranceSec} s tolerance (replay protection). Set tolerance to 0 to check only the signature of a saved payload.`,
      );
  }

  const received = scheme.received.map((r) => scheme.present(r));
  const base = {
    provider,
    detectedBy,
    algorithm,
    signedPayload: scheme.format,
    timestamp,
    received,
  };

  if (scheme.blockers.length) {
    return {
      ...base,
      summary: `${PROVIDER_NAMES[provider]} · can't verify: ${scheme.blockers[0]}`,
      valid: false,
      signatureValid: null,
      expected: null,
      reasons,
      diagnostics,
    };
  }
  if (!secret) {
    return {
      ...base,
      summary: `${PROVIDER_NAMES[provider]} · enter the signing secret to verify`,
      valid: null,
      signatureValid: null,
      expected: null,
      reasons,
      diagnostics,
    };
  }

  const key = scheme.key(secret);
  if (!key) {
    reasons.push("The secret isn't valid base64. Standard Webhooks secrets are base64 after the whsec_ prefix.");
    return {
      ...base,
      summary: `${PROVIDER_NAMES[provider]} · secret isn't valid base64`,
      valid: false,
      signatureValid: null,
      expected: null,
      reasons,
      diagnostics,
    };
  }

  const { ok, digest } = await matches(scheme, key, input.body);
  const expected = scheme.present(encode(digest, scheme.encoding));

  if (!ok) {
    reasons.unshift("Signature doesn't match.");
    diagnostics.push(...receivedShape(scheme));
    diagnostics.push(...(await explainMismatch(scheme, key, input.body, secret)));
  }

  const valid = ok && timestamp?.withinTolerance !== false;
  const tsText = timestamp && timestamp.withinTolerance !== null ? ` · timestamp ${timestamp.age}` : "";
  const summary = ok
    ? valid
      ? `${PROVIDER_NAMES[provider]} · signature valid${tsText}`
      : `${PROVIDER_NAMES[provider]} · signature matches, but timestamp is outside tolerance${tsText}`
    : `${PROVIDER_NAMES[provider]} · signature doesn't match${tsText}`;

  return { ...base, summary, valid, signatureValid: ok, expected, reasons, diagnostics };
}

// ───────────────────────────── diagnostics ─────────────────────────────

function caseDuplicates(h: ParsedHeaders): string[] {
  const seen = new Map<string, Header>();
  const out: string[] = [];
  for (const x of h.list) {
    const k = x.name.toLowerCase();
    const prev = seen.get(k);
    if (prev && prev.value !== x.value)
      out.push(
        `"${prev.name}" appears twice with different values${prev.name !== x.name ? ` (also as "${x.name}")` : ""}. Header names are case-insensitive, and most frameworks keep only one. The first was used.`,
      );
    else seen.set(k, x);
  }
  return out;
}

function secretShape(provider: Provider, s: string): string[] {
  if (!s) return [];
  const out: string[] = [];
  if (s !== s.trim()) out.push("The secret has leading or trailing whitespace. It's used exactly as entered.");
  const t = s.trim();
  if (/^(sk|rk|pk)_(live|test)_/.test(t))
    out.push(
      "That's a Stripe API key, not a webhook signing secret. Use the endpoint's signing secret (whsec_…) from the Dashboard or `stripe listen`.",
    );
  else if (/^xox[abpr]-/.test(t))
    out.push(
      "That's a Slack OAuth token, not the Signing Secret. Find the Signing Secret under Basic Information → App Credentials.",
    );
  else if (/^rzp_(live|test)_/.test(t))
    out.push(
      "That's a Razorpay API Key ID, not the webhook secret. The webhook secret is the one you set when creating the webhook.",
    );
  else if (t.startsWith("whsec_") && provider !== "stripe" && provider !== "standard" && provider !== "generic")
    out.push(
      `The secret starts with whsec_, which is the Stripe / Standard Webhooks format. ${PROVIDER_NAMES[provider]} secrets don't have this prefix; check you copied the right secret.`,
    );
  else if (provider === "stripe" && !t.startsWith("whsec_"))
    out.push("Stripe endpoint secrets start with whsec_. This one doesn't, so it may be the wrong value.");
  return out;
}

function receivedShape(scheme: Scheme): string[] {
  const out: string[] = [];
  const len = DIGEST_LEN[scheme.algo];
  const other: Encoding = scheme.encoding === "hex" ? "base64" : "hex";
  for (const r of scheme.received) {
    const got = decodeSig(r, scheme.encoding);
    if (got?.length === len) continue;
    // Hex digits are also valid base64, so judge by decoded length, not by alphabet.
    if (decodeSig(r, other)?.length === len)
      out.push(`The received signature looks ${other}-encoded, but ${PROVIDER_NAMES[scheme.provider]} uses ${scheme.encoding}.`);
    else if (!got)
      out.push(`The received signature isn't valid ${scheme.encoding}. It may be truncated or include extra characters.`);
    else
      out.push(
        `The received signature is ${got.length} bytes; ${scheme.algo.toUpperCase()} produces ${len}. It may be truncated.`,
      );
  }
  return out;
}

/** Python's json.dumps defaults: ", " and ": " separators, ensure_ascii. */
function pyDumps(v: unknown): string {
  if (v === null || typeof v !== "object") {
    return JSON.stringify(v).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  }
  if (Array.isArray(v)) return `[${v.map(pyDumps).join(", ")}]`;
  return `{${Object.entries(v as Record<string, unknown>)
    .map(([k, x]) => `${pyDumps(k)}: ${pyDumps(x)}`)
    .join(", ")}}`;
}

/**
 * When the signature doesn't match, try the usual ways the body or secret get altered between
 * the provider and the verifying code, and report the first variant that matches.
 */
async function explainMismatch(scheme: Scheme, key: Uint8Array, body: string, secret: string): Promise<string[]> {
  const bodyVariants: [string, string][] = [];
  const add = (b: string, why: string) => {
    if (b !== body && !bodyVariants.some(([x]) => x === b)) bodyVariants.push([b, why]);
  };
  add(
    body.replace(/\r?\n$/, ""),
    "with the trailing newline removed. Something (an editor, a test fixture, `echo`) added a newline to the body you're verifying.",
  );
  add(`${body}\n`, "with a trailing newline added. The body you're verifying lost its final newline.");
  add(body.replace(/\r\n/g, "\n"), "with CRLF line endings converted to LF. The body's line endings were changed.");
  add(body.replace(/(?<!\r)\n/g, "\r\n"), "with LF line endings converted to CRLF. The body's line endings were changed.");
  add(body.trim(), "with surrounding whitespace trimmed.");
  try {
    const parsed = JSON.parse(body);
    const reser =
      "The body was parsed and re-serialized before verifying. Verify against the raw request bytes (e.g. express.raw(), request.get_data(), await req.text()) before any JSON parsing.";
    add(JSON.stringify(parsed), `when minified (JSON.stringify). ${reser}`);
    add(JSON.stringify(parsed, null, 2), `when pretty-printed with 2 spaces. ${reser}`);
    add(JSON.stringify(parsed, null, 4), `when pretty-printed with 4 spaces. ${reser}`);
    add(pyDumps(parsed), `in Python json.dumps() format (", " and ": " separators). ${reser}`);
  } catch {
    /* not JSON */
  }
  for (const [b, why] of bodyVariants) {
    if ((await matches(scheme, key, b)).ok) return [`The signature matches the body ${why}`];
  }

  const keyVariants: [Uint8Array | undefined, string][] = [];
  const trimmed = secret.trim();
  if (trimmed !== secret) keyVariants.push([scheme.key(trimmed), "once leading/trailing whitespace is removed from the secret"]);
  if (scheme.provider === "standard") {
    keyVariants.push([
      enc.encode(secret),
      "when the secret string is used directly as the key. Standard Webhooks libraries base64-decode the part after whsec_; your code should too",
    ]);
  } else {
    if (trimmed.startsWith("whsec_")) keyVariants.push([enc.encode(trimmed.slice(6)), "without the whsec_ prefix"]);
    else if (scheme.provider === "stripe")
      keyVariants.push([
        enc.encode(`whsec_${trimmed}`),
        "with the whsec_ prefix added. Stripe uses the whole string, prefix included, as the key",
      ]);
    keyVariants.push([
      standardKey(trimmed),
      "when the secret is base64-decoded first (Standard Webhooks style). This endpoint may use Svix-style signing",
    ]);
  }
  for (const [k, why] of keyVariants) {
    if (k && (await matches(scheme, k, body)).ok) return [`The signature matches ${why}.`];
  }

  if (scheme.provider === "generic" || scheme.provider === "github") {
    for (const algo of ["sha1", "sha256", "sha512"] as Algo[]) {
      if (algo === scheme.algo) continue;
      if ((await matches({ ...scheme, algo }, key, body)).ok)
        return [`The signature matches with HMAC-${algo.toUpperCase()} instead of ${scheme.algo.toUpperCase()}.`];
    }
  }
  if (scheme.provider === "generic") {
    const other: Encoding = scheme.encoding === "hex" ? "base64" : "hex";
    if ((await matches({ ...scheme, encoding: other }, key, body)).ok) return [`The signature matches when read as ${other}.`];
  }

  const out = [
    "No common alteration explains the mismatch. The most likely causes are a different secret (test vs live mode, another endpoint, or a rotated secret) or a body that isn't the exact bytes the provider sent.",
  ];
  if (/\n\s{2,}"/.test(body))
    out.push("The body is pretty-printed JSON. Providers send compact JSON, so this is probably not the original body.");
  if (scheme.provider === "slack" && body.trim().startsWith("{"))
    out.push(
      "If this came from a slash command or an interactive component, Slack sent a form-encoded body (token=…&team_id=… or payload=…). Verify that raw form body, not a JSON object built from it.",
    );
  return out;
}
