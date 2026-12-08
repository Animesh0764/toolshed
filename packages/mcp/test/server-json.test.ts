// The MCP Registry rejects a publish unless server.json and the npm package agree (registry docs:
// "The name property in server.json must match the mcpName property in package.json").
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
const server = JSON.parse(readFileSync(join(dir, "server.json"), "utf8"));

describe("server.json (MCP Registry)", () => {
  it("matches package.json name, mcpName and version", () => {
    expect(server.name).toBe(pkg.mcpName);
    expect(server.version).toBe(pkg.version);
    expect(server.packages).toEqual([
      expect.objectContaining({ registryType: "npm", identifier: pkg.name, version: pkg.version }),
    ]);
  });
  it("keeps the description within the registry's 100-character limit", () => {
    expect(server.description.length).toBeLessThanOrEqual(100);
  });
});
