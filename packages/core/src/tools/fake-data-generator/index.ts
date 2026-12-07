import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { checkChar } from "../gstin-validator/index";
import { CITIES, COLORS, COMPANY_SUFFIX, CURRENCIES, DOMAINS, FIRST, IN_STATE_CODES, LAST, STREETS, WORDS } from "./data";

type Locale = "en-US" | "en-IN";
type Schema = Record<string, unknown>;
const isObj = (v: unknown): v is Schema => typeof v === "object" && v !== null && !Array.isArray(v);

/** mulberry32: small, fast, seedable PRNG. */
function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
  return { next, int, pick };
}
type Rng = ReturnType<typeof prng>;

const pad = (n: number, w: number) => String(n).padStart(w, "0");
const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.|\.$/g, "");
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** A record-level person, so name, email and username in one object agree. */
interface Person {
  first: string;
  last: string;
  city: [string, string, string];
}

function uuid(r: Rng): string {
  const h = Array.from({ length: 32 }, () => r.int(0, 15).toString(16));
  h[12] = "4";
  h[16] = ((r.int(0, 15) & 0x3) | 0x8).toString(16);
  const s = h.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

function pan(r: Rng, holder = "P", last?: string): string {
  const l = () => r.pick(UPPER.split(""));
  return `${l()}${l()}${l()}${holder}${(last?.[0] ?? l()).toUpperCase()}${pad(r.int(1, 9999), 4)}${l()}`;
}

function gstin(r: Rng, stateCode: string): string {
  const first14 = `${stateCode}${pan(r, "C")}${r.int(1, 9)}Z`;
  return first14 + checkChar(first14);
}

function words(r: Rng, n: number): string {
  return Array.from({ length: n }, () => r.pick(WORDS)).join(" ");
}

interface Gen {
  r: Rng;
  locale: Locale;
  now: Date;
  root: Schema;
  warnings: Set<string>;
  person: Person;
  seq: number;
}

function stringFor(key: string, s: Schema, g: Gen): string {
  const { r, locale, person } = g;
  const k = key.replace(/[_\-\s]/g, "").toLowerCase();
  const fmt = typeof s.format === "string" ? s.format : "";
  const email = () => `${slug(person.first)}.${slug(person.last)}${r.int(1, 99)}@${r.pick(DOMAINS)}`;
  const daysAgo = (d: number) => new Date(g.now.getTime() - d * 86400000 - r.int(0, 86399) * 1000);
  switch (fmt) {
    case "email":
    case "idn-email":
      return email();
    case "uri":
    case "url":
    case "iri":
      return `https://${r.pick(DOMAINS)}/${slug(words(r, 2))}`;
    case "uuid":
      return uuid(r);
    case "date-time":
      return daysAgo(r.int(0, 730))
        .toISOString()
        .replace(/\.\d{3}Z$/, "Z");
    case "date":
      return daysAgo(r.int(0, 730)).toISOString().slice(0, 10);
    case "time":
      return `${pad(r.int(0, 23), 2)}:${pad(r.int(0, 59), 2)}:${pad(r.int(0, 59), 2)}`;
    case "ipv4":
      // Documentation ranges (RFC 5737).
      return `${r.pick(["192.0.2", "198.51.100", "203.0.113"])}.${r.int(1, 254)}`;
    case "ipv6":
      return `2001:db8::${r.int(1, 0xffff).toString(16)}`;
    case "hostname":
      return `${r.pick(["api", "www", "app", "mail"])}.${r.pick(DOMAINS)}`;
  }
  const [city, state, postal] = person.city;
  if (k === "id" || k.endsWith("uuid") || k === "guid") return uuid(r);
  if (k === "firstname" || k === "givenname") return person.first;
  if (k === "lastname" || k === "surname" || k === "familyname") return person.last;
  if (k === "name" || k === "fullname" || k === "displayname" || k === "customername") return `${person.first} ${person.last}`;
  if (k === "username" || k === "login" || k === "handle") return `${slug(person.first)}${r.int(10, 999)}`;
  if (k.includes("email")) return email();
  if (k.includes("phone") || k.includes("mobile")) {
    if (locale === "en-IN") return `+91 ${r.pick(["9", "8", "7", "6"])}${pad(r.int(0, 9999), 4)} ${pad(r.int(0, 99999), 5)}`;
    return `+1 (${r.int(201, 989)}) 555-01${pad(r.int(0, 99), 2)}`;
  }
  if (k === "city" || k === "town") return city;
  if (k === "state" || k === "province" || k === "region") return state;
  if (k === "country") return locale === "en-IN" ? "India" : "United States";
  if (k === "countrycode") return locale === "en-IN" ? "IN" : "US";
  if (k.includes("pincode") || k.includes("zip") || k.includes("postal")) return postal;
  if (k.includes("address") || k.includes("street")) return `${r.int(1, 999)} ${r.pick(STREETS[locale])}, ${city}`;
  if (k.includes("company") || k.includes("organization") || k === "org" || k === "employer")
    return `${r.pick(LAST[locale])} ${r.pick(COMPANY_SUFFIX[locale])}`;
  if (k.includes("url") || k.includes("website") || k.includes("link") || k.includes("avatar") || k.includes("image"))
    return `https://${r.pick(DOMAINS)}/${k.includes("avatar") || k.includes("image") ? `img/${r.int(1, 999)}.png` : slug(words(r, 2))}`;
  if (k === "pan" || k === "pannumber") return pan(r, "P", person.last);
  if (k === "gstin" || k === "gst" || k === "gstnumber") return gstin(r, IN_STATE_CODES[state] ?? "27");
  if (k === "currency") return CURRENCIES[locale];
  if (k.includes("color") || k.includes("colour")) return r.pick(COLORS);
  if (k === "status") return r.pick(["active", "pending", "inactive"]);
  if (k.includes("password") || k.includes("secret") || k.includes("token"))
    return `fake_${Array.from({ length: 16 }, () => r.int(0, 35).toString(36)).join("")}`;
  if (k.endsWith("at") && k.length > 2 && /(created|updated|deleted|published|last)/.test(k))
    return daysAgo(r.int(0, 365))
      .toISOString()
      .replace(/\.\d{3}Z$/, "Z");
  if (k.includes("date") || k === "dob" || k.includes("birth"))
    return daysAgo(k === "dob" || k.includes("birth") ? r.int(18 * 365, 70 * 365) : r.int(0, 365))
      .toISOString()
      .slice(0, 10);
  if (k.includes("description") || k === "bio" || k.includes("comment") || k.includes("message") || k === "body") {
    const sentence = words(r, r.int(6, 12));
    return `${sentence[0]?.toUpperCase()}${sentence.slice(1)}.`;
  }
  if (k.includes("title") || k.includes("subject") || k.includes("label")) {
    const w = words(r, r.int(2, 4));
    return w[0]?.toUpperCase() + w.slice(1);
  }
  if (k.includes("code") || k.includes("sku") || k.includes("ref"))
    return `${r.pick(UPPER.split(""))}${r.pick(UPPER.split(""))}-${pad(r.int(0, 99999), 5)}`;
  if (typeof s.pattern === "string")
    g.warnings.add(`pattern isn't used for generation (${key || "root"}: ${s.pattern}); values are words of a fitting length.`);
  return words(r, r.int(1, 3));
}

function fitLength(v: string, s: Schema, r: Rng): string {
  const min = typeof s.minLength === "number" ? s.minLength : 0;
  const max = typeof s.maxLength === "number" ? s.maxLength : Number.POSITIVE_INFINITY;
  let out = v;
  while ([...out].length < min) out += ` ${r.pick(WORDS)}`;
  if ([...out].length > max) out = [...out].slice(0, max).join("").trimEnd() || "x".repeat(Math.min(max, Math.max(min, 1)));
  return out;
}

function numberFor(key: string, s: Schema, integer: boolean, g: Gen): number {
  const { r } = g;
  const k = key.replace(/[_\-\s]/g, "").toLowerCase();
  let lo =
    typeof s.minimum === "number"
      ? s.minimum
      : typeof s.exclusiveMinimum === "number"
        ? s.exclusiveMinimum + (integer ? 1 : 0.01)
        : undefined;
  let hi =
    typeof s.maximum === "number"
      ? s.maximum
      : typeof s.exclusiveMaximum === "number"
        ? s.exclusiveMaximum - (integer ? 1 : 0.01)
        : undefined;
  let decimals = integer ? 0 : 2;
  if (lo === undefined && hi === undefined) {
    if (k === "age") [lo, hi] = [18, 80];
    else if (k.includes("price") || k.includes("amount") || k.includes("total") || k.includes("salary") || k.includes("balance"))
      [lo, hi] = [10, g.locale === "en-IN" ? 99999 : 999];
    else if (k.includes("quantity") || k === "qty" || k.includes("count")) [lo, hi] = [1, 10];
    else if (k.includes("rating") || k.includes("stars")) [lo, hi, decimals] = [1, 5, integer ? 0 : 1];
    else if (k === "lat" || k === "latitude")
      [lo, hi, decimals] = [g.locale === "en-IN" ? 8 : 25, g.locale === "en-IN" ? 35 : 48, 6];
    else if (k === "lng" || k === "lon" || k === "longitude")
      [lo, hi, decimals] = [g.locale === "en-IN" ? 68 : -124, g.locale === "en-IN" ? 97 : -67, 6];
    else if (k.includes("percent")) [lo, hi] = [0, 100];
    else if (k === "id" || k.endsWith("id")) return ++g.seq;
    else if (k === "year") [lo, hi] = [g.now.getUTCFullYear() - 10, g.now.getUTCFullYear()];
  }
  lo ??= hi !== undefined ? hi - 1000 : 0;
  hi ??= lo + 1000;
  if (lo > hi) {
    g.warnings.add(`${key || "root"}: minimum is greater than maximum.`);
    hi = lo;
  }
  const m = typeof s.multipleOf === "number" && s.multipleOf > 0 ? s.multipleOf : undefined;
  if (m) {
    const a = Math.ceil(lo / m);
    const b = Math.floor(hi / m);
    if (a > b) {
      g.warnings.add(`${key || "root"}: no multiple of ${m} between ${lo} and ${hi}.`);
      return lo;
    }
    return Number((r.int(a, b) * m).toFixed(10));
  }
  if (integer) return r.int(Math.ceil(lo), Math.floor(hi));
  return Number((lo + r.next() * (hi - lo)).toFixed(decimals));
}

function resolveRef(ref: string, g: Gen): Schema | undefined {
  const m = /^#\/(\$defs|definitions)\/(.+)$/.exec(ref);
  const target = m
    ? (g.root[m[1] as string] as Schema | undefined)?.[
        decodeURIComponent((m[2] as string).replace(/~1/g, "/").replace(/~0/g, "~"))
      ]
    : ref === "#"
      ? g.root
      : undefined;
  if (!isObj(target))
    g.warnings.add(`Couldn't resolve $ref ${ref}; only local #/$defs/… and #/definitions/… refs are supported.`);
  return isObj(target) ? target : undefined;
}

function gen(s: unknown, key: string, g: Gen, depth: number): unknown {
  if (s === true || s === undefined) return words(g.r, 1);
  if (!isObj(s)) return null;
  if (depth > 8) return null;
  if (typeof s.$ref === "string") {
    const t = resolveRef(s.$ref, g);
    return t ? gen({ ...t, ...Object.fromEntries(Object.entries(s).filter(([k]) => k !== "$ref")) }, key, g, depth + 1) : null;
  }
  if ("const" in s) return s.const;
  if (Array.isArray(s.enum) && s.enum.length) return g.r.pick(s.enum);
  if (Array.isArray(s.examples) && s.examples.length && g.r.next() < 0.5) return g.r.pick(s.examples);
  for (const comb of ["oneOf", "anyOf"] as const)
    if (Array.isArray(s[comb]) && (s[comb] as unknown[]).length)
      return gen({ ...s, [comb]: undefined, ...(g.r.pick(s[comb] as Schema[]) as Schema) }, key, g, depth + 1);
  if (Array.isArray(s.allOf)) {
    const merged: Schema = { ...s, allOf: undefined };
    for (const part of s.allOf as unknown[]) {
      const p = isObj(part) && typeof part.$ref === "string" ? resolveRef(part.$ref, g) : part;
      if (!isObj(p)) continue;
      merged.properties = { ...(merged.properties as Schema), ...(p.properties as Schema) };
      merged.required = [...((merged.required as string[]) ?? []), ...((p.required as string[]) ?? [])];
      for (const [k, v] of Object.entries(p))
        if (!["properties", "required"].includes(k) && merged[k] === undefined) merged[k] = v;
    }
    return gen(merged, key, g, depth + 1);
  }
  let type = s.type;
  if (Array.isArray(type)) {
    const nonNull = type.filter((t) => t !== "null");
    type = nonNull.length && (nonNull.length === type.length || g.r.next() < 0.85) ? g.r.pick(nonNull) : "null";
  }
  if (type === undefined) type = s.properties ? "object" : s.items ? "array" : "string";
  switch (type) {
    case "null":
      return null;
    case "boolean":
      return g.r.next() < 0.5;
    case "integer":
      return numberFor(key, s, true, g);
    case "number":
      return numberFor(key, s, false, g);
    case "string": {
      if (s.format === "date-time" || s.format === "date" || s.format === "uuid" || s.format === "email")
        return stringFor(key, s, g);
      return fitLength(stringFor(key, s, g), s, g.r);
    }
    case "array": {
      const min = typeof s.minItems === "number" ? s.minItems : 1;
      const max = Math.min(typeof s.maxItems === "number" ? s.maxItems : min + 3, min + 20);
      const n = g.r.int(min, Math.max(min, max));
      const items = Array.isArray(s.prefixItems)
        ? (s.prefixItems as unknown[]).map((p, i) => gen(p, `${key}[${i}]`, g, depth + 1))
        : [];
      const singular = key.replace(/(ies)$/, "y").replace(/s$/, "");
      for (let i = items.length; i < n; i++) items.push(gen(s.items, singular, g, depth + 1));
      if (s.uniqueItems) return [...new Map(items.map((x) => [JSON.stringify(x), x])).values()];
      return items;
    }
    case "object": {
      const props = isObj(s.properties) ? s.properties : {};
      const required = new Set(Array.isArray(s.required) ? (s.required as string[]) : []);
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(props)) if (required.has(k) || g.r.next() < 0.8) out[k] = gen(v, k, g, depth + 1);
      return out;
    }
    default:
      g.warnings.add(`Unknown type "${String(type)}" at ${key || "root"}.`);
      return null;
  }
}

