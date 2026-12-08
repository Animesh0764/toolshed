import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { BITS, type Block, blockStr, classify, contains, fmt, last, mask, parseAddr, rangeToCidrs } from "./ip";

/** Addresses each cloud reserves in every subnet: [from the start, from the end]. */
const CLOUD: Record<string, { name: string; head: number; tail: number }> = {
  aws: { name: "AWS VPC", head: 4, tail: 1 },
  azure: { name: "Azure VNet", head: 4, tail: 1 },
  gcp: { name: "Google Cloud VPC", head: 2, tail: 2 },
};

const groupNum = (n: bigint) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");

function parseInput(raw: string, warn: (w: string) => void): { block: Block; ranges?: Block[]; hostBits: boolean } {
  const s = raw.trim();
  if (!s)
    throw new ToolError("empty_input", "Input is empty.", { hint: "Enter a CIDR block such as 10.0.0.0/16 or 2001:db8::/48." });
  const range = /^(\S+)\s*(?:-|–|to)\s*(\S+)$/.exec(s);
  if (range && !s.includes("/")) {
    const a = parseAddr(range[1] as string, warn);
    const b = parseAddr(range[2] as string, warn);
    if (a.v !== b.v) throw new ToolError("mixed_versions", "The range mixes IPv4 and IPv6.");
    const [lo, hi] = a.n <= b.n ? [a.n, b.n] : [b.n, a.n];
    const ranges = rangeToCidrs(a.v, lo, hi);
    // Summary block: the smallest single CIDR that contains the range.
    let p = BITS[a.v];
    while (p > 0 && (lo & mask(a.v, p)) !== (hi & mask(a.v, p))) p--;
    return { block: { v: a.v, network: lo & mask(a.v, p), prefix: p }, ranges, hostBits: false };
  }
  const netmaskForm = /^(\S+)\s+(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  let ip: string;
  let prefix: number | undefined;
  if (netmaskForm) {
    ip = netmaskForm[1] as string;
    const m = parseAddr(netmaskForm[2] as string);
    const bin = m.n.toString(2).padStart(32, "0");
    if (!/^1*0*$/.test(bin))
      throw new ToolError("invalid_mask", `${netmaskForm[2]} isn't a valid netmask (the 1 bits must be contiguous).`);
    prefix = bin.indexOf("0") === -1 ? 32 : bin.indexOf("0");
  } else {
    const [a, p, extra] = s.split("/");
    if (extra !== undefined)
      throw new ToolError("invalid_cidr", "Too many slashes.", { hint: "Use address/prefix, such as 10.0.0.0/16." });
    ip = a as string;
    if (p !== undefined) {
      if (!/^\d{1,3}$/.test(p))
        throw new ToolError("invalid_prefix", `"/${p}" isn't a prefix length.`, {
          hint: "The prefix is a number of bits: 0–32 for IPv4, 0–128 for IPv6.",
        });
      prefix = Number(p);
    }
  }
  const addr = parseAddr(ip, warn);
  if (prefix === undefined) prefix = BITS[addr.v];
  if (prefix > BITS[addr.v])
    throw new ToolError("invalid_prefix", `/${prefix} is too long for IPv${addr.v} (max /${BITS[addr.v]}).`);
  const network = addr.n & mask(addr.v, prefix);
  return { block: { v: addr.v, network, prefix }, hostBits: network !== addr.n };
}

export default defineTool({
  id: "cidr-calculator",
  name: "CIDR / Subnet Calculator",
  short: "IPv4 and IPv6 subnet math: ranges, masks, usable hosts (incl. AWS/Azure/GCP), splits.",
  category: "backend",
  keywords: [
    "cidr calculator",
    "subnet calculator",
    "ip range to cidr",
    "ipv6 subnet calculator",
    "aws vpc subnet calculator",
    "netmask calculator",
    "is ip in cidr",
  ],
  aliases: ["cidr", "subnet", "ipcalc"],
  runtime: "pure",
  input: z.object({
    cidr: z
      .string()
      .describe("CIDR, IP + netmask, or an IP range")
      .meta({ widget: "text", placeholder: "10.0.0.0/16 · 192.168.1.10 255.255.255.0 · 10.0.0.0 - 10.0.3.255" }),
    contains: z
      .string()
      .default("")
      .describe("Check whether this IP or CIDR is inside (optional)")
      .meta({ widget: "text", placeholder: "10.0.12.7" }),
    splitPrefix: z.number().int().min(0).max(128).default(0).describe("Split into subnets of this prefix (0 = don't split)"),
    cloud: z.enum(["none", "aws", "azure", "gcp"]).default("none").describe("Count usable hosts like this cloud does"),
  }),
  output: z.object({
    summary: z.string(),
    version: z.number(),
    network: z.string(),
    prefix: z.number(),
    netmask: z.string().nullable(),
    wildcard: z.string().nullable(),
    firstAddress: z.string(),
    lastAddress: z.string(),
    firstUsable: z.string().nullable(),
    lastUsable: z.string().nullable(),
    totalAddresses: z.string(),
    usableHosts: z.string(),
    type: z.string(),
    contains: z.object({ value: z.string(), inside: z.boolean() }).nullable(),
    cidrs: z.array(z.string()).describe("Exact CIDR list for an IP range input"),
    subnets: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "cidr",
  async run({ cidr, contains: probe, splitPrefix, cloud }) {
    const warnings: string[] = [];
    const warn = (w: string) => warnings.push(w);
    const { block, ranges, hostBits } = parseInput(cidr, warn);
    const { v, prefix } = block;
    const bits = BITS[v];
    const first = block.network;
    const lastN = last(block);
    const total = 1n << BigInt(bits - prefix);
    if (hostBits)
      warnings.push(
        `Host bits are set: ${cidr.trim().split(/[\s/]/)[0]} isn't the network address. The block is ${blockStr(block)}.`,
      );

    // Usable addresses
    let head = 0n;
    let tail = 0n;
    const c = cloud !== "none" ? CLOUD[cloud] : undefined;
    if (c && v === 4) {
      head = BigInt(c.head);
      tail = BigInt(c.tail);
      if (cloud === "aws" && (prefix < 16 || prefix > 28)) warnings.push("AWS subnets must be between /16 and /28.");
      if (cloud === "azure" && prefix > 29) warnings.push("Azure subnets can be at most /29.");
      if (cloud === "gcp" && prefix > 29) warnings.push("Google Cloud IPv4 subnets can be at most /29.");
    } else if (c && v === 6)
      warnings.push(`Cloud reservations are applied to IPv4 only; ${c.name} IPv6 subnets are /64 and handled differently.`);
    else if (v === 4 && prefix <= 30) {
      head = 1n;
      tail = 1n;
    }
    const usable = total > head + tail ? total - head - tail : 0n;
    if (v === 4 && !c && prefix === 31) warnings.push("/31: both addresses are usable on point-to-point links (RFC 3021).");
    const firstUsable = usable > 0n ? fmt({ v, n: first + head }) : null;
    const lastUsable = usable > 0n ? fmt({ v, n: lastN - tail }) : null;

    // contains check
    let containsOut: { value: string; inside: boolean } | null = null;
    if (probe.trim()) {
      const inner = parseInput(probe, () => {}).block;
      const inside = inner.v === v && inner.prefix >= prefix && contains(block, { v, n: inner.network });
      containsOut = { value: probe.trim(), inside };
    }

    // split
    const subnets: string[] = [];
    if (splitPrefix) {
      if (splitPrefix <= prefix || splitPrefix > bits)
        warnings.push(`Can't split /${prefix} into /${splitPrefix}: choose a prefix between /${prefix + 1} and /${bits}.`);
      else {
        const count = 1n << BigInt(splitPrefix - prefix);
        const step = 1n << BigInt(bits - splitPrefix);
        const shown = count > 256n ? 256n : count;
        for (let i = 0n; i < shown; i++) subnets.push(blockStr({ v, network: first + i * step, prefix: splitPrefix }));
        if (count > shown) warnings.push(`${groupNum(count)} subnets; the first 256 are listed.`);
      }
    }

    const type = classify(block);
    return {
      summary: ranges
        ? `${fmt({ v, n: ranges[0]?.network ?? first })} – ${fmt({ v, n: last(ranges[ranges.length - 1] as Block) })} = ${ranges.length} CIDR block${ranges.length === 1 ? "" : "s"}`
        : `${blockStr(block)} · ${groupNum(total)} addresses · ${groupNum(usable)} usable${c && v === 4 ? ` in ${c.name}` : ""} · ${type}`,
      version: v,
      network: fmt({ v, n: first }),
      prefix,
      netmask: v === 4 ? fmt({ v, n: mask(4, prefix) }) : null,
      wildcard: v === 4 ? fmt({ v, n: mask(4, prefix) ^ 0xffffffffn }) : null,
      firstAddress: fmt({ v, n: first }),
      lastAddress: fmt({ v, n: lastN }),
      firstUsable,
      lastUsable,
      totalAddresses: groupNum(total),
      usableHosts: groupNum(usable),
      type,
      contains: containsOut,
      cidrs: ranges ? ranges.map(blockStr) : [],
      subnets,
      warnings,
    };
  },
  examples: [
    {
      name: "AWS VPC subnet",
      input: { cidr: "10.0.16.0/20", contains: "10.0.31.200", splitPrefix: 22, cloud: "aws" },
      expect: {
        summary: "10.0.16.0/20 · 4,096 addresses · 4,091 usable in AWS VPC · private (RFC 1918)",
        version: 4,
        network: "10.0.16.0",
        prefix: 20,
        netmask: "255.255.240.0",
        wildcard: "0.0.15.255",
        firstAddress: "10.0.16.0",
        lastAddress: "10.0.31.255",
        firstUsable: "10.0.16.4",
        lastUsable: "10.0.31.254",
        totalAddresses: "4,096",
        usableHosts: "4,091",
        type: "private (RFC 1918)",
        contains: { value: "10.0.31.200", inside: true },
        cidrs: [],
        subnets: ["10.0.16.0/22", "10.0.20.0/22", "10.0.24.0/22", "10.0.28.0/22"],
        warnings: [],
      },
    },
    {
      name: "IP range to CIDR blocks",
      input: { cidr: "192.168.1.10 - 192.168.1.40" },
      expect: (o: unknown) =>
        JSON.stringify((o as { cidrs: string[] }).cidrs) ===
        JSON.stringify(["192.168.1.10/31", "192.168.1.12/30", "192.168.1.16/28", "192.168.1.32/29", "192.168.1.40/32"]),
    },
    {
      name: "IPv6 /48 split into /52s",
      input: { cidr: "2001:db8:abcd::/48", splitPrefix: 52 },
      expect: (o: unknown) => {
        const out = o as { totalAddresses: string; subnets: string[]; type: string; lastAddress: string };
        return (
          out.subnets.length === 16 &&
          out.subnets[1] === "2001:db8:abcd:1000::/52" &&
          out.type.startsWith("documentation") &&
          out.lastAddress === "2001:db8:abcd:ffff:ffff:ffff:ffff:ffff"
        );
      },
    },
  ],
  related: ["chmod-calculator", "number-base", "docker-run-to-compose", "env-converter"],
  references: [
    { label: "RFC 4632: Classless Inter-domain Routing (CIDR)", url: "https://www.rfc-editor.org/rfc/rfc4632" },
    { label: "RFC 6890: Special-Purpose IP Address Registries", url: "https://www.rfc-editor.org/rfc/rfc6890" },
    { label: "RFC 5952: IPv6 address text representation", url: "https://www.rfc-editor.org/rfc/rfc5952" },
    {
      label: "AWS: Subnet CIDR blocks (reserved addresses)",
      url: "https://docs.aws.amazon.com/vpc/latest/userguide/subnet-sizing.html",
    },
    {
      label: "Azure: Virtual network FAQ (reserved addresses)",
      url: "https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-faq",
    },
    {
      label: "Google Cloud: Reserved IP addresses in subnets",
      url: "https://cloud.google.com/vpc/docs/subnets#reserved_ip_addresses_in_every_subnet",
    },
  ],
  seo: {
    title: "CIDR & Subnet Calculator - IPv4, IPv6, AWS, Azure, GCP",
    description:
      "Calculate network, netmask, broadcast and usable hosts for IPv4 or IPv6 CIDRs, with AWS, Azure and GCP reserved addresses, subnet splits and range to CIDR.",
    intro:
      "Enter a CIDR block, an IP with a netmask, or an address range. You get the network and broadcast addresses, the usable host range for plain networks or your cloud provider, subnets, and whether an IP is inside.",
    body: `## What this tool does

A CIDR block like \`10.0.16.0/20\` is a network address plus a prefix length: the first 20 bits are fixed and the remaining 12 bits number the hosts, so the block has 2^12 = 4,096 addresses from \`10.0.16.0\` to \`10.0.31.255\`. The calculator shows the network and last address, the netmask (\`255.255.240.0\`) and wildcard mask (\`0.0.15.255\`, used in Cisco ACLs and some firewalls), the usable host range and count, and what kind of address space it is: private (RFC 1918), carrier-grade NAT, loopback, link-local, documentation, multicast or public.

It accepts \`address/prefix\`, an address with a dotted netmask (\`192.168.1.10 255.255.255.0\`), a single IP, or a range such as \`10.0.0.0 - 10.0.3.255\`. When the address has host bits set (\`192.168.1.10/24\`), the tool tells you the real network is \`192.168.1.0/24\`.

## Usable hosts in the cloud

On a traditional IPv4 network, the first address identifies the network and the last is broadcast, so a /24 has 254 usable hosts. Cloud providers reserve more:

- **AWS VPC** and **Azure VNet** reserve the first four addresses and the last one: 251 usable in a /24.
- **Google Cloud** reserves the network, the gateway, the second-to-last address and the broadcast: 252 usable in a /24.

Pick your provider to see the exact usable range and count, plus warnings when the prefix is outside what the provider allows (AWS subnets are /16 to /28).

## Splitting and ranges

Set a longer prefix to split the block into equal subnets: a /20 into four /22s, one per availability zone, for example. Paste a start and end address to get the minimal list of CIDR blocks that covers exactly that range, which is what firewall rules and security groups need.

## Contains check

Enter an IP or a smaller CIDR in **contains** to check whether it falls inside the block, which is handy when debugging security groups, \`allowed_ips\` and Kubernetes network policies.

## IPv6

IPv6 blocks work the same way with 128-bit arithmetic. Addresses are shown in the RFC 5952 canonical form (lowercase, longest run of zero groups compressed), and IPv4-mapped addresses like \`::ffff:192.0.2.1\` are accepted. IPv6 has no broadcast, so every address in the block is counted as usable.`,
    faq: [
      {
        q: "How many usable hosts are in a /24?",
        a: "256 addresses: 254 usable on a regular network (network and broadcast excluded), 251 in an AWS or Azure subnet, and 252 in Google Cloud.",
      },
      {
        q: "What is the difference between a netmask and a wildcard mask?",
        a: "A netmask has 1 bits for the network part (255.255.240.0 for /20). A wildcard mask is its inverse (0.0.15.255), with 1 bits for the parts that may vary; Cisco ACLs and OSPF use it.",
      },
      {
        q: "Why does AWS reserve 5 addresses per subnet?",
        a: "The network address, the VPC router (+1), the DNS server (+2), one reserved for future use (+3), and the broadcast address. They can't be assigned to instances.",
      },
      {
        q: "How do I convert an IP range to CIDR?",
        a: "Enter it as 'start - end'. The tool returns the smallest set of CIDR blocks that covers exactly that range; a range that doesn't align to a power of two needs several blocks.",
      },
    ],
  },
  since: "2026-12-05",
});
