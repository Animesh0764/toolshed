export const SHARE_MAX_BYTES = 8 * 1024;
const RE = /(?:^#|&)s=([A-Za-z0-9+$-]+)/;

/**
 * Share state lives in the URL fragment (#s=…), which browsers never send to servers.
 * Format: lz-string compressToEncodedURIComponent(JSON {v:1, input}). lz-string loads only when needed.
 */
export async function encodeShare(input: unknown): Promise<string> {
  const { compressToEncodedURIComponent } = await import("lz-string");
  return `s=${compressToEncodedURIComponent(JSON.stringify({ v: 1, input }))}`;
}

export const hasShare = (hash: string) => RE.test(hash);

export async function decodeShare(hash: string): Promise<unknown | undefined> {
  const m = RE.exec(hash);
  if (!m?.[1]) return undefined;
  try {
    const { decompressFromEncodedURIComponent } = await import("lz-string");
    const parsed = JSON.parse(decompressFromEncodedURIComponent(m[1]) ?? "") as { v?: number; input?: unknown };
    return parsed.v === 1 ? parsed.input : undefined;
  } catch {
    return undefined;
  }
}
