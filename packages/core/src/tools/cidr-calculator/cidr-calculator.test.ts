import { BlockList } from "node:net";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { fmt, parseV6, rangeToCidrs } from "./ip";

type Out = Record<string, unknown> & {
  usableHosts: string;
  firstUsable: string | null;
  lastUsable: string | null;
  type: string;
  contains: { inside: boolean } | null;
  warnings: string[];
  network: string;
};
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("cidr-calculator", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ cidr: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("IPv6 formatting matches the WHATWG URL serializer (RFC 5952)", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: (1n << 128n) - 1n }), fc.integer({ min: 0, max: 8 }), (n0, zeros) => {
        // Bias towards zero runs so :: compression is exercised.
        const n = n0 & ~(((1n << BigInt(zeros * 16)) - 1n) << 32n);
        const ours = fmt({ v: 6, n });
        expect(new URL(`http://[${ours}]/`).hostname).toBe(`[${ours}]`);
        return parseV6(ours) === n;
      }),
      { numRuns: 500 },
    );
  });

  it("contains agrees with node:net BlockList", async () => {
    await fc.assert(
      fc.asyncProperty(fc.ipV4(), fc.integer({ min: 0, max: 32 }), fc.ipV4(), async (ip, p, probe) => {
        const o = await out({ cidr: `${ip}/${p}`, contains: probe });
        const bl = new BlockList();
        bl.addSubnet(o.network, p, "ipv4");
        return o.contains?.inside === bl.check(probe, "ipv4");
      }),
      { numRuns: 300 },
    );
  });

  it("range to CIDRs covers exactly the range", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 0xffffffffn }), fc.bigInt({ min: 0n, max: 0xffffffffn }), (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const blocks = rangeToCidrs(4, lo, hi);
        let cur = lo;
        for (const blk of blocks) {
          if (blk.network !== cur) return false;
          cur += 1n << BigInt(32 - blk.prefix);
        }
        return cur === hi + 1n && blocks.length <= 62;
      }),
      { numRuns: 300 },
    );
  });

  it("usable hosts: classic, /31, /32 and clouds", async () => {
    expect((await out({ cidr: "192.168.1.0/24" })).usableHosts).toBe("254");
    expect((await out({ cidr: "192.168.1.0/31" })).usableHosts).toBe("2");
    expect((await out({ cidr: "192.168.1.7" })).usableHosts).toBe("1");
    const aws = await out({ cidr: "10.0.0.0/24", cloud: "aws" });
    expect([aws.usableHosts, aws.firstUsable, aws.lastUsable]).toEqual(["251", "10.0.0.4", "10.0.0.254"]);
    const gcp = await out({ cidr: "10.0.0.0/24", cloud: "gcp" });
    expect([gcp.usableHosts, gcp.firstUsable, gcp.lastUsable]).toEqual(["252", "10.0.0.2", "10.0.0.253"]);
    expect((await out({ cidr: "10.0.0.0/30", cloud: "aws" })).warnings.join()).toMatch(/\/16 and \/28/);
  });

  it("netmask input, host bits, leading zeros", async () => {
    expect((await out({ cidr: "192.168.1.10 255.255.255.0" })).network).toBe("192.168.1.0");
    expect((await out({ cidr: "192.168.1.10/24" })).warnings.join()).toMatch(/Host bits are set/);
    expect((await out({ cidr: "010.0.0.1/8" })).warnings.join()).toMatch(/octal/);
    expect((await run({ cidr: "10.0.0.0 255.0.255.0" })).ok).toBe(false);
  });

  it("classification", async () => {
    expect((await out({ cidr: "100.64.0.0/10" })).type).toMatch(/carrier-grade/);
    expect((await out({ cidr: "8.8.8.0/24" })).type).toBe("public");
    expect((await out({ cidr: "fd00::/8" })).type).toMatch(/unique local/);
    expect((await out({ cidr: "10.0.0.0/7" })).type).toMatch(/^mixed/);
    expect((await out({ cidr: "::ffff:192.0.2.1/128" })).network).toBe("::ffff:c000:201");
  });

  it("rejects invalid input", async () => {
    for (const cidr of ["10.0.0.256/8", "10.0.0.0/33", "2001:db8::/129", "1::2::3", "10.0.0.0/8/9", "fe80::1 - 10.0.0.1"])
      expect((await run({ cidr })).ok, cidr).toBe(false);
  });
});
