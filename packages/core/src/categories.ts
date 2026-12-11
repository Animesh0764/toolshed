export const CATEGORIES = [
  { id: "json-data", name: "JSON & Data", nav: "JSON", blurb: "Format, convert and diff JSON, YAML and typed schemas." },
  {
    id: "encoding",
    name: "Encoding & Conversion",
    nav: "Encoding",
    blurb: "Base64, URL encoding, number bases and timestamps.",
  },
  {
    id: "security",
    name: "Security & Crypto",
    nav: "Security",
    blurb: "JWTs, hashes, HMACs, keys, certificates and webhook signatures.",
  },
  {
    id: "backend",
    name: "Backend & Infra",
    nav: "Backend",
    blurb: "Cron, SQL, EXPLAIN plans, .env files, CIDR and container config.",
  },
  { id: "api", name: "APIs & HTTP", nav: "APIs", blurb: "OpenAPI, HTTP status codes, query strings and headers." },
  { id: "text-regex", name: "Text & Regex", nav: "Text", blurb: "Regex testing, text diffs and case conversion." },
  {
    id: "files",
    name: "Files & PDF",
    nav: "PDF",
    blurb: "Merge, split, rotate, reorder and watermark PDFs, and turn images into PDFs, without uploading them.",
  },
  { id: "generators", name: "Generators", nav: "Generators", blurb: "UUIDs, ULIDs, secrets and fake data." },
  { id: "india", name: "India Stack", nav: "India", blurb: "GSTIN, UPI, IFSC and lakh/crore formatting." },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]["id"];
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id) as CategoryId[];

export function categoryName(id: CategoryId): string {
  return CATEGORIES.find((c) => c.id === id)?.name ?? id;
}
