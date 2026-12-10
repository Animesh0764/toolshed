/** Content-Security-Policy parsing and checks, following CSP Level 3 and the CSP Evaluator research (Weichselbaum et al., 2016). */

export type Severity = "high" | "medium" | "low" | "info";
export interface Finding {
  id: string;
  severity: Severity;
  directive: string;
  message: string;
}

const FETCH = [
  "child-src",
  "connect-src",
  "default-src",
  "font-src",
  "frame-src",
  "img-src",
  "manifest-src",
  "media-src",
  "object-src",
  "script-src",
  "script-src-elem",
  "script-src-attr",
  "style-src",
  "style-src-elem",
  "style-src-attr",
  "worker-src",
];
const KNOWN = new Set([
  ...FETCH,
  "base-uri",
  "sandbox",
  "form-action",
  "frame-ancestors",
  "report-uri",
  "report-to",
  "upgrade-insecure-requests",
  "require-trusted-types-for",
  "trusted-types",
  "fenced-frame-src",
  "webrtc",
]);
const DEPRECATED: Record<string, string> = {
  "block-all-mixed-content": "is obsolete; upgrade-insecure-requests covers it, and browsers now block mixed content by default",
  "plugin-types": "was removed from browsers along with plugins",
  referrer: "was removed; use the Referrer-Policy header",
  "reflected-xss": "was never widely supported; it does nothing",
  "prefetch-src": "was removed from the spec and Chrome",
  "navigate-to": "was removed from the spec",
};
const KEYWORDS = [
  "self",
  "none",
  "unsafe-inline",
  "unsafe-eval",
  "strict-dynamic",
  "unsafe-hashes",
  "report-sample",
  "wasm-unsafe-eval",
  "unsafe-allow-redirects",
  "inline-speculation-rules",
];

/** Hosts serving JSONP endpoints or script gadgets (Angular, etc.) that turn an allowlist entry into an XSS bypass. */
const BYPASS_HOSTS = [
  "www.google.com",
  "*.google.com",
  "ajax.googleapis.com",
  "*.googleapis.com",
  "cdnjs.cloudflare.com",
  "cdn.jsdelivr.net",
  "unpkg.com",
  "*.cloudflare.com",
  "accounts.google.com",
  "www.googletagmanager.com",
  "*.gstatic.com",
  "raw.githubusercontent.com",
  "*.cloudfront.net",
  "*.amazonaws.com",
  "*.azureedge.net",
  "*.firebaseapp.com",
];

export type Policy = Map<string, string[]>;

