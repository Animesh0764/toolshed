import { ToolError } from "../errors";
import { base64ToBytes, bytesToBase64, bytesToHex } from "./base64url";

export const HASH_ALGOS = ["md5", "sha1", "sha224", "sha256", "sha384", "sha512", "sha3-256", "sha3-512", "keccak-256"] as const;
export type HashAlgo = (typeof HASH_ALGOS)[number];

export const HASH_LABELS: Record<HashAlgo, string> = {
  md5: "MD5",
  sha1: "SHA-1",
  sha224: "SHA-224",
  sha256: "SHA-256",
  sha384: "SHA-384",
  sha512: "SHA-512",
  "sha3-256": "SHA3-256",
  "sha3-512": "SHA3-512",
  "keccak-256": "Keccak-256",
};

export const WEAK: HashAlgo[] = ["md5", "sha1"];

type CHash = ((msg: Uint8Array) => Uint8Array) & { outputLen: number; blockLen: number; create: () => unknown };

/** Hash functions from @noble/hashes, loaded on first use (keeps them out of every page's initial JS). */
export async function hashFns(): Promise<Record<HashAlgo, CHash>> {
  const [legacy, sha2, sha3] = await Promise.all([
    import("@noble/hashes/legacy.js"),
    import("@noble/hashes/sha2.js"),
    import("@noble/hashes/sha3.js"),
  ]);
  return {
    md5: legacy.md5 as unknown as CHash,
    sha1: legacy.sha1 as unknown as CHash,
    sha224: sha2.sha224 as unknown as CHash,
    sha256: sha2.sha256 as unknown as CHash,
    sha384: sha2.sha384 as unknown as CHash,
    sha512: sha2.sha512 as unknown as CHash,
    "sha3-256": sha3.sha3_256 as unknown as CHash,
    "sha3-512": sha3.sha3_512 as unknown as CHash,
    "keccak-256": sha3.keccak_256 as unknown as CHash,
  };
}

export async function hmacBytes(algo: HashAlgo, key: Uint8Array, msg: Uint8Array): Promise<Uint8Array> {
  const [{ hmac }, fns] = await Promise.all([import("@noble/hashes/hmac.js"), hashFns()]);
  return (hmac as unknown as (h: CHash, k: Uint8Array, m: Uint8Array) => Uint8Array)(fns[algo], key, msg);
}

export type ByteEncoding = "utf8" | "hex" | "base64";

/** Text → bytes in the given encoding; `what` names the field in errors (never its value). */
export function toBytes(text: string, encoding: ByteEncoding, what: string): Uint8Array {
  if (encoding === "utf8") return new TextEncoder().encode(text);
  const s = text.replace(/\s+/g, "");
  if (encoding === "hex") {
    const h = s.replace(/^0x/i, "");
    if (!/^(?:[0-9a-fA-F]{2})*$/.test(h))
      throw new ToolError("invalid_hex", `The ${what} isn't valid hex.`, {
        hint: "Hex needs an even number of 0–9 / a–f digits.",
      });
    return Uint8Array.from(h.match(/../g) ?? [], (b) => Number.parseInt(b, 16));
  }
  const b = s.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]*$/.test(b) || b.length % 4 === 1)
    throw new ToolError("invalid_base64", `The ${what} isn't valid base64.`, {
      hint: "Check for stray characters or truncation.",
    });
  return base64ToBytes(b.padEnd(Math.ceil(b.length / 4) * 4, "="));
}

export const fromBytes = (bytes: Uint8Array, enc: "hex" | "base64") => (enc === "hex" ? bytesToHex(bytes) : bytesToBase64(bytes));

/** Normalize a pasted digest for comparison: hex lowercase, base64(url) to standard, prefixes like "sha256=" removed. */
export function normalizeDigest(s: string): string {
  // "sha256=…", "SHA3-256: …", SRI "sha384-…", "md5:…"
  const t = s.trim().replace(/^(?:sha3-\d+|sha-?\d+|md5|keccak-?256)\s*[-=:]\s*(?=\S{16,})/i, "");
  return /^[0-9a-fA-F]+$/.test(t) ? t.toLowerCase() : t.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
}
