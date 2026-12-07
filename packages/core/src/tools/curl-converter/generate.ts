import type { CurlRequest } from "./parse";

const q = (s: string) => JSON.stringify(s);

function jsonBody(r: CurlRequest): unknown | undefined {
  if (r.bodyKind !== "json" || r.body === null) return undefined;
  try {
    return JSON.parse(r.body);
  } catch {
    return undefined;
  }
}

function formPairs(r: CurlRequest): [string, string][] | undefined {
  if (r.bodyKind !== "form-urlencoded" || r.body === null) return undefined;
  // Only when it round-trips exactly: curl sends -d data as is, without encoding it.
  const pairs = [...new URLSearchParams(r.body)];
  return new URLSearchParams(pairs).toString() === r.body ? pairs : undefined;
}

/** JS object literal with 2-space indent at the given depth. */
function js(v: unknown, depth = 0): string {
  const pad = "  ".repeat(depth + 1);
  const end = "  ".repeat(depth);
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => pad + js(x, depth + 1)).join(",\n")},\n${end}]` : "[]";
  if (v && typeof v === "object") {
    const e = Object.entries(v);
    return e.length
      ? `{\n${e.map(([k, x]) => `${pad}${/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k)}: ${js(x, depth + 1)}`).join(",\n")},\n${end}}`
      : "{}";
  }
  return JSON.stringify(v);
}

/** Python literal (dict/list/True/False/None). */
function py(v: unknown, depth = 0): string {
  const pad = "    ".repeat(depth + 1);
  const end = "    ".repeat(depth);
  if (v === null) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => pad + py(x, depth + 1)).join(",\n")},\n${end}]` : "[]";
  if (typeof v === "object") {
    const e = Object.entries(v as Record<string, unknown>);
    return e.length ? `{\n${e.map(([k, x]) => `${pad}${q(k)}: ${py(x, depth + 1)}`).join(",\n")},\n${end}}` : "{}";
  }
  return JSON.stringify(v);
}

const headerObj = (r: CurlRequest, skipCT = false) =>
  Object.fromEntries(r.headers.filter(([k]) => !(skipCT && k.toLowerCase() === "content-type")).map(([k, v]) => [k, v]));

const basic = (user: string) => {
  const bytes = new TextEncoder().encode(user);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};

const userParts = (u: string): [string, string] => {
  const i = u.indexOf(":");
  return i < 0 ? [u, ""] : [u.slice(0, i), u.slice(i + 1)];
};

export function toFetch(r: CurlRequest): string {
  const lines: string[] = [];
  const opts: string[] = [];
  if (r.method !== "GET") opts.push(`method: ${q(r.method)}`);
  const headers = headerObj(r, r.bodyKind === "multipart");
  // Same header curl sends for -u user:pass.
  if (r.user) headers.Authorization = `Basic ${basic(r.user)}`;
  if (Object.keys(headers).length) opts.push(`headers: ${js(headers, 1)}`);
  const jb = jsonBody(r);
  const fp = formPairs(r);
  if (r.bodyKind === "multipart") {
    lines.push("const form = new FormData();");
    for (const f of r.form)
      lines.push(
        f.file
          ? `form.append(${q(f.name)}, await fileFor(${q(f.value)})); // a File or Blob (e.g. from an <input type="file">)`
          : `form.append(${q(f.name)}, ${q(f.value)});`,
      );
    lines.push("");
    opts.push("body: form");
  } else if (jb !== undefined) opts.push(`body: JSON.stringify(${js(jb, 1)})`);
  else if (fp) opts.push(`body: new URLSearchParams(${js(Object.fromEntries(fp), 1)})`);
  else if (r.body !== null) opts.push(`body: ${q(r.body)}`);
  if (r.timeoutSec) opts.push(`signal: AbortSignal.timeout(${r.timeoutSec * 1000})`);
  lines.push(`const res = await fetch(${q(r.url)}${opts.length ? `, {\n  ${opts.join(",\n  ")},\n}` : ""});`);
  lines.push(
    r.method === "HEAD"
      ? "console.log(res.status, [...res.headers]);"
      : /json/i.test(r.headers.find(([k]) => k.toLowerCase() === "accept")?.[1] ?? "")
        ? "const data = await res.json();"
        : "const text = await res.text();",
  );
  return lines.join("\n");
}

