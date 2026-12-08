/**
 * A small implementation of gitignore matching (git-scm.com/docs/gitignore) for one .gitignore at the repo root:
 * comments, negation, trailing-slash directory patterns, anchoring by a slash, *, ?, [..] and **.
 * The last matching pattern wins, but a file can't be re-included if a parent directory is excluded.
 */

export interface Rule {
  line: number;
  text: string;
  negate: boolean;
  dirOnly: boolean;
  re: RegExp;
}

function globToRegex(glob: string): string {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        const prevSlash = i === 0 || glob[i - 1] === "/";
        const nextSlash = glob[i + 2] === "/" || i + 2 === glob.length;
        if (prevSlash && nextSlash) {
          if (glob[i + 2] === "/") {
            out += "(?:.*/)?"; // "**/" matches zero or more directories
            i += 2;
          } else {
            out += ".*"; // trailing "/**" matches everything inside
            i += 1;
          }
          continue;
        }
      }
      out += "[^/]*";
    } else if (c === "?") out += "[^/]";
    else if (c === "[") {
      const end = glob.indexOf("]", i + 2);
      if (end === -1) out += "\\[";
      else {
        const body = glob
          .slice(i + 1, end)
          .replace(/^!/, "^")
          .replace(/\\/g, "\\\\");
        out += `[${body}]`;
        i = end;
      }
    } else if (c === "\\" && i + 1 < glob.length) {
      out += (glob[i + 1] as string).replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      i++;
    } else out += c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  }
  return out;
}

export function parseRules(text: string): Rule[] {
  const rules: Rule[] = [];
  text.split(/\r?\n/).forEach((raw, idx) => {
    let p = raw.replace(/(?<!\\)\s+$/, "");
    if (!p || p.startsWith("#")) return;
    let negate = false;
    if (p.startsWith("!")) {
      negate = true;
      p = p.slice(1);
    } else if (p.startsWith("\\!") || p.startsWith("\\#")) p = p.slice(1);
    const dirOnly = p.endsWith("/");
    if (dirOnly) p = p.slice(0, -1);
    const anchored = p.includes("/");
    if (p.startsWith("/")) p = p.slice(1);
    const body = globToRegex(p);
    const re = new RegExp(`^${anchored ? "" : "(?:.*/)?"}${body}$`);
    rules.push({ line: idx + 1, text: raw.trim(), negate, dirOnly, re });
  });
  return rules;
}

/** The last rule matching this exact path (a directory when isDir), or undefined. */
function lastMatch(rules: Rule[], path: string, isDir: boolean): Rule | undefined {
  let hit: Rule | undefined;
  for (const r of rules) if ((!r.dirOnly || isDir) && r.re.test(path)) hit = r;
  return hit;
}

export interface PathCheck {
  path: string;
  ignored: boolean;
  rule: string;
}

export function checkPath(rules: Rule[], input: string): PathCheck {
  const isDir = input.endsWith("/");
  const path = input.replace(/^\.?\//, "").replace(/\/+$/, "");
  const parts = path.split("/");
  // A parent directory that is excluded hides everything under it, whatever later rules say.
  for (let i = 1; i < parts.length; i++) {
    const dir = parts.slice(0, i).join("/");
    const r = lastMatch(rules, dir, true);
    if (r && !r.negate)
      return { path: input, ignored: true, rule: `line ${r.line}: ${r.text} (excludes the parent directory ${dir}/)` };
  }
  const r = lastMatch(rules, path, isDir);
  if (!r) return { path: input, ignored: false, rule: "no rule matches" };
  return { path: input, ignored: !r.negate, rule: `line ${r.line}: ${r.text}` };
}
