import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { DEMO_KEYS, VECTORS } from "./vectors";

type K = { type: string; bits: number; sha256: string; md5: string; comment: string; host: string; warnings: string[] };
const run = (keys: string) => runTool(tool, { keys }, createFixedContext());
const keys = async (input: string) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return (r.output as { keys: K[] }).keys;
};

describe("ssh-key-fingerprint", () => {
  it("rejects empty input, private keys and non-keys with a hint", async () => {
    for (const k of ["", "-----BEGIN OPENSSH PRIVATE KEY-----\nb3Bl\n-----END OPENSSH PRIVATE KEY-----", "hello world"]) {
      const r = await run(k);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  for (const v of VECTORS)
    it(`matches ssh-keygen for ${v.name}`, async () => {
      const [k] = await keys(v.key);
      expect(k).toMatchObject({ bits: v.bits, sha256: v.sha256, md5: v.md5 });
    });

  it("reads known_hosts lines and shows the host", async () => {
    const [k] = await keys(`github.com,140.82.112.3 ${DEMO_KEYS.ed25519.split(" ").slice(0, 2).join(" ")}`);
    expect(k?.host).toBe("github.com,140.82.112.3");
  });

  it("reads RFC 4716 blocks", async () => {
    const body = DEMO_KEYS.ed25519.split(" ")[1] as string;
    const block = `---- BEGIN SSH2 PUBLIC KEY ----\nComment: "asha@laptop"\n${body.slice(0, 40)}\n${body.slice(40)}\n---- END SSH2 PUBLIC KEY ----`;
    const [k] = await keys(block);
    expect(k).toMatchObject({ comment: "asha@laptop", sha256: VECTORS[0]?.sha256 });
  });

  it("flags a type label that doesn't match the key data", async () => {
    const [k] = await keys(DEMO_KEYS.ed25519.replace("ssh-ed25519", "ssh-rsa"));
    expect(k?.type).toBe("ssh-ed25519");
    expect(k?.warnings.join()).toMatch(/edited or mixed up/);
  });
});
