import { describe, expect, it } from "vitest";
import { createSseParser } from "@/lib/sse";

const line = (obj: object) => `data: ${JSON.stringify(obj)}\n\n`;

describe("createSseParser", () => {
  it("parses several events in one chunk", () => {
    const parser = createSseParser();
    const events = parser.push(line({ type: "content", content: "a" }) + line({ type: "done" }));
    expect(events).toEqual([{ type: "content", content: "a" }, { type: "done" }]);
  });

  it("buffers an event split across chunks at any point", () => {
    const full = line({ type: "content", content: "hello" });
    for (let cut = 1; cut < full.length; cut++) {
      const parser = createSseParser();
      const events = [...parser.push(full.slice(0, cut)), ...parser.push(full.slice(cut))];
      expect(events).toEqual([{ type: "content", content: "hello" }]);
    }
  });

  it("handles a multi-byte character split between network chunks", () => {
    const bytes = new TextEncoder().encode(line({ type: "content", content: "안녕" }));
    const decoder = new TextDecoder();
    const parser = createSseParser();
    const events = [
      ...parser.push(decoder.decode(bytes.slice(0, 30), { stream: true })),
      ...parser.push(decoder.decode(bytes.slice(30), { stream: true })),
    ];
    expect(events).toEqual([{ type: "content", content: "안녕" }]);
  });

  it("skips malformed and non-data lines without stopping", () => {
    const parser = createSseParser();
    const events = parser.push(`: comment\ndata: {broken\n\n` + line({ type: "error", error: "x" }));
    expect(events).toEqual([{ type: "error", error: "x" }]);
  });
});
