import { ToolError } from "../errors";

export const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 4648 §6 base32. */
export function base32Encode(bytes: Uint8Array, padding = true): string {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  if (padding) while (out.length % 8) out += "=";
  return out;
}

/** Lenient decoder: ignores case, spaces, hyphens and padding (authenticator secrets are written many ways). */
export function base32Decode(text: string, what = "input", opts: { secret?: boolean } = {}): Uint8Array {
  const s = text.toUpperCase().replace(/[\s-]/g, "").replace(/=+$/, "");
  const bad = /[^A-Z2-7]/.exec(s);
  if (bad)
    // For secrets, don't quote the offending character: it's part of the secret.
    throw new ToolError(
      "invalid_base32",
      opts.secret
        ? `The ${what} contains a character that isn't base32 (at position ${bad.index + 1}).`
        : `"${bad[0]}" isn't a base32 character in the ${what}.`,
      {
        hint:
          bad[0] === "0" || bad[0] === "1" || bad[0] === "8"
            ? "Base32 has no 0, 1, 8 or 9; they are usually O, I, B or a typo."
            : "Base32 uses A–Z and 2–7.",
      },
    );
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const c of s) {
    value = (value << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}