const SAMPLE_SCHEMA = JSON.stringify(
  {
    type: "object",
    required: ["id", "name", "email", "phone", "city", "createdAt", "plan"],
    properties: {
      id: { type: "string", format: "uuid" },
      name: { type: "string" },
      email: { type: "string", format: "email" },
      phone: { type: "string" },
      city: { type: "string" },
      pincode: { type: "string" },
      plan: { enum: ["free", "pro", "team"] },
      seats: { type: "integer", minimum: 1, maximum: 50 },
      createdAt: { type: "string", format: "date-time" },
      tags: { type: "array", items: { type: "string", enum: ["beta", "vip", "trial"] }, maxItems: 2, uniqueItems: true },
    },
  },
  null,
  2,
);

export default defineTool({
  id: "fake-data-generator",
  name: "Fake Data Generator",
  short: "Generate realistic fake JSON from a JSON Schema, with US or Indian names and addresses.",
  category: "generators",
  keywords: [
    "fake data generator",
    "mock data generator",
    "json schema faker",
    "generate test data",
    "fake json generator",
    "indian fake data",
    "dummy data generator",
  ],
  aliases: ["faker", "mock-data", "fake"],
  runtime: "pure",
  input: z.object({
    schema: z.string().default(SAMPLE_SCHEMA).describe("JSON Schema for one record").meta({ widget: "code", lang: "json" }),
    count: z.number().int().min(1).max(1000).default(5).describe("Records"),
    locale: z.enum(["en-US", "en-IN"]).default("en-US").describe("Locale"),
    seed: z.number().int().min(0).max(2147483647).default(42).describe("Seed (same seed, same data)"),
    format: z.enum(["json", "ndjson"]).default("json").describe("Output"),
  }),
  output: z.object({
    summary: z.string(),
    output: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "schema",
  async run({ schema, count, locale, seed, format }, ctx) {
    if (!schema.trim())
      throw new ToolError("empty_input", "Paste a JSON Schema describing one record.", {
        hint: "Or generate one from a sample record with the JSON to JSON Schema tool.",
      });
    let root: unknown;
    try {
      root = JSON.parse(schema);
    } catch (e) {
      throw new ToolError("bad_json", `The schema isn't valid JSON: ${(e as Error).message}`, {
        hint: "Check for trailing commas and unquoted keys.",
      });
    }
    if (!isObj(root) && root !== true)
      throw new ToolError("bad_schema", "A JSON Schema must be an object.", {
        hint: 'For example: {"type": "object", "properties": {"name": {"type": "string"}}}',
      });
    const r = prng(seed);
    const warnings = new Set<string>();
    const g: Gen = {
      r,
      locale,
      now: ctx.now(),
      root: isObj(root) ? root : {},
      warnings,
      person: { first: "", last: "", city: ["", "", ""] },
      seq: 0,
    };
    const rows: unknown[] = [];
    for (let i = 0; i < count; i++) {
      g.person = { first: r.pick(FIRST[locale]), last: r.pick(LAST[locale]), city: r.pick(CITIES[locale]) };
      rows.push(gen(root, "", g, 0));
    }
    const output = format === "ndjson" ? rows.map((x) => JSON.stringify(x)).join("\n") : JSON.stringify(rows, null, 2);
    return {
      summary: `${count} record${count === 1 ? "" : "s"} · ${locale} · seed ${seed} · ${output.length.toLocaleString("en-US")} chars`,
      output,
      warnings: [...warnings],
    };
  },
  examples: [
    {
      name: "Customers (India)",
      input: { schema: SAMPLE_SCHEMA, count: 3, locale: "en-IN" },
      expect: (o: unknown) => {
        const rows = JSON.parse((o as { output: string }).output) as Record<string, unknown>[];
        return (
          rows.length === 3 &&
          rows.every((x) => /^\+91 [6-9]\d{4} \d{5}$/.test(String(x.phone)) && /@example\.(com|org|net)$/.test(String(x.email)))
        );
      },
    },
    {
      name: "Invoices with GSTIN (NDJSON)",
      input: {
        schema:
          '{"type":"object","required":["invoiceNo","gstin","amount","currency","issuedDate"],"properties":{"invoiceNo":{"type":"string","pattern":"^INV-[0-9]{6}$"},"gstin":{"type":"string"},"amount":{"type":"number","minimum":100,"maximum":50000},"currency":{"type":"string"},"issuedDate":{"type":"string","format":"date"}}}',
        count: 2,
        locale: "en-IN",
        format: "ndjson",
      },
      expect: (o: unknown) =>
        (o as { output: string }).output.split("\n").length === 2 && (o as { warnings: string[] }).warnings.length === 1,
    },
  ],
  related: ["json-to-json-schema", "json-schema-validator", "uuid-generator", "gstin-validator"],
  seo: {
    title: "Fake Data Generator — realistic JSON from a JSON Schema",
    description:
      "Generate realistic fake JSON records from a JSON Schema: names, emails, phones, addresses, dates, UUIDs, and Indian PAN and GSTIN, reproducible with a seed.",
    intro:
      "Describe one record as a JSON Schema and generate up to 1,000 realistic fake records for tests, demos and seed data. The same seed always produces the same data.",
    body: `## How it works

Write, or generate, a JSON Schema for one record. The generator walks the schema and produces values that satisfy it: \`type\`, \`enum\`, \`const\`, \`format\`, \`minimum\`/\`maximum\`, \`multipleOf\`, \`minLength\`/\`maxLength\`, \`minItems\`/\`maxItems\`, \`uniqueItems\`, \`required\`, nullable types like \`["string", "null"]\`, \`oneOf\`/\`anyOf\`/\`allOf\`, and local \`$ref\`s to \`$defs\`. Optional properties are included about 80% of the time, so your code also sees records with fields missing.

Strings get realistic values from their **format** (email, uri, uuid, date-time, date, time, ipv4, ipv6, hostname) or, when there's no format, from the **property name**: \`name\`, \`firstName\`, \`email\`, \`phone\`, \`city\`, \`state\`, \`pincode\` or \`zip\`, \`address\`, \`company\`, \`url\`, \`avatar\`, \`createdAt\`, \`dob\`, \`description\`, \`title\`, \`status\` and more. Numbers use sensible ranges for names like \`age\`, \`price\`, \`quantity\`, \`rating\` and \`latitude\`. Within a record, the name, email and username belong to the same person, and the city, state and postal code match.

## Indian data

With the **en-IN** locale you get Indian names, +91 mobile numbers, cities with their state and PIN code, and amounts in INR. Fields named \`pan\` get a correctly formatted PAN for an individual, and \`gstin\` fields get a GSTIN with the right state code and a **valid check character**, so they pass format validation in your forms and APIs.

## Safe by design

Emails and URLs use the reserved \`example.com\`, \`example.org\` and \`example.net\` domains (RFC 2606), IP addresses come from documentation ranges, and US phone numbers use the fictional 555-01xx block, so test data never emails or calls a real person. Indian mobile numbers have no reserved fictional range, so don't send real messages to them.

## Reproducible

Generation uses a seeded random number generator: the same schema, count, locale and seed always produce identical output, which makes it suitable for snapshot tests and shareable fixtures. Change the seed for a different set.`,
    faq: [
      {
        q: "How do I get a JSON Schema for my data?",
        a: "Paste a sample record into the JSON to JSON Schema tool, adjust enums and ranges, then paste the schema here.",
      },
      {
        q: "Are the generated GSTINs and PANs real?",
        a: "No. They have the right format and GSTINs have a valid check character, but they're random and don't belong to any registered business or person.",
      },
      {
        q: "Does it support the pattern keyword?",
        a: "Not for generation: values for fields with a pattern are chosen by name or as words, and a note lists the patterns that weren't applied.",
      },
    ],
  },
  since: "2026-12-05",
});
