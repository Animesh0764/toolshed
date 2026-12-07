import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { goName } from "./emit";
import tool from "./index";

const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { result: string; warnings: string[] };
};

const hasGo = spawnSync("go", ["version"]).status === 0;

/** Write the structs plus a decoder for `sample` into a temp dir and run it with the Go toolchain. */
function goDecode(code: string, sample: string, target: string): string {
  const dir = mkdtempSync(join(tmpdir(), "json2go-"));
  const usesTime = code.startsWith('import "time"');
  const body = code.replace(/^import "time"\n\n/, "");
  const prog = `package main

import (
\t"bytes"
\t"encoding/json"
\t"fmt"
\t"os"${usesTime ? '\n\t"time"' : ""}
)

${body}
${usesTime ? "var _ time.Time\n" : ""}
func main() {
\tdec := json.NewDecoder(bytes.NewReader([]byte(${JSON.stringify(sample)})))
\tdec.DisallowUnknownFields()
\tvar v ${target}
\tif err := dec.Decode(&v); err != nil {
\t\tfmt.Println("decode error:", err)
\t\tos.Exit(1)
\t}
\tfmt.Println("ok")
}
`;
  writeFileSync(join(dir, "main.go"), prog);
  writeFileSync(join(dir, "types.go"), `package main\n\n${code}\n`);
  const unformatted = execFileSync("gofmt", ["-l", join(dir, "types.go")], { encoding: "utf8" }).trim();
  if (unformatted) return `not gofmt-clean:\n${execFileSync("gofmt", ["-d", join(dir, "types.go")], { encoding: "utf8" })}`;
  const r = spawnSync("go", ["run", join(dir, "main.go")], {
    encoding: "utf8",
    cwd: dir,
    env: { ...process.env, GOFLAGS: "-mod=mod", GO111MODULE: "off" },
  });
  return (r.stdout + r.stderr).trim();
}

describe("json-to-go-struct", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("Go initialisms and collisions", async () => {
    expect(["user_id", "apiURL", "http_status", "uuid", "ip-address", "2fa", "XMLHttpRequest"].map(goName)).toEqual([
      "UserID",
      "APIURL",
      "HTTPStatus",
      "UUID",
      "IPAddress",
      "F2fa",
      "XMLHTTPRequest",
    ]);
    const o = await out({ text: '{"user_id":1,"userId":2}' });
    expect(o.result).toContain("UserID2");
  });

  it.skipIf(!hasGo)("gofmt-clean and decodes the samples with unknown fields disallowed", { timeout: 120_000 }, async () => {
    const cases: [string, Record<string, unknown>, string][] = [
      [
        '{"event_id":"evt_1","created_at":"2026-12-10T09:30:00Z","order":{"id":9001,"total":499.5,"items":[{"sku":"A","qty":2}],"tags":[],"meta":null,"weird key":"x"}}',
        { timeType: true },
        "Root",
      ],
      ['[{"id":1,"m":null,"n":"a"},{"id":2,"m":{"x":1.5},"o":true},{"id":3,"mixed":"s"},{"id":4,"mixed":2}]', {}, "RootList"],
      ["[1, 2, 3]", {}, "Root"],
    ];
    for (const [sample, opts, target] of cases) {
      const o = await out({ text: sample, ...opts });
      expect(goDecode(o.result, sample, target), o.result).toBe("ok");
    }
  });
});
