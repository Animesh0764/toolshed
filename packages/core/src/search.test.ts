import { describe, expect, it } from "vitest";
import { meta } from "./meta";
import { createToolSearch } from "./search";

describe("tool search", () => {
  const search = createToolSearch(meta);
  it("every tool's id, first alias and full name find it first", () => {
    for (const m of meta) {
      for (const q of [m.id, m.aliases[0] ?? m.id, m.name]) expect(search(q)[0]?.id, `${q} → ${m.id}`).toBe(m.id);
    }
  });
  it("finds tools by keyword", () => {
    expect(search("stripe signature")[0]?.id).toBe("webhook-signature-verifier");
    expect(search("lakh").map((h) => h.id)).toContain("indian-number-format");
  });
});
