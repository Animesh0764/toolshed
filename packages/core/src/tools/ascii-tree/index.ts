import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

interface Node {
  name: string;
  children: Map<string, Node>;
  dir: boolean;
}

const STYLES = {
  unicode: { tee: "├── ", end: "└── ", pipe: "│   ", gap: "    " },
  ascii: { tee: "|-- ", end: "`-- ", pipe: "|   ", gap: "    " },
  plain: { tee: "  ", end: "  ", pipe: "  ", gap: "  " },
} as const;

const node = (name: string): Node => ({ name, children: new Map(), dir: false });

/** Paths ("src/index.ts") or an indented outline (2 spaces, 4 spaces or tabs per level). */
function build(lines: string[]): Node {
  const root = node("");
  const indented = lines.some((l) => /^\s+\S/.test(l)) && !lines.some((l) => l.trim().replace(/\/$/, "").includes("/"));
  if (indented) {
    const stack: { depth: number; n: Node }[] = [{ depth: -1, n: root }];
    const unit =
      Math.min(...lines.map((l) => /^[ \t]+/.exec(l.replace(/\t/g, "    "))?.[0].length ?? 0).filter((n) => n > 0)) || 2;
    for (const raw of lines) {
      const expanded = raw.replace(/\t/g, "    ");
      const depth = Math.round((expanded.length - expanded.trimStart().length) / unit);
      const name = expanded.trim().replace(/^[-*+]\s+/, "");
      while ((stack[stack.length - 1] as { depth: number }).depth >= depth) stack.pop();
      const parent = (stack[stack.length - 1] as { n: Node }).n;
      parent.dir = true;
      const clean = name.replace(/\/$/, "");
      const n = parent.children.get(clean) ?? node(clean);
      if (name.endsWith("/")) n.dir = true;
      parent.children.set(clean, n);
      stack.push({ depth, n });
    }
    return root;
  }
  for (const raw of lines) {
    const p = raw.trim().replace(/\\/g, "/").replace(/^\.\//, "");
    const isDir = p.endsWith("/");
    const parts = p.split("/").filter((s) => s && s !== ".");
    let cur = root;
    parts.forEach((part, i) => {
      cur.dir = true;
      let next = cur.children.get(part);
      if (!next) {
        next = node(part);
        cur.children.set(part, next);
      }
      if (i < parts.length - 1 || isDir) next.dir = true;
      cur = next;
    });
  }
  return root;
}

function sorted(n: Node, dirsFirst: boolean, sort: boolean): Node[] {
  const kids = [...n.children.values()];
  if (!sort) return kids;
  const col = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  return kids.sort((a, b) => {
    const ad = a.dir || a.children.size > 0;
    const bd = b.dir || b.children.size > 0;
    if (dirsFirst && ad !== bd) return ad ? -1 : 1;
    return col.compare(a.name, b.name);
  });
}

export default defineTool({
  id: "ascii-tree",
  name: "ASCII Tree Generator",
  short: "Turn a list of file paths or an indented outline into a tree diagram for READMEs.",
  category: "generators",
  keywords: [
    "ascii tree",
    "file tree generator",
    "directory tree",
    "folder structure",
    "tree command",
    "project structure markdown",
    "readme tree",
  ],
  aliases: ["tree", "dirtree"],
  runtime: "pure",
  input: z.object({
    paths: z
      .string()
      .describe("File paths, one per line (from git ls-files or find), or an indented outline")
      .meta({ widget: "textarea", placeholder: "src/index.ts\nsrc/lib/utils.ts\nREADME.md\npackage.json" }),
    style: z
      .enum(["unicode", "ascii", "plain"])
      .default("unicode")
      .describe("Line style: unicode box drawing like `tree`, ASCII-only, or indentation only"),
    root: z.string().default(".").describe("Name shown at the top (empty for none)"),
    dirsFirst: z.boolean().default(true).describe("List folders before files"),
    sort: z.boolean().default(true).describe("Sort entries naturally (off keeps your order)"),
    trailingSlash: z.boolean().default(true).describe("Add / after folder names"),
  }),
  output: z.object({
    summary: z.string(),
    tree: z.string(),
    markdown: z.string().describe("The tree in a fenced code block, ready for a README"),
    directories: z.number().int(),
    files: z.number().int(),
  }),
  primary: "paths",
  run({ paths, style, root, dirsFirst, sort, trailingSlash }) {
    const lines = paths.split(/\r?\n/).filter((l) => l.trim() && !/^\s*#/.test(l));
    if (!lines.length)
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste paths, one per line, such as the output of git ls-files.",
      });
    const tree = build(lines);
    const s = STYLES[style];
    const out: string[] = [];
    let directories = 0;
    let files = 0;
    const walk = (n: Node, prefix: string) => {
      const kids = sorted(n, dirsFirst, sort);
      kids.forEach((k, i) => {
        const last = i === kids.length - 1;
        const isDir = k.dir || k.children.size > 0;
        if (isDir) directories++;
        else files++;
        out.push(`${prefix}${last ? s.end : s.tee}${k.name}${isDir && trailingSlash ? "/" : ""}`);
        walk(k, prefix + (last ? s.gap : s.pipe));
      });
    };
    if (root) out.push(root);
    walk(tree, "");
    // "plain" style: drop the two-space marker so top-level entries start at column 0 under no root.
    const text = (style === "plain" && !root ? out.map((l) => l.slice(2)) : out).join("\n");
    return {
      summary: `${directories} director${directories === 1 ? "y" : "ies"}, ${files} file${files === 1 ? "" : "s"}`,
      tree: text,
      markdown: `\`\`\`text\n${text}\n\`\`\``,
      directories,
      files,
    };
  },
  examples: [
    {
      name: "Paths from git ls-files",
      input: { paths: "src/index.ts\nsrc/lib/utils.ts\nsrc/lib/parse.ts\nREADME.md\npackage.json\ntest/index.test.ts" },
      expect: {
        summary: "3 directories, 6 files",
        tree: ".\n├── src/\n│   ├── lib/\n│   │   ├── parse.ts\n│   │   └── utils.ts\n│   └── index.ts\n├── test/\n│   └── index.test.ts\n├── package.json\n└── README.md",
        markdown:
          "```text\n.\n├── src/\n│   ├── lib/\n│   │   ├── parse.ts\n│   │   └── utils.ts\n│   └── index.ts\n├── test/\n│   └── index.test.ts\n├── package.json\n└── README.md\n```",
        directories: 3,
        files: 6,
      },
    },
    {
      name: "Indented outline, ASCII style",
      input: { paths: "app/\n  routes/\n    home.tsx\n  root.tsx\npublic/", style: "ascii", root: "my-app" },
      expect: (o: unknown) =>
        (o as { tree: string }).tree === "my-app\n|-- app/\n|   |-- routes/\n|   |   `-- home.tsx\n|   `-- root.tsx\n`-- public/",
    },
  ],
  related: ["gitignore-generator", "markdown-table-generator", "glob-tester", "line-tools"],
  seo: {
    title: "ASCII Tree Generator - folder structure for READMEs",
    description:
      "Paste file paths or an indented outline and get a tree diagram like the tree command makes, in Unicode or plain ASCII, ready for a README or a docs page.",
    intro:
      "Paste file paths, one per line, or an indented outline, and get a folder tree like the one the tree command prints, ready to drop into a README.",
    body: `## Two ways to describe the structure

**File paths**, one per line, are the easiest to get from a real project. Run \`git ls-files\` to list tracked files (so \`node_modules\` and build output are left out), or \`find . -type f -not -path './.git/*'\`. Windows backslashes and leading \`./\` are handled. Folders are worked out from the paths; to show an empty folder, write it with a trailing slash, such as \`public/\`.

**An indented outline** is easier when you're sketching a structure that doesn't exist yet. Indent children with two or four spaces or tabs, and end folder names with a slash. Markdown list markers (\`-\`, \`*\`) at the start of a line are ignored, so you can paste a bulleted list.

Lines starting with \`#\` are treated as comments and skipped.

## Styles

- **Unicode** uses box-drawing characters (├── └── │), the same as the \`tree\` command. It looks best on GitHub, in most docs sites and in modern terminals.
- **ASCII** uses \`|--\` and \`\` \`-- \`\`, for plain-text email, old terminals and anywhere box-drawing characters turn into question marks.
- **Plain** uses indentation only.

## Ordering

By default folders come before files and names are sorted naturally and case-insensitively, so \`file2\` comes before \`file10\` and \`README.md\` sorts with the r's. Turn sorting off to keep the order you typed, which is useful for documentation where the order tells a story.

## Using it in a README

The Markdown output wraps the tree in a fenced code block with the \`text\` language, so GitHub renders it in a monospace font without syntax colouring. Trees for large projects get long; list only the folders that matter, or trim the path list first.

From the command line, pipe the path list straight in: \`git ls-files | npx toolshed-cli tree -\`. Add \`--style ascii\` for plain ASCII, or \`--json\` to get the directory and file counts with the tree. Everything runs locally; your file names are never uploaded.`,
    faq: [
      {
        q: "How do I get the list of paths for my project?",
        a: "Run git ls-files in the repository: it lists tracked files and skips ignored ones like node_modules. Outside git, use find . -type f. Paste the output here or pipe it to the CLI.",
      },
      {
        q: "How do I show an empty folder?",
        a: "Write it on its own line with a trailing slash, such as public/. Without the slash, a name with no children is shown as a file.",
      },
      {
        q: "Why do the lines look broken in my editor?",
        a: "The Unicode style needs a monospace font that has box-drawing characters, which almost all do. If your target can't show them, switch to the ASCII style.",
      },
    ],
  },
  since: "2026-12-10",
});
