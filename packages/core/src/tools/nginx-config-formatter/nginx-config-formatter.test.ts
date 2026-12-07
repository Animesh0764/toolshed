import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { formatted: string; warnings: string[]; servers: { listen: string }[] };
const run = (config: string, extra: Record<string, unknown> = {}) => runTool(tool, { config, ...extra }, createFixedContext());
const out = async (config: string, extra: Record<string, unknown> = {}) => {
  const r = await run(config, extra);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const errorOf = async (config: string) => {
  const r = await run(config);
  if (r.ok) throw new Error("expected an error");
  return r.error;
};

describe("nginx-config-formatter", () => {
  it("rejects empty input with a hint", async () => {
    expect((await errorOf("  ")).hint).toBeTruthy();
  });

  it("syntax errors with line numbers", async () => {
    expect(await errorOf("server {\n  listen 80\n  root /srv;\n}")).toMatchObject({
      line: 2,
      message: expect.stringMatching(/Missing ";" at the end of line 2/),
    });
    expect(await errorOf("server {\n  listen 80;\n")).toMatchObject({
      line: 1,
      message: expect.stringMatching(/Unclosed "server"/),
    });
    expect(await errorOf("server {\n}\n}")).toMatchObject({ line: 3 });
    expect(await errorOf('server {\n  return 200 "hi;\n}')).toMatchObject({
      line: 2,
      message: expect.stringMatching(/Unterminated/),
    });
    expect(await errorOf("events {\n  worker_connections 1024\n}")).toMatchObject({ line: 2 });
  });

  it("multi-line directives stay valid; quotes, variables and comments are kept", async () => {
    const o = await out(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: nginx ${var} syntax, not a JS template
      "log_format main '$remote_addr - $remote_user [$time_local] '\n    '\"$request\" $status';\n# trailing\nset $x \"${host}{a}\";  # note\n\n\n\nroot /srv;",
    );
    expect(o.formatted).toBe(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: nginx ${var} syntax, not a JS template
      "log_format main '$remote_addr - $remote_user [$time_local] ' '\"$request\" $status';\n# trailing\nset $x \"${host}{a}\"; # note\n\nroot /srv;\n",
    );
  });

  it("formatting is idempotent, and minify round-trips without comments", async () => {
    const src =
      "http { # top\n upstream app { server 127.0.0.1:3000; keepalive 8; }\n server { listen 80; location / { proxy_pass http://app; } }\n}";
    const a = await out(src);
    expect((await out(a.formatted)).formatted).toBe(a.formatted);
    const m = await out(src, { mode: "minify" });
    expect(m.formatted).toBe(
      "http{upstream app{server 127.0.0.1:3000;keepalive 8;}server{listen 80;location /{proxy_pass http://app;}}}",
    );
    expect((await out(m.formatted)).formatted).toBe(a.formatted.replace(/\n\s*# top/, ""));
  });

  it("lint rules", async () => {
    const o = await out(`server_tokens on;
server {
  ssl_protocols TLSv1 TLSv1.2;
  listen 443 ssl http2;
  root /a;
  root /b;
  autoindex on;
  location ~ \\.php$ { proxy_pass http://php/index.php; }
  location / { if ($x) { proxy_pass http://a; } }
}`);
    expect(o.warnings.map((w) => w.match(/^Line (\d+)/)?.[1])).toEqual(["1", "3", "4", "7", "8", "9", "6"]);
  });

  it("alias with matching slashes and add_header that repeats everything are fine", async () => {
    const o = await out(
      "add_header X-A 1;\nserver { location /s/ { alias /srv/s/; } location /x { add_header X-A 1; add_header X-B 2; } }",
    );
    expect(o.warnings).toEqual([]);
  });

  it("lists servers", async () => {
    const o = await out("http { server { server_name a; } server { listen 443 ssl; listen [::]:443 ssl; } }");
    expect(o.servers.map((s) => s.listen)).toEqual(["80 (default)", "443 ssl, [::]:443 ssl"]);
  });
});
