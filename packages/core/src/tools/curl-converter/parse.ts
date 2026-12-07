import { ToolError } from "../../errors";

export interface CurlRequest {
  method: string;
  url: string;
  headers: [string, string][];
  /** Raw body as curl would send it (data flags joined with &). */
  body: string | null;
  bodyKind: "none" | "raw" | "json" | "form-urlencoded" | "multipart";
  form: { name: string; value: string; file: boolean }[];
  user: string | null;
  insecure: boolean;
  followRedirects: boolean;
  compressed: boolean;
  timeoutSec: number | null;
  warnings: string[];
}

const VALUE_FLAGS: Record<string, string> = {
  "-X": "request",
  "--request": "request",
  "-H": "header",
  "--header": "header",
  "-d": "data",
  "--data": "data",
  "--data-ascii": "data",
  "--data-raw": "data-raw",
  "--data-binary": "data-binary",
  "--data-urlencode": "data-urlencode",
  "--json": "json",
  "-F": "form",
  "--form": "form",
  "--form-string": "form-string",
  "-u": "user",
  "--user": "user",
  "-A": "user-agent",
  "--user-agent": "user-agent",
  "-e": "referer",
  "--referer": "referer",
  "-b": "cookie",
  "--cookie": "cookie",
  "--url": "url",
  "-m": "max-time",
  "--max-time": "max-time",
  "--connect-timeout": "ignore",
  "-o": "ignore",
  "--output": "ignore",
  "-w": "ignore",
  "--write-out": "ignore",
  "--retry": "ignore",
  "-x": "proxy",
  "--proxy": "proxy",
  "--cacert": "tls-file",
  "--cert": "tls-file",
  "--key": "tls-file",
  "--oauth2-bearer": "bearer",
};
const BOOL_FLAGS: Record<string, string> = {
  "-k": "insecure",
  "--insecure": "insecure",
  "-L": "location",
  "--location": "location",
  "--compressed": "compressed",
  "-G": "get",
  "--get": "get",
  "-I": "head",
  "--head": "head",
  "-s": "ignore",
  "--silent": "ignore",
  "-S": "ignore",
  "--show-error": "ignore",
  "-v": "ignore",
  "--verbose": "ignore",
  "-i": "ignore",
  "--include": "ignore",
  "-f": "ignore",
  "--fail": "ignore",
  "-N": "ignore",
  "--no-buffer": "ignore",
  "--http1.1": "ignore",
  "--http2": "ignore",
};

/** curl's --data-urlencode encoding: unreserved characters kept, space as +, lowercase hex. */
function curlEncode(s: string): string {
  return Array.from(new TextEncoder().encode(s), (b) => {
    const c = String.fromCharCode(b);
    if (/[A-Za-z0-9\-._~]/.test(c)) return c;
    if (c === " ") return "+";
    return `%${b.toString(16).padStart(2, "0")}`;
  }).join("");
}