export function parseCsp(raw: string): {
  policy: Policy;
  duplicates: string[];
  source: "header" | "meta" | "value";
  reportOnly: boolean;
} {
  let text = raw.trim();
  let source: "header" | "meta" | "value" = "value";
  let reportOnly = false;
  // The content attribute is quoted with " or '; the policy itself contains the other kind ('self').
  const a = /<meta[^>]*?http-equiv=["']?content-security-policy(-report-only)?["']?[^>]*?content=(["'])([\s\S]*?)\2/i.exec(text);
  const b = a ? null : /<meta[^>]*?content=(["'])([\s\S]*?)\1[^>]*?http-equiv=["']?content-security-policy/i.exec(text);
  if (a || b) {
    source = "meta";
    text = (a ? a[3] : (b as RegExpExecArray)[2]) as string;
  } else {
    const h = /^content-security-policy(-report-only)?\s*:\s*/i.exec(text);
    if (h) {
      source = "header";
      reportOnly = !!h[1];
      text = text.slice(h[0].length);
    }
  }
  const policy: Policy = new Map();
  const duplicates: string[] = [];
  for (const part of text.split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    const name = (tokens[0] as string).toLowerCase();
    // CSP3 §2.2.1: a repeated directive is ignored; the first one wins.
    if (policy.has(name)) duplicates.push(name);
    else policy.set(name, tokens.slice(1));
  }
  return { policy, duplicates, source, reportOnly };
}

const isNonceOrHash = (v: string) => /^'(nonce-|sha(256|384|512)-)/i.test(v);

export function evaluate(policy: Policy, opts: { duplicates: string[]; source: string }): Finding[] {
  const f: Finding[] = [];
  const add = (id: string, severity: Severity, directive: string, message: string) =>
    f.push({ id, severity, directive, message });

  for (const d of opts.duplicates)
    add("duplicate", "medium", d, `${d} appears more than once; browsers use only the first and ignore the rest.`);
  for (const [name, values] of policy) {
    if (DEPRECATED[name]) add("deprecated", "low", name, `${name} ${DEPRECATED[name]}.`);
    else if (!KNOWN.has(name))
      add("unknown-directive", "medium", name, `Unknown directive "${name}" is ignored. Check the spelling.`);
    for (const v of values) {
      const bare = v.toLowerCase();
      if (KEYWORDS.includes(bare) || /^(nonce|sha256|sha384|sha512)-/.test(bare))
        add(
          "unquoted-keyword",
          "high",
          name,
          `${v} must be in single quotes ('${v}'). Without them it's read as a host name and doesn't do what you expect.`,
        );
    }
    if (FETCH.includes(name) && values.some((v) => v === "'none'") && values.length > 1)
      add("none-with-sources", "low", name, `'none' combined with other sources is ignored; the other sources apply.`);
  }

  const scriptDir = policy.has("script-src") ? "script-src" : policy.has("default-src") ? "default-src" : null;
  const script = scriptDir ? (policy.get(scriptDir) as string[]) : null;
  if (!script)
    add(
      "no-script-src",
      "high",
      "script-src",
      "No script-src or default-src: scripts can load from anywhere, so the policy gives no XSS protection.",
    );
  else {
    const nonceOrHash = script.some(isNonceOrHash);
    const strictDynamic = script.includes("'strict-dynamic'");
    if (script.includes("'unsafe-inline'"))
      if (nonceOrHash)
        add(
          "unsafe-inline-ignored",
          "info",
          scriptDir as string,
          "'unsafe-inline' is ignored by CSP2+ browsers because a nonce or hash is present; it only serves as a fallback for very old browsers.",
        );
      else
        add(
          "unsafe-inline",
          "high",
          scriptDir as string,
          "'unsafe-inline' allows inline <script> and event handlers, so an injected script runs. Use nonces or hashes instead.",
        );
    if (script.includes("'unsafe-eval'"))
      add(
        "unsafe-eval",
        "medium",
        scriptDir as string,
        "'unsafe-eval' allows eval(), new Function() and string setTimeout, which turn some injections into code execution.",
      );
    if (!strictDynamic) {
      for (const v of script) {
        if (/^(\*|https?:|data:|blob:|filesystem:|https?:\/\/\*)$/i.test(v))
          add(
            "wildcard",
            "high",
            scriptDir as string,
            `${v} lets scripts load from ${v === "*" ? "any host" : `any ${v} URL`}, which defeats the policy.`,
          );
        else if (BYPASS_HOSTS.some((h) => h === v.replace(/^https?:\/\//, "").replace(/\/.*$/, "")))
          add(
            "bypass-host",
            "medium",
            scriptDir as string,
            `${v} hosts JSONP endpoints or libraries (such as old AngularJS) that can be abused to run attacker code. Prefer nonces with 'strict-dynamic'.`,
          );
      }
      if (!nonceOrHash && script.some((v) => /\./.test(v) || v === "'self'"))
        add(
          "allowlist",
          "low",
          scriptDir as string,
          "An allowlist-based script policy is often bypassable. A nonce- or hash-based policy with 'strict-dynamic' is stronger and easier to maintain.",
        );
    } else {
      if (!nonceOrHash)
        add(
          "strict-dynamic-without-nonce",
          "high",
          scriptDir as string,
          "'strict-dynamic' without a nonce or hash blocks all scripts, because nothing is trusted to start with.",
        );
      else
        add(
          "strict-dynamic",
          "info",
          scriptDir as string,
          "'strict-dynamic' trusts scripts loaded by nonce'd scripts; host allowlists, 'self' and 'unsafe-inline' are ignored by supporting browsers.",
        );
    }
    for (const v of script.filter((x) => /^'nonce-/i.test(x))) {
      const n = v.slice(7, -1);
      if (n.length < 22)
        add(
          "short-nonce",
          "medium",
          scriptDir as string,
          `The nonce "${n}" is short. Use at least 128 random bits (22+ base64 characters), new for every response.`,
        );
    }
  }

  const obj = policy.get("object-src") ?? policy.get("default-src");
  if (!obj || !(obj.length === 1 && obj[0] === "'none'"))
    add(
      "object-src",
      obj ? "medium" : "high",
      "object-src",
      "Set object-src 'none': plugin content (<object>, <embed>) can run script and bypass script-src.",
    );
  if (!policy.has("base-uri"))
    add(
      "base-uri",
      script?.some(isNonceOrHash) ? "high" : "medium",
      "base-uri",
      "Set base-uri 'none' (or 'self'). An injected <base> tag can make relative script URLs load from an attacker's host, even with nonces.",
    );
  if (!policy.has("frame-ancestors"))
    add(
      "frame-ancestors",
      opts.source === "meta" ? "info" : "low",
      "frame-ancestors",
      "No frame-ancestors: any site can frame this page (clickjacking). Set frame-ancestors 'none' or 'self' unless it's meant to be embedded.",
    );
  if (opts.source === "meta") {
    for (const d of ["frame-ancestors", "report-uri", "report-to", "sandbox"])
      if (policy.has(d)) add("meta-ignored", "medium", d, `${d} is ignored in a <meta> tag; send it as an HTTP header.`);
  }
  if (!policy.has("form-action"))
    add(
      "form-action",
      "info",
      "form-action",
      "form-action isn't covered by default-src; set it to 'self' to stop injected forms posting to other sites.",
    );
  if (policy.has("report-uri") && !policy.has("report-to"))
    add(
      "report-uri",
      "info",
      "report-uri",
      "report-uri is deprecated in CSP3; add report-to with a Reporting-Endpoints header, and keep report-uri for older browsers.",
    );
  const style = policy.get("style-src") ?? policy.get("default-src");
  if (style?.includes("'unsafe-inline'"))
    add(
      "style-unsafe-inline",
      "low",
      policy.has("style-src") ? "style-src" : "default-src",
      "'unsafe-inline' for styles allows CSS injection, which can leak data from the page. It's common and far less severe than for scripts.",
    );
  if (!policy.has("upgrade-insecure-requests") && [...policy.values()].some((v) => v.some((x) => /^http:/.test(x))))
    add(
      "http-source",
      "medium",
      "",
      "The policy allows plain http: sources. Use https:, and consider upgrade-insecure-requests.",
    );
  return f;
}

export const ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2, info: 3 };
