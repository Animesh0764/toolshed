/**
 * Guess which tool a pasted value belongs to, for the homepage "paste anything" box.
 * Pure and cheap: regexes plus at most one JSON.parse / base64 decode. Order matters, most specific first.
 */
export interface Detection {
  /** Tool id to run. */
  id: string;
  /** What we think the input is, shown to the user ("JWT", "Cron expression"…). */
  label: string;
  /** Input object for the tool. */
  input: Record<string, unknown>;
}

const b64urlJson = (seg: string): unknown => {
  try {
    const s = seg.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(s + "=".repeat((4 - (s.length % 4)) % 4));
    return JSON.parse(json);
  } catch {
    return undefined;
  }
};

/** Mostly printable text after base64 decoding: a real payload rather than a random word. */
function decodesToText(s: string): boolean {
  try {
    const clean = s.replace(/-/g, "+").replace(/_/g, "/");
    if (clean.replace(/=+$/, "").length % 4 === 1) return false;
    const bin = atob(clean + "=".repeat((4 - (clean.length % 4)) % 4));
    if (!bin.length) return false;
    let printable = 0;
    for (const ch of bin) {
      const c = ch.charCodeAt(0);
      if (c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127) || c >= 160) printable++;
    }
    return printable / bin.length > 0.9;
  } catch {
    return false;
  }
}

