import type { StreamResponse } from "@/lib/types";

/**
 * Incremental parser for the `data: {...}\n\n` stream from /api/chat. Network chunks can
 * split a line anywhere (even inside a multi-byte character's JSON), so text is buffered
 * until a full line arrives. Malformed lines are skipped rather than ending the stream.
 */
export function createSseParser() {
  let buffer = "";
  return {
    /** Feeds decoded text; returns the events completed by it, in order. */
    push(text: string): StreamResponse[] {
      buffer += text;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      const events: StreamResponse[] = [];
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const json = line.slice(6).trim();
        if (!json) continue;
        try {
          events.push(JSON.parse(json));
        } catch {
          /* skip malformed */
        }
      }
      return events;
    },
  };
}