export function parseCurl(words: string[]): CurlRequest {
  let i = 0;
  while (i < words.length && words[i] !== "curl") i++;
  if (i === words.length)
    throw new ToolError("not_curl", "No curl command found.", {
      hint: "Paste a command that starts with curl, such as one copied from browser devtools (Copy as cURL).",
    });
  i++;
  const r: CurlRequest = {
    method: "",
    url: "",
    headers: [],
    body: null,
    bodyKind: "none",
    form: [],
    user: null,
    insecure: false,
    followRedirects: false,
    compressed: false,
    timeoutSec: null,
    warnings: [],
  };
  const data: string[] = [];
  let get = false;
  let head = false;
  let json = false;
  let explicitMethod = "";
  for (; i < words.length; i++) {
    let w = words[i] as string;
    let inline: string | undefined;
    if (w.startsWith("--") && w.includes("=")) {
      inline = w.slice(w.indexOf("=") + 1);
      w = w.slice(0, w.indexOf("="));
    } else if (/^-[A-Za-z]./.test(w) && VALUE_FLAGS[w.slice(0, 2)]) {
      inline = w.slice(2);
      w = w.slice(0, 2);
    } else if (/^-[A-Za-z]{2,}$/.test(w) && [...w.slice(1)].every((c) => BOOL_FLAGS[`-${c}`])) {
      for (const c of w.slice(1)) words.splice(i + 1, 0, `-${c}`);
      continue;
    }
    const vf = VALUE_FLAGS[w];
    const bf = BOOL_FLAGS[w];
    if (vf) {
      const v = inline ?? (words[++i] as string | undefined) ?? "";
      switch (vf) {
        case "request":
          explicitMethod = v.toUpperCase();
          break;
        case "header": {
          const c = v.indexOf(":");
          if (c > 0) r.headers.push([v.slice(0, c).trim(), v.slice(c + 1).trim()]);
          break;
        }
        case "data":
        case "data-binary":
          if (v.startsWith("@"))
            r.warnings.push(`${w} ${v} reads the body from a file; replace the placeholder with the file's contents.`);
          data.push(vf === "data" ? v.replace(/[\r\n]/g, "") : v);
          break;
        case "data-raw":
          data.push(v);
          break;
        case "data-urlencode": {
          const eq = v.indexOf("=");
          data.push(eq > 0 ? `${v.slice(0, eq)}=${curlEncode(v.slice(eq + 1))}` : curlEncode(v.replace(/^=/, "")));
          break;
        }
        case "json":
          json = true;
          data.push(v);
          break;
        case "form":
        case "form-string": {
          const eq = v.indexOf("=");
          const value = v.slice(eq + 1);
          r.form.push({
            name: v.slice(0, eq),
            value: vf === "form" && value.startsWith("@") ? (value.slice(1).split(";")[0] as string) : value,
            file: vf === "form" && value.startsWith("@"),
          });
          break;
        }
        case "user":
          r.user = v;
          break;
        case "bearer":
          r.headers.push(["Authorization", `Bearer ${v}`]);
          break;
        case "user-agent":
          r.headers.push(["User-Agent", v]);
          break;
        case "referer":
          r.headers.push(["Referer", v]);
          break;
        case "cookie":
          if (v.includes("=")) r.headers.push(["Cookie", v]);
          else r.warnings.push(`-b ${v} reads cookies from a file, which isn't converted.`);
          break;
        case "url":
          r.url = v;
          break;
        case "max-time":
          r.timeoutSec = Number(v) || null;
          break;
        case "proxy":
          r.warnings.push("The proxy setting isn't converted; configure it in your HTTP client or with HTTPS_PROXY.");
          break;
        case "tls-file":
          r.warnings.push(`${w} (client certificates / custom CA) isn't converted; configure TLS in your HTTP client.`);
          break;
      }
    } else if (bf) {
      if (bf === "insecure") r.insecure = true;
      else if (bf === "location") r.followRedirects = true;
      else if (bf === "compressed") r.compressed = true;
      else if (bf === "get") get = true;
      else if (bf === "head") head = true;
    } else if (w.startsWith("-") && w !== "-") {
      r.warnings.push(`${w} isn't converted.`);
    } else if (!r.url) r.url = w;
  }
  if (!r.url)
    throw new ToolError("no_url", "The curl command has no URL.", {
      hint: "Add the URL, for example curl https://api.example.com/v1/items.",
    });
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(r.url)) r.url = `http://${r.url}`;

  if (get && data.length) {
    r.url += (r.url.includes("?") ? "&" : "?") + data.join("&");
  } else if (data.length) {
    r.body = data.join("&");
    const ct = r.headers.find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
    if (json) {
      if (!ct) r.headers.push(["Content-Type", "application/json"]);
      if (!r.headers.some(([k]) => k.toLowerCase() === "accept")) r.headers.push(["Accept", "application/json"]);
      r.bodyKind = "json";
    } else if (/json/i.test(ct)) r.bodyKind = "json";
    else if (!ct || /x-www-form-urlencoded/i.test(ct)) {
      r.bodyKind = "form-urlencoded";
      if (!ct) r.headers.push(["Content-Type", "application/x-www-form-urlencoded"]);
    } else r.bodyKind = "raw";
  }
  if (r.form.length) {
    r.bodyKind = "multipart";
    r.headers = r.headers.filter(([k]) => k.toLowerCase() !== "content-type");
  }
  r.method = explicitMethod || (head ? "HEAD" : r.body !== null || r.form.length ? "POST" : "GET");
  if (r.bodyKind === "json" && r.body) {
    try {
      JSON.parse(r.body);
    } catch {
      r.warnings.push("The body is sent as JSON but isn't valid JSON.");
    }
  }
  if (r.insecure)
    r.warnings.push("-k disables TLS certificate checks. The converted code keeps that only where noted; don't ship it.");
  return r;
}
