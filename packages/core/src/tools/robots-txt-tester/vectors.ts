/**
 * Not a security tool, but matching follows a standard: these cases are copied from RFC 9309 and
 * Google's robots.txt specification. Never change an expected value to make a test pass: find the bug.
 */
export const VECTORS: { name: string; source: string; robots: string; path: string; allowed: boolean }[] = [
  {
    name: "RFC 9309 §2.2.2: longest match, Allow on a tie",
    source: "https://www.rfc-editor.org/rfc/rfc9309#section-2.2.2",
    robots: "User-agent: *\nAllow: /example/page/\nDisallow: /example/page/disallowed.gif",
    path: "/example/page/disallowed.gif",
    allowed: false,
  },
  {
    name: "Google: /fish* matches /fish.html",
    source: "https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt#url-matching-based-on-path-values",
    robots: "User-agent: *\nDisallow: /fish*",
    path: "/fish.html",
    allowed: false,
  },
  {
    name: "Google: /fish/ does not match /fish.html",
    source: "https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt#url-matching-based-on-path-values",
    robots: "User-agent: *\nDisallow: /fish/",
    path: "/fish.html",
    allowed: true,
  },
  {
    name: "Google: matching is case-sensitive",
    source: "https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt#url-matching-based-on-path-values",
    robots: "User-agent: *\nDisallow: /fish",
    path: "/Fish.asp",
    allowed: true,
  },
];
