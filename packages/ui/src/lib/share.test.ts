import { describe, expect, it } from "vitest";
import { decodeShare, encodeShare, hasShare } from "./share";

describe("share fragment", () => {
  it("round-trips input, including unicode and newlines", async () => {
    const input = { text: '{\n  "name": "Asha 😀 ₹"\n}', indent: "4", sortKeys: true };
    const frag = await encodeShare(input);
    expect(hasShare(`#${frag}`)).toBe(true);
    expect(await decodeShare(`#${frag}`)).toEqual(input);
  });
  it("compresses repetitive input", async () => {
    const text = JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ id: i, status: "active" })));
    expect((await encodeShare({ text })).length).toBeLessThan(text.length / 3);
  });
  it("ignores garbage", async () => {
    expect(await decodeShare("#s=notvalid")).toBeUndefined();
    expect(await decodeShare("#other")).toBeUndefined();
  });
});
