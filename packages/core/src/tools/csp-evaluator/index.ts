import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { evaluate, ORDER, parseCsp } from "./csp";

const STRICT_TEMPLATE =
  "script-src 'nonce-{RANDOM}' 'strict-dynamic' https: 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'";

export default defineTool({
  id: "csp-evaluator",
  name: "CSP Evaluator",
  short: "Check a Content-Security-Policy for XSS bypasses, missing directives and mistakes.",
  category: "security",
  keywords: [
    "csp evaluator",
    "content security policy",
    "csp checker",
    "csp header",
    "unsafe-inline",
    "strict-dynamic",
    "csp nonce",
    "xss protection",
  ],
  aliases: ["csp", "csp-check"],
  runtime: "pure",
  input: z.object({
    policy: z.string().describe("The policy: header value, a full Content-Security-Policy header line, or a <meta> tag").meta({
      widget: "textarea",
      placeholder: "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
    }),
  }),
  output: z.object({
    summary: z.string(),
    rating: z
      .enum(["strong", "moderate", "weak"])
      .describe("weak: at least one high-severity issue; moderate: medium issues; strong: neither"),
    findings: z.array(
      z.object({
        severity: z.enum(["high", "medium", "low", "info"]),
        directive: z.string(),
        message: z.string(),
        id: z.string(),
      }),
    ),
    directives: z.array(z.object({ directive: z.string(), sources: z.string() })),
    reportOnly: z.boolean(),
    strictTemplate: z.string().describe("A nonce-based starting point recommended by the CSP Evaluator research"),
  }),
  primary: "policy",
  run({ policy: raw }) {
    if (!raw.trim())
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste your Content-Security-Policy header value, such as from the browser's network tab.",
      });
    const { policy, duplicates, source, reportOnly } = parseCsp(raw);
    if (!policy.size)
      throw new ToolError("no_directives", "No directives found.", {
        hint: "A policy looks like: default-src 'self'; script-src 'self'",
      });
    const findings = evaluate(policy, { duplicates, source }).sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
    const n = (s: string) => findings.filter((f) => f.severity === s).length;
    const rating: "strong" | "moderate" | "weak" = n("high") ? "weak" : n("medium") ? "moderate" : "strong";
    const counts = (["high", "medium", "low"] as const).filter((s) => n(s)).map((s) => `${n(s)} ${s}`);
    return {
      summary: `${rating[0]?.toUpperCase()}${rating.slice(1)} policy · ${counts.length ? counts.join(", ") : "no issues"}${reportOnly ? " · report-only (not enforced)" : ""}`,
      rating,
      findings,
      directives: [...policy].map(([directive, v]) => ({ directive, sources: v.join(" ") || "(no value)" })),
      reportOnly,
      strictTemplate: STRICT_TEMPLATE,
    };
  },
  examples: [
    {
      name: "A typical allowlist policy",
      input: {
        policy:
          "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://www.google.com; style-src 'self' 'unsafe-inline'; img-src * data:",
      },
      expect: (o: unknown) => {
        const ids = (o as { findings: { id: string }[]; rating: string }).findings.map((f) => f.id);
        return (
          (o as { rating: string }).rating === "weak" &&
          ["unsafe-inline", "bypass-host", "object-src", "base-uri"].every((i) => ids.includes(i))
        );
      },
    },
    {
      name: "A strict nonce-based policy",
      input: {
        policy:
          "Content-Security-Policy: script-src 'nonce-rAnd0mBase64Value1234==' 'strict-dynamic' https: 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'",
      },
      expect: (o: unknown) => (o as { rating: string }).rating === "strong",
    },
  ],
  related: ["http-headers-analyzer", "cors-debugger", "cookie-parser", "hash-generator"],
  seo: {
    title: "CSP Evaluator - check your Content-Security-Policy",
    description:
      "Paste a Content-Security-Policy to find XSS bypasses: unsafe-inline, wildcards, JSONP hosts, missing object-src and base-uri, and typos, with fixes.",
    intro:
      "Paste a Content-Security-Policy header or meta tag to see how well it stops cross-site scripting. Each problem is explained with its severity and a fix.",
    body: `## What it checks

**Script execution (high severity)**

- No \`script-src\` and no \`default-src\`, so scripts are unrestricted.
- \`'unsafe-inline'\` without a nonce or hash: injected inline scripts and \`onclick\` handlers run. With a nonce or hash present, CSP2+ browsers ignore \`'unsafe-inline'\`, so it's reported as harmless backward compatibility.
- Wildcards: \`*\`, \`https:\`, \`http:\`, \`data:\` or \`blob:\` in \`script-src\`.
- \`'strict-dynamic'\` without a nonce or hash, which blocks every script.
- Keywords without quotes, such as \`self\` instead of \`'self'\`, which the browser treats as a host name.

**Bypasses (medium)**

- Allowlisted hosts known to serve JSONP endpoints or script gadgets, such as \`www.google.com\`, \`ajax.googleapis.com\`, \`cdnjs.cloudflare.com\` and \`cdn.jsdelivr.net\`. Research by Google (Weichselbaum et al., "CSP Is Dead, Long Live CSP!", 2016) found that most allowlist policies on the web could be bypassed this way.
- \`'unsafe-eval'\`, short nonces, \`http:\` sources and repeated directives (only the first counts).
- Missing \`object-src 'none'\`: plugins can execute script regardless of \`script-src\`.
- Missing \`base-uri\`: an injected \`<base href>\` redirects relative script URLs, which defeats nonces.

**Hygiene (low and info)**

Missing \`frame-ancestors\` (clickjacking) and \`form-action\`, deprecated directives like \`block-all-mixed-content\` and \`plugin-types\`, \`report-uri\` without \`report-to\`, \`'unsafe-inline'\` styles, and directives that \`<meta>\` tags can't use (\`frame-ancestors\`, \`report-uri\`, \`sandbox\`).

## A strict policy

The recommended pattern is nonce-based:

\`script-src 'nonce-{RANDOM}' 'strict-dynamic' https: 'unsafe-inline'; object-src 'none'; base-uri 'none'\`

Generate a fresh random nonce (128 bits or more) for every response and add it to each \`<script nonce="…">\` tag. \`'strict-dynamic'\` lets those scripts load others, so you don't maintain a host list. \`https:\` and \`'unsafe-inline'\` are only fallbacks for old browsers that don't understand nonces; modern browsers ignore them. Static sites can use hashes (\`'sha256-…'\`) of their inline scripts instead of nonces.

Deploy changes as \`Content-Security-Policy-Report-Only\` first, check the reports, then enforce. The policy is analysed in your browser; nothing is sent.`,
    faq: [
      {
        q: "Is 'unsafe-inline' always bad?",
        a: "In script-src without a nonce or hash, yes: it lets injected scripts run. Next to a nonce or hash it's ignored by modern browsers and only helps very old ones, so strict policies include it on purpose. In style-src it's a much smaller risk.",
      },
      {
        q: "Why is allowlisting a CDN a problem?",
        a: "Public CDNs host every version of popular libraries, including old AngularJS builds and JSONP endpoints that execute attacker-controlled code. Allowing the whole CDN host lets an attacker load those.",
      },
      {
        q: "Does a CSP in a meta tag work?",
        a: "Mostly, but frame-ancestors, report-uri, report-to and sandbox are ignored in <meta>, and the policy only applies to content after the tag. Send it as a header when you can.",
      },
    ],
  },
  references: [
    { label: "W3C Content Security Policy Level 3", url: "https://www.w3.org/TR/CSP3/" },
    {
      label: "CSP Is Dead, Long Live CSP! (Weichselbaum et al., 2016)",
      url: "https://research.google/pubs/csp-is-dead-long-live-csp-on-the-insecurity-of-whitelists-and-the-future-of-content-security-policy/",
    },
    {
      label: "OWASP Content Security Policy Cheat Sheet",
      url: "https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html",
    },
  ],
  since: "2026-12-10",
});