export function toAxios(r: CurlRequest): string {
  const lines = ['import axios from "axios";', ""];
  const cfg: string[] = [`method: ${q(r.method.toLowerCase())}`, `url: ${q(r.url)}`];
  const headers = headerObj(r, r.bodyKind === "multipart");
  if (Object.keys(headers).length) cfg.push(`headers: ${js(headers, 1)}`);
  if (r.user) {
    const [u, p] = userParts(r.user);
    cfg.push(`auth: { username: ${q(u)}, password: ${q(p)} }`);
  }
  const jb = jsonBody(r);
  const fp = formPairs(r);
  if (r.bodyKind === "multipart") {
    lines.push("const form = new FormData();");
    for (const f of r.form)
      lines.push(f.file ? `form.append(${q(f.name)}, fileBlob); // ${f.value}` : `form.append(${q(f.name)}, ${q(f.value)});`);
    lines.push("");
    cfg.push("data: form");
  } else if (jb !== undefined) cfg.push(`data: ${js(jb, 1)}`);
  else if (fp) cfg.push(`data: new URLSearchParams(${js(Object.fromEntries(fp), 1)})`);
  else if (r.body !== null) cfg.push(`data: ${q(r.body)}`);
  if (r.timeoutSec) cfg.push(`timeout: ${r.timeoutSec * 1000}`);
  if (!r.followRedirects) cfg.push("// curl doesn't follow redirects without -L\n  maxRedirects: 0");
  lines.push(`const res = await axios({\n  ${cfg.join(",\n  ")},\n});`);
  return lines.join("\n");
}

export function toPython(r: CurlRequest): string {
  const fn = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(r.method) ? r.method.toLowerCase() : null;
  const args: string[] = fn ? [q(r.url)] : [q(r.method), q(r.url)];
  const headers = headerObj(r, r.bodyKind === "multipart" || r.bodyKind === "json");
  if (Object.keys(headers).length) args.push(`headers=${py(headers, 1)}`);
  const jb = jsonBody(r);
  const fp = formPairs(r);
  if (r.bodyKind === "multipart") {
    const files = r.form.filter((f) => f.file);
    const data = r.form.filter((f) => !f.file);
    if (data.length) args.push(`data=${py(Object.fromEntries(data.map((f) => [f.name, f.value])), 1)}`);
    if (files.length) args.push(`files={${files.map((f) => `${q(f.name)}: open(${q(f.value)}, "rb")`).join(", ")}}`);
  } else if (jb !== undefined) args.push(`json=${py(jb, 1)}`);
  else if (fp) args.push(`data=${py(Object.fromEntries(fp), 1)}`);
  else if (r.body !== null) args.push(`data=${q(r.body)}`);
  if (r.user) {
    const [u, p] = userParts(r.user);
    args.push(`auth=(${q(u)}, ${q(p)})`);
  }
  if (r.insecure) args.push("# -k: don't ship this\n    verify=False");
  if (!r.followRedirects && r.method !== "HEAD") args.push("allow_redirects=False");
  args.push(`timeout=${r.timeoutSec ?? 30}`);
  return `import requests\n\nresponse = requests.${fn ?? "request"}(\n    ${args.join(",\n    ")},\n)\nprint(response.status_code, response.text)`;
}

