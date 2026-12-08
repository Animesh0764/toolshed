import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { checkPath, parseRules } from "./match";
import { TEMPLATE_IDS, TEMPLATES } from "./templates";

export default defineTool({
  id: "gitignore-generator",
  name: ".gitignore Generator & Tester",
  short: "Build a .gitignore from curated templates and test which paths it ignores.",
  category: "generators",
  keywords: [
    "gitignore generator",
    "gitignore template",
    "node gitignore",
    "python gitignore",
    "gitignore checker",
    "gitignore not working",
    "git check-ignore",
    "gitignore pattern",
  ],
  aliases: ["gitignore"],
  runtime: "pure",
  input: z.object({
    templates: z
      .array(z.enum(TEMPLATE_IDS))
      .default(["node", "env", "macos", "vscode"])
      .describe("Stacks, operating systems and editors to include"),
    extra: z
      .string()
      .default("")
      .describe("Your own rules, appended at the end (or paste an existing .gitignore to test it)")
      .meta({ widget: "textarea", placeholder: "/uploads/\n*.sqlite" }),
    paths: z
      .string()
      .default("")
      .describe("Paths to test, one per line, relative to the repo root (end folders with /)")
      .meta({ widget: "textarea", placeholder: "node_modules/\nsrc/index.ts\n.env.example\n.vscode/settings.json" }),
  }),
  output: z.object({
    summary: z.string(),
    gitignore: z.string(),
    checks: z.array(z.object({ path: z.string(), ignored: z.boolean(), rule: z.string() })),
    warnings: z.array(z.string()),
  }),
  primary: "paths",
  run({ templates, extra, paths }) {
    if (!templates.length && !extra.trim())
      throw new ToolError("empty_input", "Pick at least one template or add your own rules.", {
        hint: "For a typical JavaScript project choose node, env and your OS and editor.",
      });
    const seen = new Set<string>();
    const sections: string[] = [];
    let dupes = 0;
    for (const id of TEMPLATE_IDS.filter((t) => templates.includes(t))) {
      const t = TEMPLATES[id];
      const lines: string[] = [];
      for (const l of t.lines) {
        // Negations and comments always stay: their position matters. Plain rules are kept once.
        if (!l.startsWith("!") && !l.startsWith("#")) {
          if (seen.has(l)) {
            dupes++;
            continue;
          }
          seen.add(l);
        }
        lines.push(l);
      }
      sections.push([`# ${t.label}`, ...lines].join("\n"));
    }
    if (extra.trim()) sections.push(["# Project", extra.trim()].join("\n"));
    const gitignore = `${sections.join("\n\n")}\n`;

    const rules = parseRules(gitignore);
    const checks = paths
      .split(/\r?\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => checkPath(rules, p));

    const warnings: string[] = [];
    if (dupes)
      warnings.push(
        `${dupes} rule${dupes === 1 ? " appears" : "s appear"} in more than one template and ${dupes === 1 ? "was" : "were"} kept once.`,
      );
    if (templates.includes("java") && templates.includes("android"))
      warnings.push("*.jar is ignored, with gradle-wrapper.jar re-included; check any other jars you meant to commit.");
    warnings.push(
      ".gitignore only affects untracked files. If a file is already committed, run git rm --cached <path> to stop tracking it.",
    );

    const ignored = checks.filter((c) => c.ignored).length;
    return {
      summary: `${rules.length} rules from ${templates.length} template${templates.length === 1 ? "" : "s"}${extra.trim() ? " plus yours" : ""}${checks.length ? ` · ${ignored} of ${checks.length} paths ignored` : ""}`,
      gitignore,
      checks,
      warnings,
    };
  },
  examples: [
    {
      name: "Node.js project",
      input: { templates: ["node", "env"], paths: "node_modules/\n.env\n.env.example\nsrc/index.ts" },
      expect: {
        summary: "21 rules from 2 templates · 2 of 4 paths ignored",
        gitignore:
          "# Node.js\nnode_modules/\nnpm-debug.log*\nyarn-debug.log*\nyarn-error.log*\npnpm-debug.log*\n.pnpm-store/\n.npm/\n.yarn/cache/\n.yarn/install-state.gz\n.eslintcache\n*.tsbuildinfo\ndist/\nbuild/\ncoverage/\n.cache/\n\n# Environment files and secrets\n.env\n.env.*\n!.env.example\n!.env.sample\n*.pem\n*.key\n",
        checks: [
          { path: "node_modules/", ignored: true, rule: "line 2: node_modules/" },
          { path: ".env", ignored: true, rule: "line 19: .env" },
          { path: ".env.example", ignored: false, rule: "line 21: !.env.example" },
          { path: "src/index.ts", ignored: false, rule: "no rule matches" },
        ],
        warnings: [
          ".gitignore only affects untracked files. If a file is already committed, run git rm --cached <path> to stop tracking it.",
        ],
      },
    },
    {
      name: "Python with VS Code on macOS",
      input: {
        templates: ["python", "env", "macos", "vscode"],
        paths: ".vscode/settings.json\n.vscode/ltex.dictionary.txt\napp/__pycache__/x.pyc",
      },
      expect: (o: unknown) => {
        const c = (o as { checks: { ignored: boolean }[] }).checks;
        return c[0]?.ignored === false && c[1]?.ignored === true && c[2]?.ignored === true;
      },
    },
  ],
  related: ["env-diff", "env-converter", "docker-run-to-compose", "regex-tester"],
  seo: {
    title: ".gitignore Generator - templates and a path tester",
    description:
      "Generate a .gitignore for Node, Python, Go, Java, Rust, Terraform and more, then test which files it ignores with git's own matching rules. Runs locally.",
    intro:
      "Pick your stack, operating system and editor to get a short, curated .gitignore. Then list some paths to see which ones it ignores and which rule decides, the same way git check-ignore does.",
    body: `## What this tool does

It combines curated .gitignore sections into one file: language stacks (Node.js, Next.js, Astro, Python, Go, Java, Rust, .NET, Ruby, PHP, Flutter), infrastructure (Terraform, Android, Xcode), operating systems (macOS, Windows, Linux), editors (VS Code, JetBrains, Vim) and an environment-files section that keeps \`.env\` secrets out of git while letting \`.env.example\` through. Rules that appear in several templates, such as \`build/\` and \`dist/\`, are written once.

The templates are deliberately short. Huge generated files list hundreds of patterns for tools you don't use, which makes it hard to see why a file is ignored.

## Test paths against your rules

List paths in the second box and the tool tells you whether each one is ignored and which line decides it. It follows git's rules:

- **The last matching pattern wins**, so \`!.env.example\` after \`.env.*\` re-includes the example file.
- **A trailing slash** (\`logs/\`) matches only directories. End a test path with \`/\` to test it as a directory.
- **A slash at the start or in the middle** anchors the pattern to the repository root: \`/build\` matches only the top-level build, while \`build/\` matches a build directory at any depth.
- **\`*\` and \`?\`** don't cross a slash, while **\`**\`** matches any number of directories.
- **A file can't be re-included if its parent directory is excluded.** \`node_modules/\` followed by \`!node_modules/keep.js\` still ignores keep.js, because git never looks inside an ignored directory. Use \`node_modules/*\` instead if you need exceptions.

You can paste an existing .gitignore into the rules box, choose no templates, and use the tester to debug it.

## Why is my file still tracked?

.gitignore only stops untracked files from being added. If a file was committed before you added the rule, git keeps tracking it. Remove it from the index, keeping your local copy, with \`git rm --cached path\` (or \`git rm -r --cached dir/\`), then commit.

## Secrets

The environment section ignores \`.env\`, \`.env.local\` and other variants, plus \`*.pem\` and \`*.key\` files. Ignoring a secret doesn't remove it from history: if one was ever committed, rotate it.`,
    faq: [
      {
        q: "Why isn't my .gitignore working?",
        a: "Usually because the file is already tracked: .gitignore only affects untracked files. Run git rm --cached <file> and commit. Otherwise, test the path here to see which rule matches, or whether a parent directory is excluded.",
      },
      {
        q: "What is the difference between build and build/ in .gitignore?",
        a: "build matches a file or directory named build at any depth. build/ matches only directories named build. /build matches only the one at the repository root.",
      },
      {
        q: "How do I ignore everything in a folder except one file?",
        a: "Ignore the folder's contents, not the folder: folder/* then !folder/keep.txt. If you write folder/ instead, git never looks inside it and the exception has no effect.",
      },
    ],
  },
  since: "2026-12-08",
});
