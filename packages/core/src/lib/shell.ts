import { ToolError } from "../errors";

/**
 * Split a POSIX shell command line into words: single quotes, double quotes (with \" \\ \$ \` escapes),
 * backslash escapes, and backslash-newline continuations. No expansion: $VAR stays literal.
 * Returns one array per command when `;`, `&&` or `||` separate several.
 */
export function shellWords(input: string): string[][] {
  const commands: string[][] = [[]];
  let word: string | null = null;
  const push = () => {
    if (word !== null) (commands[commands.length - 1] as string[]).push(word);
    word = null;
  };
  const s = input.replace(/\r\n/g, "\n");
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (c === "'") {
      const end = s.indexOf("'", i + 1);
      if (end < 0)
        throw new ToolError("parse_error", "Unterminated single quote.", { hint: "Close the ' quote.", column: i + 1 });
      word = (word ?? "") + s.slice(i + 1, end);
      i = end;
    } else if (c === '"') {
      let j = i + 1;
      let buf = "";
      for (; j < s.length && s[j] !== '"'; j++) {
        if (s[j] === "\\" && s[j + 1] === "\n")
          j++; // line continuation: removed
        else if (s[j] === "\\" && j + 1 < s.length && '"\\$`'.includes(s[j + 1] as string)) {
          buf += s[j + 1];
          j++;
        } else buf += s[j];
      }
      if (j >= s.length)
        throw new ToolError("parse_error", "Unterminated double quote.", { hint: 'Close the " quote.', column: i + 1 });
      word = (word ?? "") + buf;
      i = j;
    } else if (c === "\\" && s[i + 1] === "\n") {
      i++; // line continuation outside quotes
    } else if (c === "\\" && i + 1 < s.length) {
      word = (word ?? "") + s[i + 1];
      i++;
    } else if (c === " " || c === "\t") {
      push();
    } else if (c === "\n" || c === ";" || (c === "&" && s[i + 1] === "&") || (c === "|" && s[i + 1] === "|")) {
      push();
      if (c === "&" || c === "|") i++;
      commands.push([]);
    } else if (c === "#" && word === null) {
      const nl = s.indexOf("\n", i);
      i = nl < 0 ? s.length : nl;
    } else word = (word ?? "") + c;
  }
  push();
  return commands.filter((c) => c.length);
}

/** POSIX shell single-quoting (only when needed). */
export function shQuote(v: string): string {
  if (/^[A-Za-z0-9_./:@%+,=-]+$/.test(v)) return v;
  return `'${v.replace(/'/g, "'\\''")}'`;
}
