import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const DEFAULT_TYPES = "feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert";
const HEADER = /^(\w+)(?:\(([^()\r\n]*)\))?(!)?: (.*)$/;
const FOOTER = /^(BREAKING CHANGE|BREAKING-CHANGE|[A-Za-z][\w-]*)(: | #)(.*)$/;

const SECTION: Record<string, string> = {
  feat: "Features",
  fix: "Bug Fixes",
  perf: "Performance",
  revert: "Reverts",
  docs: "Documentation",
  refactor: "Refactoring",
};

export default defineTool({
  id: "commit-message-linter",
  name: "Commit Message Linter (Conventional Commits)",
  short: "Check a commit message against Conventional Commits and see the semver bump it triggers.",
  category: "backend",
  keywords: [
    "conventional commits",
    "commit message linter",
    "commitlint",
    "semantic commit",
    "commit message format",
    "breaking change",
    "semantic release",
    "git commit",
  ],
  aliases: ["commitlint", "commit-lint"],
  runtime: "pure",
  input: z.object({
    message: z
      .string()
      .describe("Commit message: header, optional body and footers")
      .meta({ widget: "textarea", placeholder: "feat(api)!: drop v1 endpoints\n\nBREAKING CHANGE: /v1 is gone; use /v2." }),
    types: z.string().default(DEFAULT_TYPES).describe("Allowed types, comma-separated"),
    maxHeader: z.number().int().min(20).max(200).default(72).describe("Maximum header length"),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean(),
    type: z.string(),
    scope: z.string(),
    breaking: z.boolean(),
    subject: z.string(),
    body: z.string(),
    footers: z.array(z.object({ token: z.string(), value: z.string() })),
    bump: z.enum(["major", "minor", "patch", "none"]).describe("Semver bump under semantic-release's default rules"),
    reasons: z.array(z.string()).describe("Rule violations"),
    warnings: z.array(z.string()),
  }),
  primary: "message",
  run({ message, types, maxHeader }) {
    // Git strips comment lines starting with # before committing; do the same.
    const lines = message
      .replace(/\r\n/g, "\n")
      .split("\n")
      .filter((l) => !l.startsWith("#"));
    while (lines.length && !lines[lines.length - 1]?.trim()) lines.pop();
    if (!lines.length || !lines[0]?.trim())
      throw new ToolError("empty_input", "Commit message is empty.", {
        hint: "Paste a message such as: fix(auth): refresh tokens before they expire",
      });
    const allowed = types
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const header = lines[0] as string;
    const reasons: string[] = [];
    const warnings: string[] = [];
    const m = HEADER.exec(header);
    let type = "";
    let scope = "";
    let bang = false;
    let subject = "";
    if (!m) {
      if (/^Merge (branch|pull request|remote-tracking)/.test(header)) warnings.push("Merge commit: most tools skip these.");
      else if (/^Revert "/.test(header))
        warnings.push(
          'Git\'s default revert message; Conventional Commits suggests "revert: <original header>" with "Refs: <sha>".',
        );
      reasons.push(
        'The header must be "type(scope): subject", such as "fix(auth): handle expired tokens". The scope is optional; note the colon and space.',
      );
      const loose = /^(\w+)(\(.*\))?(!)?:\s*(.*)$/.exec(header);
      if (loose && !header.includes(": ")) reasons.push("Put a space after the colon.");
      if (loose) {
        type = loose[1] as string;
        subject = loose[4] as string;
      }
    } else {
      type = m[1] as string;
      scope = (m[2] ?? "").trim();
      bang = !!m[3];
      subject = m[4] as string;
    }
    if (m) {
      if (type !== type.toLowerCase()) reasons.push(`Type "${type}" should be lowercase.`);
      if (!allowed.includes(type.toLowerCase())) reasons.push(`Type "${type}" isn't one of: ${allowed.join(", ")}.`);
      if (m[2] !== undefined && !scope) reasons.push("Empty scope: remove the parentheses or name a scope.");
      if (scope && scope !== scope.toLowerCase())
        warnings.push(`Scope "${scope}" isn't lowercase (commitlint's config-conventional requires lowercase).`);
      if (!subject.trim()) reasons.push("The subject is empty.");
      if (/\.$/.test(subject)) reasons.push("Don't end the subject with a period.");
      if (/^[A-Z][a-z]/.test(subject))
        warnings.push("Start the subject in lowercase (config-conventional rejects sentence case).");
      if (/^(added|adds|fixed|fixes|updated|updates|changed|changes|removed|removes)\b/i.test(subject))
        warnings.push('Use the imperative mood: "add", "fix", "update", as in "this commit will …".');
    }
    if (header.length > maxHeader)
      reasons.push(`Header is ${header.length} characters (max ${maxHeader}). GitHub truncates titles over 72.`);
    if (lines.length > 1 && lines[1]?.trim()) reasons.push("Leave a blank line between the header and the body.");
    // Body runs until the footer block: the last paragraph whose lines all look like footers.
    const rest = lines.slice(1).join("\n").replace(/^\n+/, "");
    const paras = rest ? rest.split(/\n\s*\n/) : [];
    let footers: { token: string; value: string }[] = [];
    const last = paras[paras.length - 1];
    if (last) {
      const fl = last.split("\n");
      const parsed: { token: string; value: string }[] = [];
      let ok = FOOTER.test(fl[0] as string);
      if (ok)
        for (const l of fl) {
          const f = FOOTER.exec(l);
          if (f) parsed.push({ token: f[1] as string, value: f[3] as string });
          else if (parsed.length) (parsed[parsed.length - 1] as { value: string }).value += `\n${l}`;
          else ok = false;
        }
      if (ok) {
        footers = parsed;
        paras.pop();
      }
    }
    const body = paras.join("\n\n");
    const longBody = body.split("\n").filter((l) => l.length > 100 && !/https?:\/\//.test(l));
    if (longBody.length)
      warnings.push(
        `${longBody.length} body line${longBody.length > 1 ? "s are" : " is"} over 100 characters; wrap at 72 to 100.`,
      );
    if (footers.some((f) => f.token === "BREAKING-CHANGE"))
      warnings.push('"BREAKING-CHANGE" is accepted as a synonym, but "BREAKING CHANGE" is the common spelling.');
    if (/breaking change/i.test(body) && !footers.some((f) => /^BREAKING[ -]CHANGE$/.test(f.token)))
      warnings.push(
        'The body mentions a breaking change, but tools only see "BREAKING CHANGE:" as a footer in its own final paragraph, or a ! after the type.',
      );
    const breaking = bang || footers.some((f) => /^BREAKING[ -]CHANGE$/.test(f.token));
    const bump: "major" | "minor" | "patch" | "none" = !m
      ? "none"
      : breaking
        ? "major"
        : type === "feat"
          ? "minor"
          : type === "fix" || type === "perf"
            ? "patch"
            : "none";
    const valid = reasons.length === 0;
    const section = SECTION[type] ?? "not in release notes";
    return {
      summary: valid
        ? `Valid · ${type}${scope ? `(${scope})` : ""}${breaking ? " · BREAKING" : ""} · ${bump === "none" ? "no release" : `${bump} release`} · ${section}`
        : `${reasons.length} problem${reasons.length > 1 ? "s" : ""}: ${reasons[0]}`,
      valid,
      type,
      scope,
      breaking,
      subject,
      body,
      footers,
      bump,
      reasons,
      warnings,
    };
  },
  examples: [
    {
      name: "Breaking API change",
      input: {
        message:
          "feat(api)!: remove the v1 endpoints\n\nThe v1 API has been deprecated since March.\n\nBREAKING CHANGE: /v1/* now returns 410 Gone; use /v2.\nRefs: #482",
      },
      expect: {
        summary: "Valid · feat(api) · BREAKING · major release · Features",
        valid: true,
        type: "feat",
        scope: "api",
        breaking: true,
        subject: "remove the v1 endpoints",
        body: "The v1 API has been deprecated since March.",
        footers: [
          { token: "BREAKING CHANGE", value: "/v1/* now returns 410 Gone; use /v2." },
          { token: "Refs", value: "#482" },
        ],
        bump: "major",
        reasons: [],
        warnings: [],
      },
    },
    {
      name: "Common mistakes",
      input: { message: "Fixed: Login bug." },
      expect: (o: unknown) => (o as { valid: boolean; reasons: string[] }).valid === false,
    },
    {
      name: "A simple fix",
      input: { message: "fix(auth): refresh tokens before they expire" },
      expect: (o: unknown) => (o as { bump: string }).bump === "patch",
    },
  ],
  related: ["semver-checker", "text-stats", "gitignore-generator", "github-actions-cron"],
  seo: {
    title: "Conventional Commits Linter - check a commit message",
    description:
      "Lint a commit message against Conventional Commits 1.0: type, scope, subject, body, footers, BREAKING CHANGE, and the semver bump semantic-release makes.",
    intro:
      "Paste a commit message to check it against the Conventional Commits spec, see how it's parsed into type, scope, subject, body and footers, and find out which version bump it triggers.",
    body: `## The format

Conventional Commits 1.0.0 structures a commit message so tools can read it:

\`\`\`text
type(scope)!: subject

Body: what changed and why, wrapped at about 72 characters.

BREAKING CHANGE: what users must do.
Refs: #123
\`\`\`

- **type** says what kind of change it is. \`feat\` and \`fix\` are in the spec; the rest (\`docs\`, \`style\`, \`refactor\`, \`perf\`, \`test\`, \`build\`, \`ci\`, \`chore\`, \`revert\`) come from the Angular convention used by commitlint's \`config-conventional\`. You can change the allowed list.
- **scope** is optional and names the area: \`feat(parser):\`.
- **!** before the colon marks a breaking change.
- **subject** is a short, imperative summary: "add", not "added". No period at the end.
- **body** is free text, after one blank line.
- **footers** are \`Token: value\` or \`Token #value\` lines in the final paragraph, git-trailer style. \`BREAKING CHANGE:\` is the special one.

## What version bump it triggers

semantic-release, release-please and standard-version read commits to pick the next version: a breaking change (\`!\` or a \`BREAKING CHANGE\` footer) is a **major** release, \`feat\` is **minor**, \`fix\` and \`perf\` are **patch**, and other types don't trigger a release on their own. Before 1.0.0, many projects treat breaking changes as minor; check your tool's configuration.

## Rules checked

Errors (the message isn't valid): a header that isn't \`type(scope): subject\`, a type not in the list or not lowercase, an empty scope or subject, a period at the end of the subject, a header longer than the limit, and a missing blank line after the header.

Warnings: sentence-case or past-tense subjects, uppercase scopes, body lines over 100 characters, and "breaking change" written in the body where tools won't see it.

## Header length

The default limit is 72 characters, because GitHub truncates longer commit titles in lists and \`git log --oneline\` output gets hard to scan. commitlint's own default is 100; set your limit to match your config. Lines starting with \`#\` are dropped, as git does when committing from the editor.`,
    faq: [
      {
        q: "How do I mark a breaking change?",
        a: "Add ! after the type or scope (feat(api)!: …), or add a footer starting with BREAKING CHANGE: in the last paragraph. Either one makes semantic-release publish a major version.",
      },
      {
        q: "What's the difference between chore and build?",
        a: "In the Angular convention, build is for changes to the build system or dependencies, ci for CI configuration, and chore for anything else that doesn't touch source or tests. Many teams use chore loosely; consistency matters more than the exact choice.",
      },
      {
        q: "Should the subject be capitalised?",
        a: "Conventional Commits doesn't say, but commitlint's config-conventional rejects sentence case, so most projects using it write lowercase subjects: 'fix: handle empty input'.",
      },
    ],
  },
  references: [{ label: "Conventional Commits 1.0.0", url: "https://www.conventionalcommits.org/en/v1.0.0/" }],
  since: "2026-12-10",
});
