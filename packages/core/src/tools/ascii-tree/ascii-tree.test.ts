import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { tree: string; directories: number; files: number };
const out = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, input, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("ascii-tree", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { paths: "\n# only a comment\n" }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("handles Windows paths, ./ prefixes and duplicates", async () => {
    const o = await out({ paths: ".\\src\\a.ts\n./src/a.ts\nsrc/b.ts", root: "" });
    expect(o.tree).toBe("└── src/\n    ├── a.ts\n    └── b.ts");
    expect(o).toMatchObject({ directories: 1, files: 2 });
  });

  it("shows empty folders written with a trailing slash", async () => {
    const o = await out({ paths: "public/\nindex.html", root: "" });
    expect(o.tree).toBe("├── public/\n└── index.html");
  });

  it("keeps input order when sorting is off", async () => {
    const o = await out({ paths: "z.txt\na.txt", sort: false, root: "" });
    expect(o.tree).toBe("├── z.txt\n└── a.txt");
  });

  it("sorts naturally", async () => {
    const o = await out({ paths: "file10\nfile2\nfile1", root: "" });
    expect(o.tree).toBe("├── file1\n├── file2\n└── file10");
  });

  it("reads bulleted, tab-indented outlines", async () => {
    const o = await out({ paths: "- docs/\n\t- guide.md\n- README.md", style: "plain", root: "", trailingSlash: false });
    expect(o.tree).toBe("docs\n  guide.md\nREADME.md");
  });
});
