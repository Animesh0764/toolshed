import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool, { lint } from "./index";

const rules = (df: string) => lint(df).findings.map((f) => f.rule);

describe("dockerfile-linter", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { dockerfile: "  " }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("joins continuation lines and reports the starting line", () => {
    const f = lint(
      "FROM debian:12\nRUN apt-get update && \\\n    apt-get install -y \\\n    # a comment inside\n    curl\nUSER app",
    ).findings;
    expect(f.map((x) => [x.line, x.rule])).toEqual([
      [2, "apt-no-recommends"],
      [2, "apt-clean-lists"],
    ]);
  });

  it("accepts a clean apt install", () => {
    expect(
      rules(
        "FROM debian:12\nRUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*\nUSER 1000",
      ),
    ).toEqual([]);
  });

  it("understands stage names, digests, ARG images and scratch", () => {
    const df =
      "ARG BASE=alpine:3.20\nFROM $BASE AS base\nFROM base\nFROM golang@sha256:abc AS go\nFROM scratch\nCOPY --from=go /x /x";
    expect(rules(df)).not.toContain("pin-base-image");
    expect(rules(df)).not.toContain("non-root");
  });

  it("flags only earlier CMDs as ignored", () => {
    const f = lint('FROM alpine:3.20\nCMD ["a"]\nCMD ["b"]\nUSER 1').findings;
    expect(f.filter((x) => x.rule === "single-cmd").map((x) => x.line)).toEqual([2]);
  });

  it("checks USER in the final stage only", () => {
    expect(rules("FROM alpine:3.20 AS b\nUSER app\nFROM alpine:3.20")).toContain("non-root");
    expect(rules("FROM alpine:3.20\nUSER root")).toContain("non-root");
  });

  it("skips heredoc bodies", () => {
    expect(rules("FROM alpine:3.20\nRUN <<EOF\ncd /tmp\nsudo x\nEOF\nUSER 1")).toEqual([]);
  });

  it("knows FROM must come first, except ARG", () => {
    expect(rules("RUN echo hi\nFROM alpine:3.20")).toContain("from-first");
    expect(rules("ARG V=1\nFROM alpine:3.20\nUSER 1")).toEqual([]);
  });

  it("flags secrets, ports, relative WORKDIR and MAINTAINER", () => {
    const r = rules("FROM alpine:3.20\nARG GITHUB_TOKEN\nEXPOSE 99999\nWORKDIR app\nMAINTAINER me\nUSER 1");
    expect(r).toEqual(expect.arrayContaining(["no-secrets", "valid-port", "absolute-workdir", "maintainer-deprecated"]));
  });
});
