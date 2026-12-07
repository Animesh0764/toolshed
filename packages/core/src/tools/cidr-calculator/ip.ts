import { ToolError } from "../../errors";

export interface Addr {
  v: 4 | 6;
  n: bigint;
}

export const BITS = { 4: 32, 6: 128 } as const;

export function parseV4(s: string, warn?: (w: string) => void): bigint {
  const parts = s.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255))
    throw new ToolError("invalid_ip", `"${s}" isn't a valid IPv4 address.`, {
      hint: "Use four numbers 0–255 separated by dots, such as 10.0.0.1.",
    });
  if (warn && parts.some((p) => p.length > 1 && p.startsWith("0")))
    warn(`"${s}" has a leading zero. Some tools (inet_aton, ping) read 010 as octal 8; it was read as decimal here.`);
  return parts.reduce((acc, p) => (acc << 8n) | BigInt(Number(p)), 0n);
}

export function parseV6(input: string): bigint {
  const s = input.replace(/%.*$/, "").replace(/^\[|\]$/g, "");
  let tail: bigint[] = [];
  let main = s;
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) {
    const n = parseV4(v4[1] as string);
    tail = [(n >> 16n) & 0xffffn, n & 0xffffn];
    main = s.slice(0, -(v4[1] as string).length);
    if (main.endsWith(":") && !main.endsWith("::")) main = main.slice(0, -1);
  }
  const bad = () =>
    new ToolError("invalid_ip", `"${input}" isn't a valid IPv6 address.`, {
      hint: "Use eight groups of hex digits separated by colons, with :: for one run of zeros, such as 2001:db8::1.",
    });
  if ((main.match(/::/g) ?? []).length > 1 || !/^[0-9a-f:]*$/i.test(main)) throw bad();
  const groupsNeeded = 8 - tail.length;
  let groups: string[];
  if (main.includes("::")) {
    const [l, r] = main.split("::") as [string, string];
    const left = l ? l.split(":") : [];
    const right = r ? r.split(":") : [];
    const fill = groupsNeeded - left.length - right.length;
    if (fill < 1) throw bad();
    groups = [...left, ...Array(fill).fill("0"), ...right];
  } else groups = main ? main.split(":") : [];
  if (groups.length !== groupsNeeded || groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) throw bad();
  return [...groups.map((g) => BigInt(`0x${g}`)), ...tail].reduce((acc, g) => (acc << 16n) | g, 0n);
}

export function parseAddr(s: string, warn?: (w: string) => void): Addr {
  return s.includes(":") ? { v: 6, n: parseV6(s) } : { v: 4, n: parseV4(s, warn) };
}

/** RFC 5952 canonical text form. */
export function fmt(a: Addr): string {
  if (a.v === 4) return [24n, 16n, 8n, 0n].map((sh) => String((a.n >> sh) & 0xffn)).join(".");
  const g = Array.from({ length: 8 }, (_, i) => Number((a.n >> BigInt(112 - i * 16)) & 0xffffn));
  let best = -1;
  let bestLen = 1;
  for (let i = 0; i < 8; ) {
    if (g[i] !== 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && g[j] === 0) j++;
    if (j - i > bestLen) {
      best = i;
      bestLen = j - i;
    }
    i = j;
  }
  const hex = g.map((x) => x.toString(16));
  if (best < 0) return hex.join(":");
  return `${hex.slice(0, best).join(":")}::${hex.slice(best + bestLen).join(":")}`;
}

export const mask = (v: 4 | 6, prefix: number) => {
  const bits = BigInt(BITS[v]);
  return ((1n << bits) - 1n) ^ ((1n << (bits - BigInt(prefix))) - 1n);
};

export interface Block {
  v: 4 | 6;
  network: bigint;
  prefix: number;
}
export const last = (b: Block) => b.network | (((1n << BigInt(BITS[b.v])) - 1n) ^ mask(b.v, b.prefix));
export const contains = (b: Block, a: Addr) => a.v === b.v && (a.n & mask(b.v, b.prefix)) === b.network;
export const blockStr = (b: Block) => `${fmt({ v: b.v, n: b.network })}/${b.prefix}`;

/** Smallest list of CIDR blocks that exactly covers [start, end]. */
export function rangeToCidrs(v: 4 | 6, start: bigint, end: bigint): Block[] {
  const out: Block[] = [];
  const bits = BITS[v];
  let cur = start;
  while (cur <= end) {
    let size = 0;
    while (size < bits && (cur & ((1n << BigInt(size + 1)) - 1n)) === 0n && cur + (1n << BigInt(size + 1)) - 1n <= end) size++;
    out.push({ v, network: cur, prefix: bits - size });
    cur += 1n << BigInt(size);
  }
  return out;
}

const SPECIAL: [string, string][] = [
  ["0.0.0.0/8", '"this network" (RFC 1122)'],
  ["10.0.0.0/8", "private (RFC 1918)"],
  ["100.64.0.0/10", "shared address space / carrier-grade NAT (RFC 6598)"],
  ["127.0.0.0/8", "loopback"],
  ["169.254.0.0/16", "link-local (RFC 3927); cloud metadata endpoints live here"],
  ["172.16.0.0/12", "private (RFC 1918)"],
  ["192.0.0.0/24", "IETF protocol assignments"],
  ["192.0.2.0/24", "documentation (TEST-NET-1, RFC 5737)"],
  ["192.168.0.0/16", "private (RFC 1918)"],
  ["198.18.0.0/15", "benchmarking (RFC 2544)"],
  ["198.51.100.0/24", "documentation (TEST-NET-2, RFC 5737)"],
  ["203.0.113.0/24", "documentation (TEST-NET-3, RFC 5737)"],
  ["224.0.0.0/4", "multicast"],
  ["240.0.0.0/4", "reserved (class E)"],
  ["::/128", "unspecified"],
  ["::1/128", "loopback"],
  ["::ffff:0:0/96", "IPv4-mapped"],
  ["64:ff9b::/96", "NAT64 (RFC 6052)"],
  ["2001:db8::/32", "documentation (RFC 3849)"],
  ["fc00::/7", "unique local (ULA, RFC 4193), the IPv6 equivalent of private ranges"],
  ["fe80::/10", "link-local"],
  ["ff00::/8", "multicast"],
  ["2000::/3", "global unicast"],
];

export function classify(b: Block): string {
  const lo = b.network;
  const hi = last(b);
  for (const [cidr, label] of SPECIAL) {
    const [ip, p] = cidr.split("/") as [string, string];
    const a = parseAddr(ip);
    if (a.v !== b.v) continue;
    const s: Block = { v: a.v, network: a.n, prefix: Number(p) };
    if (contains(s, { v: b.v, n: lo }) && contains(s, { v: b.v, n: hi })) return label;
    if (b.prefix < s.prefix && contains(b, a)) return `mixed: contains ${cidr} (${label.split(" (")[0]})`;
  }
  return b.v === 4 ? "public" : "other";
}
