export function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i] as number);
  return btoa(s);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function base64urlEncode(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Decodes base64url (and tolerates standard base64). Throws on invalid characters. */
export function base64urlDecode(s: string): Uint8Array {
  if (!/^[A-Za-z0-9\-_+/]*={0,2}$/.test(s)) throw new Error("Invalid base64url characters");
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const pad = b64.length % 4;
  if (pad === 1) throw new Error("Invalid base64url length");
  return base64ToBytes(b64 + (pad ? "=".repeat(4 - pad) : ""));
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function utf8Decode(bytes: Uint8Array, fatal = true): string {
  return new TextDecoder("utf-8", { fatal }).decode(bytes);
}
