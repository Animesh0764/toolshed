import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { shellWords, shQuote } from "./shell";

describe("shellWords", () => {
  it("inverts shQuote for any words", () => {
    fc.assert(
      fc.property(fc.array(fc.string({ minLength: 1 }), { minLength: 1, maxLength: 5 }), (words) => {
        expect(shellWords(words.map(shQuote).join(" "))).toEqual([words]);
        return true;
      }),
      { numRuns: 500 },
    );
  });

  it("handles quotes, escapes, continuations and separators", () => {
    expect(shellWords(`docker run \\\n  -e "A=1 2" -e B='x y' --name=api\\ v1 img && echo "a\\"b" # comment`)).toEqual([
      ["docker", "run", "-e", "A=1 2", "-e", "B=x y", "--name=api v1", "img"],
      ["echo", 'a"b'],
    ]);
  });
});
