/** A small XML tokenizer and pretty-printer that keeps text, attributes, comments and CDATA exactly as written. */

export type Token =
  | { kind: "open"; raw: string; name: string }
  | { kind: "close"; raw: string; name: string }
  | { kind: "self"; raw: string }
  | { kind: "text"; raw: string }
  | { kind: "other"; raw: string }; // comment, CDATA, processing instruction, doctype

export function tokenize(xml: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < xml.length) {
    if (xml[i] !== "<") {
      const j = xml.indexOf("<", i);
      out.push({ kind: "text", raw: xml.slice(i, j === -1 ? xml.length : j) });
      i = j === -1 ? xml.length : j;
      continue;
    }
    const end = (marker: string, from: number) => {
      const k = xml.indexOf(marker, from);
      return k === -1 ? xml.length : k + marker.length;
    };
    let j: number;
    if (xml.startsWith("<!--", i)) j = end("-->", i + 4);
    else if (xml.startsWith("<![CDATA[", i)) j = end("]]>", i + 9);
    else if (xml.startsWith("<?", i)) j = end("?>", i + 2);
    else if (xml.startsWith("<!", i)) {
      // DOCTYPE, possibly with an internal subset in [ ].
      let depth = 0;
      j = i;
      for (; j < xml.length; j++) {
        if (xml[j] === "[") depth++;
        else if (xml[j] === "]") depth--;
        else if (xml[j] === ">" && depth <= 0) break;
      }
      j++;
    } else {
      // A tag: find the closing > outside quoted attribute values.
      let q = "";
      j = i + 1;
      for (; j < xml.length; j++) {
        const c = xml[j];
        if (q) {
          if (c === q) q = "";
        } else if (c === '"' || c === "'") q = c;
        else if (c === ">") break;
      }
      j++;
    }
    const raw = xml.slice(i, j);
    if (raw.startsWith("<!--") || raw.startsWith("<!") || raw.startsWith("<?")) out.push({ kind: "other", raw });
    else if (raw.startsWith("</")) out.push({ kind: "close", raw, name: raw.slice(2, -1).trim() });
    else if (raw.endsWith("/>")) out.push({ kind: "self", raw });
    else out.push({ kind: "open", raw, name: /^<([^\s/>]+)/.exec(raw)?.[1] ?? "" });
    i = j;
  }
  return out;
}

/** Collapse whitespace between attributes: <a   x="1"\n  y="2"> → <a x="1" y="2">. Quoted values are untouched. */
function tidyTag(raw: string): string {
  let out = "";
  let q = "";
  for (const c of raw) {
    if (q) {
      out += c;
      if (c === q) q = "";
    } else if (c === '"' || c === "'") {
      q = c;
      out += c;
    } else if (/\s/.test(c)) {
      if (!out.endsWith(" ")) out += " ";
    } else out += c;
  }
  return out.replace(/\s+(\/?>)$/, "$1");
}

export function pretty(xml: string, indent: string): string {
  const t = tokenize(xml);
  const lines: string[] = [];
  let depth = 0;
  const pad = () => indent.repeat(depth);
  for (let i = 0; i < t.length; i++) {
    const tok = t[i] as Token;
    if (tok.kind === "text") {
      const s = tok.raw.trim();
      if (s) lines.push(pad() + s);
      continue;
    }
    if (tok.kind === "open") {
      // <a>text</a> stays on one line when the element holds only text.
      const next = t[i + 1];
      const after = t[i + 2];
      if (next?.kind === "text" && after?.kind === "close" && after.name === tok.name && !next.raw.includes("\n")) {
        lines.push(`${pad()}${tidyTag(tok.raw)}${next.raw.trim()}${after.raw}`);
        i += 2;
        continue;
      }
      if (next?.kind === "close" && next.name === tok.name) {
        lines.push(`${pad()}${tidyTag(tok.raw)}${next.raw}`);
        i += 1;
        continue;
      }
      lines.push(pad() + tidyTag(tok.raw));
      depth++;
      continue;
    }
    if (tok.kind === "close") {
      depth = Math.max(0, depth - 1);
      lines.push(pad() + tok.raw);
      continue;
    }
    lines.push(pad() + (tok.kind === "self" ? tidyTag(tok.raw) : tok.raw));
  }
  return lines.join("\n");
}

export function minify(xml: string, keepComments: boolean): string {
  return tokenize(xml)
    .filter((tok) => keepComments || !(tok.kind === "other" && tok.raw.startsWith("<!--")))
    .map((tok) =>
      tok.kind === "text"
        ? tok.raw.trim()
          ? tok.raw.replace(/\s+/g, " ").trim()
          : ""
        : tok.kind === "other"
          ? tok.raw
          : tidyTag(tok.raw),
    )
    .join("");
}
