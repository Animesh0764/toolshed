import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { result: string; request: { method: string; url: string; body: string }; warnings: string[] };
const run = (command: string, target = "fetch") => runTool(tool, { command, target }, createFixedContext());
const out = async (command: string, target = "fetch") => {
  const r = await run(command, target);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
}
let seen: Seen[] = [];
let base = "";
const server = createServer((req: IncomingMessage, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const h: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers))
      if (
        !["host", "connection", "accept-encoding", "user-agent", "accept-language", "sec-fetch-mode", "content-length"].includes(
          k,
        )
      )
        h[k] = String(v);
    seen.push({ method: req.method ?? "", url: req.url ?? "", headers: h, body });
    res.setHeader("Content-Type", "application/json");
    res.end("{}");
  });
});
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const hasCurl = spawnSync("curl", ["--version"]).status === 0;
const hasGo = spawnSync("go", ["version"]).status === 0;

describe("curl-converter", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run("");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it.skipIf(!hasCurl)("generated fetch sends the same request as real curl", { timeout: 60_000 }, async () => {
    const cases = [
      `curl -s -X PUT '${base}/v1/items/7?x=1' -H 'Content-Type: application/json' -H 'X-Trace: abc' --data-raw '{"a":[1,2],"b":"é"}'`,
      `curl -s -d 'name=Asha Rao' -d 'tag=a&b' ${base}/form`,
      `curl -s -G --data-urlencode 'q=café & bar' -d page=2 ${base}/search`,
      `curl -s -u 'user:p@ss:word' -H 'Accept: application/json' ${base}/auth`,
      `curl -s --json '{"ok":true}' ${base}/json`,
    ];
    for (const cmd of cases) {
      seen = [];
      // Async: the echo server runs in this process, so the event loop must stay free while curl runs.
      await new Promise<void>((resolve) => spawn("bash", ["-c", `${cmd} --max-time 10`]).on("exit", () => resolve()));
      const viaCurl = seen[0];
      seen = [];
      const code = (await out(cmd)).result;
      await new Function(`return (async () => { ${code} })()`)();
      const viaFetch = seen[0];
      // curl adds its own Accept: */*; fetch adds Accept: */* too. Compare everything the user specified.
      expect({ ...viaFetch, headers: { ...viaFetch?.headers, accept: viaCurl?.headers.accept } }, cmd).toEqual(viaCurl);
    }
  });

  it.skipIf(!hasGo)("Go output is gofmt-clean and passes go vet", { timeout: 120_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "curl2go-"));
    for (const [i, cmd] of [
      "curl -X POST https://x.dev/a -H 'Content-Type: application/json' -d '{\"a\":\"`q`\"}' -k -m 5",
      "curl -F 'file=@/tmp/a b.txt' -F 'x=1' -u u:p https://x.dev/up",
      "curl -I https://x.dev/",
    ].entries()) {
      const code = (await out(cmd, "go")).result;
      const f = join(dir, `m${i}`, "main.go");
      spawnSync("mkdir", ["-p", join(dir, `m${i}`)]);
      writeFileSync(f, `${code}\n`);
      expect(spawnSync("gofmt", ["-l", f], { encoding: "utf8" }).stdout.trim(), code).toBe("");
      const vet = spawnSync("go", ["vet", f], {
        encoding: "utf8",
        cwd: join(dir, `m${i}`),
        env: { ...process.env, GO111MODULE: "off" },
      });
      expect(vet.status, vet.stderr).toBe(0);
    }
  });

  it("Python output compiles", async () => {
    const dir = mkdtempSync(join(tmpdir(), "curl2py-"));
    const code = (
      await out(`curl -k -X PATCH https://x.dev/a -H 'Content-Type: application/json' -d '{"n":null,"t":true,"l":[1]}'`, "python")
    ).result;
    writeFileSync(join(dir, "a.py"), code);
    expect(spawnSync("python3", ["-m", "py_compile", join(dir, "a.py")], { encoding: "utf8" }).status).toBe(0);
    expect(code).toContain('"n": None');
    expect(code).toContain("verify=False");
  });

  it("method inference, -G, HEAD, warnings", async () => {
    expect((await out("curl https://x.dev")).request.method).toBe("GET");
    expect((await out("curl -I https://x.dev")).request.method).toBe("HEAD");
    expect((await out("curl -G -d a=1 https://x.dev")).request.url).toBe("https://x.dev?a=1");
    expect((await out("curl x.dev/path")).request.url).toBe("http://x.dev/path");
    const w = (await out("curl -k --proxy http://p:1 --frob https://x.dev")).warnings.join("\n");
    expect(w).toMatch(/-k disables/);
    expect(w).toMatch(/proxy/);
    expect(w).toMatch(/--frob/);
  });

  it("errors: no curl, no URL", async () => {
    expect((await run("wget https://x.dev")).ok).toBe(false);
    expect((await run("curl -X POST")).ok).toBe(false);
  });
});