/** gofmt alignment for key: value lines in a composite literal (comment lines start a new alignment block). */
function gofmtFields(opts: string[]): string {
  const lines = opts.flatMap((o) => o.split(/\n\t*/));
  const out: string[] = [];
  let block: string[] = [];
  const flush = () => {
    const w = Math.max(0, ...block.map((l) => l.indexOf(":")));
    for (const l of block)
      out.push(`\t\t${l.slice(0, l.indexOf(":") + 1).padEnd(w + 2)}${l.slice(l.indexOf(":") + 1).trimStart()},`);
    block = [];
  };
  for (const l of lines) {
    if (l.startsWith("//")) {
      flush();
      out.push(`\t\t${l}`);
    } else block.push(l);
  }
  flush();
  return out.join("\n");
}

export function toGo(r: CurlRequest): string {
  const imports = new Set(["fmt", "io", "net/http"]);
  const body: string[] = [];
  let reader = "nil";
  if (r.bodyKind === "multipart") {
    imports.add("bytes");
    imports.add("mime/multipart");
    body.push("\tvar buf bytes.Buffer", "\tw := multipart.NewWriter(&buf)");
    for (const f of r.form) {
      if (f.file) {
        imports.add("os");
        body.push(
          `\tfw, _ := w.CreateFormFile(${q(f.name)}, ${q(f.value.split("/").pop() ?? f.value)})`,
          `\tfile, err := os.ReadFile(${q(f.value)})`,
          "\tif err != nil {\n\t\tpanic(err)\n\t}",
          "\tfw.Write(file)",
        );
      } else body.push(`\tw.WriteField(${q(f.name)}, ${q(f.value)})`);
    }
    body.push("\tw.Close()");
    reader = "&buf";
  } else if (r.body !== null) {
    imports.add("strings");
    reader = `strings.NewReader(${q(r.body)})`;
  }
  body.push(`\treq, err := http.NewRequest(${q(r.method)}, ${q(r.url)}, ${reader})`, "\tif err != nil {\n\t\tpanic(err)\n\t}");
  for (const [k, v] of r.headers) body.push(`\treq.Header.Set(${q(k)}, ${q(v)})`);
  if (r.bodyKind === "multipart") body.push('\treq.Header.Set("Content-Type", w.FormDataContentType())');
  if (r.user) {
    const [u, p] = userParts(r.user);
    body.push(`\treq.SetBasicAuth(${q(u)}, ${q(p)})`);
  }
  const clientOpts: string[] = [];
  if (r.timeoutSec) {
    imports.add("time");
    clientOpts.push(`Timeout: ${r.timeoutSec} * time.Second`);
  }
  if (!r.followRedirects)
    clientOpts.push("CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }");
  if (r.insecure) {
    imports.add("crypto/tls");
    clientOpts.push(
      "// -k: don't ship this\n\t\tTransport: &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: true}}",
    );
  }
  body.push(clientOpts.length ? `\tclient := &http.Client{\n${gofmtFields(clientOpts)}\n\t}` : "\tclient := http.DefaultClient");
  body.push(
    "\tresp, err := client.Do(req)",
    "\tif err != nil {\n\t\tpanic(err)\n\t}",
    "\tdefer resp.Body.Close()",
    "\tb, _ := io.ReadAll(resp.Body)",
    "\tfmt.Println(resp.Status, string(b))",
  );
  const imp = [...imports].sort();
  return `package main\n\nimport (\n${imp.map((i) => `\t${q(i)}`).join("\n")}\n)\n\nfunc main() {\n${body.join("\n")}\n}`;
}

export function toHttp(r: CurlRequest): string {
  const u = new URL(r.url);
  const lines = [`${r.method} ${u.pathname}${u.search} HTTP/1.1`, `Host: ${u.host}`];
  for (const [k, v] of r.headers) lines.push(`${k}: ${v}`);
  if (r.user) lines.push(`Authorization: Basic ${basic(r.user)}`);
  if (r.body !== null) lines.push(`Content-Length: ${new TextEncoder().encode(r.body).length}`, "", r.body);
  else if (r.bodyKind === "multipart") lines.push("Content-Type: multipart/form-data; boundary=…", "", "(multipart body)");
  return lines.join("\n");
}
