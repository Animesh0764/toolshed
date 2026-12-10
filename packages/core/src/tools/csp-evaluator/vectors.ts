/**
 * Behaviour defined by the CSP Level 3 specification and the CSP Evaluator paper.
 * Never change an expected value to make a test pass: find the bug.
 */
export const VECTORS: { name: string; source: string; policy: string; mustInclude: string[]; mustExclude: string[] }[] = [
  {
    name: "'unsafe-inline' is ignored when a nonce is present (CSP3 §8.2)",
    source: "https://www.w3.org/TR/CSP3/#allow-all-inline",
    policy: "script-src 'nonce-ZmFrZW5vbmNlZm9yZXhhbXBsZTE=' 'unsafe-inline'; object-src 'none'; base-uri 'none'",
    mustInclude: ["unsafe-inline-ignored"],
    mustExclude: ["unsafe-inline"],
  },
  {
    name: "A repeated directive is ignored (CSP3 §2.2.1)",
    source: "https://www.w3.org/TR/CSP3/#parse-serialized-policy",
    policy: "script-src 'none'; script-src *",
    mustInclude: ["duplicate"],
    mustExclude: ["wildcard"],
  },
  {
    name: "'strict-dynamic' needs a nonce or hash",
    source: "https://www.w3.org/TR/CSP3/#strict-dynamic-usage",
    policy: "script-src 'strict-dynamic'; object-src 'none'; base-uri 'none'",
    mustInclude: ["strict-dynamic-without-nonce"],
    mustExclude: [],
  },
  {
    name: "Missing object-src and base-uri (CSP Evaluator)",
    source:
      "https://research.google/pubs/csp-is-dead-long-live-csp-on-the-insecurity-of-whitelists-and-the-future-of-content-security-policy/",
    policy: "script-src 'nonce-ZmFrZW5vbmNlZm9yZXhhbXBsZTE='",
    mustInclude: ["object-src", "base-uri"],
    mustExclude: [],
  },
  {
    name: "default-src 'none' covers object-src",
    source: "https://www.w3.org/TR/CSP3/#directive-default-src",
    policy: "default-src 'none'; script-src 'self'; base-uri 'none'",
    mustInclude: [],
    mustExclude: ["object-src"],
  },
];
