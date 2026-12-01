import { describe, expect, it } from "vitest";
import { escapeNonMathDollars } from "@/lib/markdown";

describe("escapeNonMathDollars", () => {
  it("keeps valid inline math", () => {
    expect(escapeNonMathDollars("복잡도는 $O(N)$입니다")).toBe("복잡도는 $O(N)$입니다");
    expect(escapeNonMathDollars("**$O(N)$**입니다, $N$개")).toBe("**$O(N)$**입니다, $N$개");
    expect(escapeNonMathDollars("$x^2 + 1$")).toBe("$x^2 + 1$");
  });

  it("escapes prices so they aren't read as one formula", () => {
    expect(escapeNonMathDollars("입력 $0.30, 출력 $2.50입니다.")).toBe("입력 \\$0.30, 출력 \\$2.50입니다.");
    expect(escapeNonMathDollars("$5 and $10")).toBe("\\$5 and \\$10");
  });

  it("does not treat $…$ followed by a digit as math", () => {
    expect(escapeNonMathDollars("from $5 to $10$20")).toBe("from \\$5 to \\$10\\$20");
  });

  it("leaves code and display math alone", () => {
    const md = "price `$5` and\n```sh\necho $HOME $PATH\n```\n$$\\sum_i i$$ costs $3";
    expect(escapeNonMathDollars(md)).toBe("price `$5` and\n```sh\necho $HOME $PATH\n```\n$$\\sum_i i$$ costs \\$3");
  });

  it("keeps already-escaped dollars and unfinished code fences (while streaming)", () => {
    expect(escapeNonMathDollars("\\$5")).toBe("\\$5");
    expect(escapeNonMathDollars("```js\nconst a = `$x`")).toBe("```js\nconst a = `$x`");
  });
});
