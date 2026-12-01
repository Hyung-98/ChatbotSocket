// Markdown preprocessing for model replies.

/** Fenced code blocks, inline code spans and $$display$$ math: left exactly as written. */
const PROTECTED = /(```[\s\S]*?(?:```|$)|`[^`\n]*`|\$\$[\s\S]*?\$\$)/g;

/**
 * Valid inline math by Pandoc's rule: no space just inside either $, and the closing $
 * is not followed by a digit. `$O(n)$`, `**$x$**입니다` match; `$5 and $10` does not.
 */
const INLINE_MATH = /(?<![\\$])\$(?=[^\s$])([^$\n]*?[^\s$\\])\$(?!\d)/g;

/**
 * remark-math treats any $…$ pair as math, so prices like "$0.30, 출력 $2.50" became a
 * formula. Escape every single "$" that isn't part of valid inline math, so it renders
 * as a literal dollar sign. Code and $$display$$ math are untouched.
 */
export function escapeNonMathDollars(markdown: string): string {
  return markdown
    .split(PROTECTED)
    .map((segment, i) => {
      if (i % 2 === 1) return segment; // a protected match from the split
      const math: string[] = [];
      const withPlaceholders = segment.replace(INLINE_MATH, (m) => `\u0000${math.push(m) - 1}\u0000`);
      return withPlaceholders
        .replace(/(?<!\\)\$/g, "\\$")
        .replace(/\u0000(\d+)\u0000/g, (_, n: string) => math[Number(n)]);
    })
    .join("");
}
