import regex from "../content/regex.json";

export interface RegexEntry {
  slug: string;
  name: string;
  family: string;
  pattern: string;
  flags: string;
  description: string;
  valid: string[];
  invalid: string[];
  notes?: string;
  source?: string;
}

export const REGEX: RegexEntry[] = regex;

export const REGEX_FAMILIES: { id: string; name: string }[] = [
  { id: "web", name: "Web and accounts" },
  { id: "network", name: "Network" },
  { id: "ids", name: "IDs, hashes and versions" },
  { id: "india", name: "India" },
  { id: "phone", name: "Phone numbers and postcodes" },
  { id: "dates", name: "Dates and times" },
  { id: "numbers", name: "Numbers, money and cards" },
  { id: "text", name: "Text, colors and paths" },
];

/** The pre-filled tester input: the examples one per line, anchors applied per line. */
export const testerInput = (e: RegexEntry) => ({
  pattern: e.pattern,
  flags: [...new Set(`gm${e.flags}`)].join(""),
  text: [...e.valid, ...e.invalid].join("\n"),
});

export function regexTitle(e: RegexEntry): string {
  const t = `${e.name} regex - pattern, tests, code`;
  if (t.length <= 60) return t;
  const s = `${e.name.replace(/\s*\(.*\)$/, "")} regex`;
  return s.length <= 60 ? s : s.slice(0, 60);
}

export const similarRegex = (e: RegexEntry, n = 8) => REGEX.filter((x) => x.family === e.family && x.slug !== e.slug).slice(0, n);
