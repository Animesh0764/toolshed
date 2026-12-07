import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

/** Plain-English reading of one comparator set, e.g. ">=1.2.3 <2.0.0-0". */
function describeSet(set: string): string {
  if (set === "" || set === "*") return "any version";
  return set
    .split(" ")
    .map((c) => {
      const m = /^(>=|<=|>|<|=)?(.+)$/.exec(c) as RegExpExecArray;
      const v = (m[2] as string).replace(/-0$/, "");
      const op =
        { ">=": "at least", "<=": "at most", ">": "above", "<": "below", "=": "exactly", undefined: "exactly" }[m[1] as string] ??
        "exactly";
      return `${op} ${v}`;
    })
    .join(" and ");
}

export default defineTool({
  id: "semver-checker",
  name: "Semver Range Checker",
  short: "Check which versions satisfy an npm semver range like ^1.2.3, and what the range means.",
  category: "backend",
  keywords: [
    "semver checker",
    "semver calculator",
    "npm version range",
    "caret vs tilde",
    "does version satisfy range",
    "semver range explained",
    "package.json version range",
  ],
  aliases: ["semver", "version-range"],
  runtime: "pure",
  input: z.object({
    range: z.string().describe("Range (npm syntax)").meta({ widget: "text", placeholder: "^1.2.3 · ~0.4 · >=2 <3 || 4.x" }),
    versions: z.array(z.string()).default(["1.2.3", "1.9.0", "2.0.0", "1.10.0-beta.1"]).describe("Versions to check"),
    includePrerelease: z.boolean().default(false).describe("Let prereleases match (npm --include-prerelease)"),
  }),
  output: z.object({
    summary: z.string(),
    meaning: z.string().describe("The range in plain English"),
    normalized: z.string().describe("Equivalent comparator form"),
    results: z.array(z.object({ version: z.string(), satisfies: z.boolean(), note: z.string() })),
    maxSatisfying: z.string().nullable(),
    warnings: z.array(z.string()),
  }),
  primary: "range",
  async run({ range: raw, versions, includePrerelease }) {
    const semver = (await import("semver")).default;
    const range = raw.trim();
    if (!range) throw new ToolError("empty_input", "Enter a range.", { hint: "For example ^1.2.3, ~2.4, >=1 <2 or 1.x." });
    let r: InstanceType<typeof semver.Range>;
    try {
      r = new semver.Range(range, { includePrerelease });
    } catch {
      throw new ToolError("invalid_range", `"${range}" isn't a valid semver range.`, {
        hint: "Use npm syntax: ^1.2.3, ~1.2, 1.x, >=1.2.0 <2.0.0, 1.2.3 - 2.0.0, joined with || for alternatives.",
      });
    }
    const warnings: string[] = [];
    const normalized = r.range || "*";
    const sets = normalized.split("||").map((s) => s.trim());
    const meaning = sets.map(describeSet).join(", or ");
    if (/^\^0\.0\./.test(range))
      warnings.push("^0.0.x only matches that exact patch version: for 0.0.x, every change is treated as breaking.");
    else if (/^\^0\./.test(range))
      warnings.push(
        "^0.y.z doesn't allow minor updates: in 0.x, the minor version is treated as breaking (^0.4.1 means >=0.4.1 <0.5.0).",
      );
    if (range === "*" || range === "" || range === "latest")
      warnings.push("This range accepts any version, including future breaking ones.");
    const results = versions.map((v) => {
      const clean = semver.valid(semver.coerce(v, { includePrerelease: true }) ?? v);
      const exact = semver.valid(v);
      if (!exact)
        return {
          version: v,
          satisfies: false,
          note: clean ? `not a valid version (did you mean ${clean}?)` : "not a valid version",
        };
      const ok = semver.satisfies(exact, r, { includePrerelease });
      let note = "";
      if (!ok && semver.prerelease(exact) && !includePrerelease && semver.satisfies(exact, r, { includePrerelease: true }))
        note = "prerelease: excluded unless the range itself names a prerelease of the same version";
      else if (!ok && semver.gtr(exact, r, { includePrerelease })) note = "newer than the range allows";
      else if (!ok && semver.ltr(exact, r, { includePrerelease })) note = "older than the range allows";
      return { version: v, satisfies: ok, note };
    });
    const valid = versions.filter((v) => semver.valid(v));
    const maxSatisfying = semver.maxSatisfying(valid, r, { includePrerelease });
    const n = results.filter((x) => x.satisfies).length;
    return {
      summary: `${range} means ${meaning} · ${n} of ${versions.length} match`,
      meaning,
      normalized,
      results,
      maxSatisfying,
      warnings,
    };
  },
  examples: [
    {
      name: "Caret range",
      input: { range: "^1.2.3" },
      expect: {
        summary: "^1.2.3 means at least 1.2.3 and below 2.0.0 · 2 of 4 match",
        meaning: "at least 1.2.3 and below 2.0.0",
        normalized: ">=1.2.3 <2.0.0-0",
        results: [
          { version: "1.2.3", satisfies: true, note: "" },
          { version: "1.9.0", satisfies: true, note: "" },
          { version: "2.0.0", satisfies: false, note: "newer than the range allows" },
          {
            version: "1.10.0-beta.1",
            satisfies: false,
            note: "prerelease: excluded unless the range itself names a prerelease of the same version",
          },
        ],
        maxSatisfying: "1.9.0",
        warnings: [],
      },
    },
    {
      name: "Caret on 0.x",
      input: { range: "^0.4.1", versions: ["0.4.9", "0.5.0"] },
      expect: (o: unknown) => {
        const out = o as { results: { satisfies: boolean }[]; warnings: string[] };
        return (
          out.results[0]?.satisfies === true &&
          out.results[1]?.satisfies === false &&
          out.warnings[0]?.startsWith("^0.y.z") === true
        );
      },
    },
  ],
  related: ["docker-run-to-compose", "json-diff", "regex-tester", "cron-explainer"],
  references: [
    { label: "Semantic Versioning 2.0.0", url: "https://semver.org/" },
    { label: "npm semver: ranges", url: "https://github.com/npm/node-semver#ranges" },
  ],
  seo: {
    title: "Semver Range Checker — what ^1.2.3 and ~1.2 match",
    description:
      "Check which versions satisfy an npm semver range, see the range in plain English (^1.2.3 = >=1.2.3 <2.0.0), and understand prereleases and 0.x carets.",
    intro:
      "Type a version range from package.json and some versions to see which ones it accepts, what the range really means, and the highest matching version. Uses npm's own semver rules.",
    body: `## What this tool does

It evaluates npm-style semantic version ranges with the same \`semver\` library npm uses, so the answer matches what \`npm install\` will do. For a range like \`^1.2.3\` you get its meaning in words ("at least 1.2.3 and below 2.0.0"), the equivalent comparators (\`>=1.2.3 <2.0.0-0\`), whether each version you list satisfies it and why not, and the highest version that does.

## Range syntax

- **Caret \`^1.2.3\`**: compatible updates, \`>=1.2.3 <2.0.0\`. The default when you run \`npm install pkg\`.
- **Tilde \`~1.2.3\`**: patch updates only, \`>=1.2.3 <1.3.0\`.
- **X-ranges \`1.x\`, \`1.2.*\`, \`1\`**: any version in that slot.
- **Hyphen \`1.2.3 - 2.3.4\`**: inclusive range.
- **Comparators \`>=1.2.0 <1.5.0\`** joined by spaces (and) or \`||\` (or).

## The two traps

**Carets on 0.x versions are narrower.** SemVer treats \`0.y.z\` as unstable, so npm considers the minor version breaking: \`^0.4.1\` means \`>=0.4.1 <0.5.0\`, and \`^0.0.3\` means exactly \`0.0.3\`. Many people expect \`^0.4.1\` to accept \`0.5.0\`; it doesn't.

**Prereleases are excluded by default.** \`1.10.0-beta.1\` doesn't satisfy \`^1.2.3\`, even though it's numerically inside the range, because npm only lets prereleases match when the range names a prerelease of the same \`major.minor.patch\`. Turn on **include prerelease** to see what \`--include-prerelease\` would do.

## Invalid versions

Versions like \`v1.2\` or \`1.2.3.4\` aren't valid SemVer; the tool says so and suggests the closest valid version (npm's \`coerce\`).

## Lockfiles and ranges

A range in \`package.json\` says what's allowed; the lockfile (\`package-lock.json\`, \`pnpm-lock.yaml\`, \`yarn.lock\`) records what was actually installed. \`npm install\` keeps the locked version as long as it still satisfies the range, and \`npm update\` moves to the highest version that does, which is the "highest match" this tool shows for the versions you list. If a range unexpectedly excludes a release you need, the expanded comparator form shows exactly where the boundary is.

## Also for other ecosystems

Cargo, Composer and many other tools use similar caret and tilde rules with small differences; this tool follows npm. Python's PEP 440 (\`~=\`) and Go modules use different schemes.`,
    faq: [
      {
        q: "What is the difference between ^ and ~ in package.json?",
        a: "^1.2.3 allows minor and patch updates (up to, not including, 2.0.0). ~1.2.3 allows only patch updates (up to, not including, 1.3.0). For 0.x versions the caret behaves like the tilde.",
      },
      {
        q: "Why doesn't my beta version match the range?",
        a: "npm excludes prereleases unless the range mentions a prerelease of the same major.minor.patch, so ^1.2.3 doesn't match 1.10.0-beta.1. Use --include-prerelease or write the prerelease into the range.",
      },
      {
        q: "What does 2.0.0-0 mean in the expanded range?",
        a: "It's the lowest possible prerelease of 2.0.0, so <2.0.0-0 excludes 2.0.0 and all of its prereleases.",
      },
    ],
  },
  since: "2026-12-05",
});