const CRON_FIELD =
  /^(\*|\?|[0-9A-Za-z]+(-[0-9A-Za-z]+)?)(\/\d+)?(,(\*|[0-9A-Za-z]+(-[0-9A-Za-z]+)?)(\/\d+)?)*$|^[0-9]+[LW#][0-9]?$|^L$/;

function isCron(t: string): boolean {
  if (/^@(yearly|annually|monthly|weekly|daily|midnight|hourly|reboot)$/i.test(t)) return true;
  const parts = t.split(/\s+/);
  if (parts.length < 5 || parts.length > 6) return false;
  if (!parts.every((p) => CRON_FIELD.test(p))) return false;
  // Needs a cron-ish signal: a * or a number in the first two fields, and no plain English words.
  if (!/[*\d]/.test(`${parts[0]}${parts[1]}`)) return false;
  return !parts.some((p) => /^[a-z]{4,}$/i.test(p));
}

export function detectInput(raw: string): Detection | undefined {
  const t = raw.trim();
  if (!t) return undefined;
  const one = !t.includes("\n");

  // Keys and certificates.
  if (/-----BEGIN (NEW )?CERTIFICATE REQUEST-----/.test(t))
    return { id: "csr-decoder", label: "Certificate signing request", input: { csr: t } };
  if (/-----BEGIN CERTIFICATE-----/.test(t)) return { id: "x509-decoder", label: "X.509 certificate", input: { pem: t } };
  if (/-----BEGIN (RSA |EC )?(PUBLIC|PRIVATE) KEY-----/.test(t))
    return { id: "jwk-pem-converter", label: "PEM key", input: { key: t } };
  if (/^(ssh-(rsa|ed25519|dss)|ecdsa-sha2-nistp\d+|sk-ssh-ed25519@openssh\.com) AAAA/m.test(t))
    return { id: "ssh-key-fingerprint", label: "SSH public key", input: { keys: t } };

  // Tokens and headers.
  if (one && /^eyJ[\w-]*\.[\w-]*\.[\w-]*$/.test(t) && b64urlJson(t.split(".")[0] as string))
    return { id: "jwt-decoder", label: "JWT", input: { token: t } };
  if (/^curl\s/i.test(t)) return { id: "curl-converter", label: "curl command", input: { command: t } };
  if (/^(authorization:\s*)?basic\s+[A-Za-z0-9+/=]+$/i.test(t))
    return { id: "basic-auth-header", label: "Basic auth header", input: { mode: "decode", header: t } };
  if (/^(set-cookie|cookie):/i.test(t)) return { id: "cookie-parser", label: "Cookie header", input: { header: t } };
  if (one && /^arn:aws[\w-]*:/.test(t)) return { id: "aws-arn-parser", label: "AWS ARN", input: { arn: t } };

  // Connection strings and URLs.
  if (one && /^postgres(ql)?:\/\//i.test(t))
    return { id: "pg-conn-string-parser", label: "Postgres connection string", input: { connection: t } };
  if (one && (/^(mysql|mariadb|redis|rediss|mongodb(\+srv)?|amqps?|sqlserver|jdbc:\w+):\/\//i.test(t) || /@tcp\(/.test(t)))
    return { id: "dsn-converter", label: "Connection string", input: { connection: t } };
  if (one && /^https?:\/\/\S+$/i.test(t)) {
    if (/[?&](X-Amz-Signature|X-Goog-Signature)=/i.test(t))
      return { id: "s3-presigned-url-decoder", label: "Presigned URL", input: { url: t } };
    return { id: "url-parser", label: "URL", input: { url: t } };
  }

  // Structured documents.
  if (/^[{[]/.test(t)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(t);
    } catch {
      parsed = undefined;
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const o = parsed as Record<string, unknown>;
      if ("Statement" in o && "Version" in o)
        return { id: "iam-policy-explainer", label: "AWS IAM policy", input: { policy: t } };
      if (typeof o.kty === "string") return { id: "jwk-pem-converter", label: "JWK", input: { key: t } };
    }
    return { id: "json-formatter", label: "JSON", input: { text: t } };
  }
  if (/^mozilla\/5\.0 /i.test(t)) return { id: "user-agent-parser", label: "User agent", input: { ua: t } };
  if (/^(select|insert\s+into|update|delete\s+from|with|create\s+(table|index|view))\s/i.test(t))
    return { id: "sql-formatter", label: "SQL", input: { sql: t } };
  if (/^(feat|fix|chore|docs|refactor|test|perf|build|ci|style|revert)(\([^)]+\))?!?: \S/.test(t))
    return { id: "commit-message-linter", label: "Commit message", input: { message: t } };

  if (one) {
    if (isCron(t)) return { id: "cron-explainer", label: "Cron expression", input: { expression: t } };
    if (
      /^P(?=\d|T\d)(\d+(\.\d+)?Y)?(\d+(\.\d+)?M)?(\d+(\.\d+)?W)?(\d+(\.\d+)?D)?(T(\d+(\.\d+)?H)?(\d+(\.\d+)?M)?(\d+(\.\d+)?S)?)?$/i.test(
        t,
      )
    )
      return { id: "iso8601-duration", label: "ISO 8601 duration", input: { duration: t } };
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t) || /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i.test(t))
      return { id: "uuid-generator", label: /-/.test(t) ? "UUID" : "ULID", input: { value: t } };
    // Status codes before chmod and timestamps: "404" is far more often a status than a mode.
    if (/^[1-5]\d\d$/.test(t)) return { id: "http-status", label: "HTTP status code", input: { query: t } };
    if (/^[0-7]{3,4}$/.test(t) || /^[-dlbcps]?([r-][w-][xsS-]){2}[r-][w-][xtT-]$/.test(t))
      return { id: "chmod-calculator", label: "File mode", input: { mode: t } };
    if (/^(\d{9,10}(\.\d+)?|\d{12,13}|\d{16}|\d{19})$/.test(t))
      return { id: "timestamp-converter", label: "Unix timestamp", input: { value: t } };
    if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(t))
      return { id: "timestamp-converter", label: "Date", input: { value: t } };
    if (/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t) || /^(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(.+\)$/i.test(t))
      return { id: "color-converter", label: "Colour", input: { color: t } };
    if (/^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/.test(t)) return { id: "cidr-calculator", label: "CIDR range", input: { cidr: t } };
    if (/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i.test(t))
      return { id: "gstin-validator", label: "GSTIN", input: { gstin: t } };
    if (/^[A-Z]{5}\d{4}[A-Z]$/i.test(t)) return { id: "pan-validator", label: "PAN", input: { pan: t } };
    if (/^[\w.-]{2,256}@[a-z][a-z0-9]{1,63}$/i.test(t)) return { id: "upi-vpa-validator", label: "UPI ID", input: { vpa: t } };
    if (/^(0x[0-9a-f]+|0b[01]+|0o[0-7]+)$/i.test(t)) return { id: "number-base", label: "Number", input: { value: t } };
    if (/^\d+(\.\d+)?\s*([kmgtpe]i?b|[kmgtpe]i?bps|bytes?)$/i.test(t))
      return { id: "byte-size-converter", label: "Data size", input: { value: t } };
    if (/^-?\d+(\.\d+)?(px|rem|em|pt|vw|vh|vmin|vmax|cm|mm|in|pc|ch|ex)$/i.test(t))
      return { id: "css-unit-converter", label: "CSS length", input: { value: t } };
    if (/^[\^~]|^[<>]=?\s*\d|^\d+\.\d+\.\d+\s*(-|\|\||<|>)/.test(t))
      return { id: "semver-checker", label: "Version range", input: { range: t } };
    if (/^\+?\d[\d ()-]{8,16}\d$/.test(t)) return { id: "e164-phone-formatter", label: "Phone number", input: { numbers: t } };
    if (/^[A-Za-z0-9+/_-]{12,}={0,2}$/.test(t) && !/^[a-z]+$/i.test(t) && decodesToText(t))
      return { id: "base64", label: "Base64", input: { text: t, mode: "decode" } };
  }

  // Multi-line "key: value" documents.
  if (!one && t.split("\n").filter((l) => /^\s*(- )?[\w.-]+:(\s|$)/.test(l)).length >= 2)
    return { id: "yaml-json", label: "YAML", input: { text: t } };

  return { id: "text-stats", label: "Text", input: { text: t } };
}
