import { describe, expect, it, vi } from "vitest";
import {
  classifyChatError,
  parseAttachments,
  sendWithRetry,
  toParts,
  trimHistory,
  historyCost,
} from "@/lib/chat";
import { MAX_TOTAL_SIZE } from "@/lib/attachments";

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64");
const png = (bytes = 8) => ({ mimeType: "image/png", fileName: "a.png", data: b64(Buffer.alloc(bytes, 1)), size: 1 });

describe("parseAttachments", () => {
  it("accepts nothing as an empty list", () => {
    expect(parseAttachments(undefined)).toEqual({ ok: true, value: [] });
    expect(parseAttachments(null)).toEqual({ ok: true, value: [] });
  });

  it("accepts valid images and text files, trimming names and measuring decoded size", () => {
    const result = parseAttachments([
      { mimeType: "image/png", fileName: "  pic.png ", data: b64("12345"), size: 999 },
      { mimeType: "text/plain", fileName: "note.txt", data: b64("hello"), size: 5 },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0]).toMatchObject({ fileName: "pic.png", size: 5 }); // not the client's 999
    expect(result.value[1]).toMatchObject({ mimeType: "text/plain", size: 5 });
  });

  it("rejects a non-array", () => {
    expect(parseAttachments("nope")).toEqual({ ok: false, error: "Invalid attachments" });
  });

  it("rejects more than 5 files", () => {
    const result = parseAttachments(Array.from({ length: 6 }, () => png()));
    expect(result).toEqual({ ok: false, error: "첨부 파일은 최대 5개까지 가능합니다." });
  });

  it("rejects types outside the allowlist", () => {
    const result = parseAttachments([{ mimeType: "application/pdf", fileName: "a.pdf", data: b64("x"), size: 1 }]);
    expect(result.ok).toBe(false);
  });

  it("rejects data that is not base64", () => {
    const result = parseAttachments([{ mimeType: "image/png", fileName: "a.png", data: "!!!!", size: 1 }]);
    expect(result).toEqual({ ok: false, error: "Invalid attachment data" });
  });

  it("rejects an empty or overlong file name", () => {
    expect(parseAttachments([{ ...png(), fileName: "  " }]).ok).toBe(false);
    expect(parseAttachments([{ ...png(), fileName: "x".repeat(256) }]).ok).toBe(false);
  });

  it("enforces the 3MB total on decoded bytes, whatever size the client claims", () => {
    const half = b64(Buffer.alloc(MAX_TOTAL_SIZE / 2 + 3, 0));
    const result = parseAttachments([
      { mimeType: "text/plain", fileName: "a.txt", data: half, size: 1 },
      { mimeType: "text/plain", fileName: "b.txt", data: half, size: 1 },
    ]);
    expect(result).toEqual({ ok: false, error: "첨부 파일은 합계 3MB까지 가능합니다." });
  });
});

describe("toParts", () => {
  it("sends text, images inline and text files decoded", () => {
    const parts = toParts("question", [
      { mimeType: "image/jpeg", fileName: "p.jpg", data: "AAAA" },
      { mimeType: "text/plain", fileName: "n.txt", data: b64("file body") },
    ]);
    expect(parts).toEqual([
      { text: "question" },
      { inlineData: { mimeType: "image/jpeg", data: "AAAA" } },
      { text: "\n\n[첨부 파일: n.txt]\nfile body" },
    ]);
  });

  it("supports attachment-only messages", () => {
    expect(toParts("", [{ mimeType: "image/png", fileName: "a.png", data: "AAAA" }])).toEqual([
      { inlineData: { mimeType: "image/png", data: "AAAA" } },
    ]);
  });

  it("never returns an empty part list (Gemini rejects it)", () => {
    expect(toParts("")).toEqual([{ text: "" }]);
  });
});

describe("trimHistory", () => {
  const msg = (role: "USER" | "ASSISTANT", content: string, attachments: { mimeType: string; fileName: string; data: string }[] = []) => ({
    role,
    content,
    attachments,
  });
  const turns = (n: number, size = 10) =>
    Array.from({ length: n }, (_, i) => [msg("USER", `q${i}`.padEnd(size)), msg("ASSISTANT", `a${i}`.padEnd(size))]).flat();

  it("keeps a short conversation whole", () => {
    const history = turns(3);
    expect(trimHistory(history)).toEqual(history);
    expect(trimHistory([])).toEqual([]);
  });

  it("keeps only the newest messages within the count limit, starting with a question", () => {
    const history = turns(10); // 20 messages
    const kept = trimHistory(history, 5, Infinity);
    // The newest 5 would start with an assistant reply, so that one is dropped too.
    expect(kept.map((m) => m.content.trim())).toEqual(["q8", "a8", "q9", "a9"]);
  });

  it("keeps only what fits the size budget", () => {
    const history = turns(10, 100); // 100 chars each
    const kept = trimHistory(history, 100, 450);
    expect(kept.map((m) => m.content.trim())).toEqual(["q8", "a8", "q9", "a9"]);
    expect(kept.reduce((n, m) => n + historyCost(m), 0)).toBeLessThanOrEqual(450);
  });

  it("drops everything when the latest message alone is over budget", () => {
    expect(trimHistory([msg("USER", "x".repeat(50)), msg("ASSISTANT", "y".repeat(500))], 10, 100)).toEqual([]);
  });

  it("counts images at a flat cost and text files by decoded size", () => {
    const image = { mimeType: "image/png", fileName: "a.png", data: "A".repeat(4_000_000) };
    const text = { mimeType: "text/plain", fileName: "a.txt", data: "A".repeat(4_000) };
    expect(historyCost(msg("USER", "hi", [image]))).toBe(2 + 1_500);
    expect(historyCost(msg("USER", "hi", [text]))).toBe(2 + 3_000);
  });
});

describe("classifyChatError", () => {
  const overloaded = Object.assign(new Error("got status: 503 UNAVAILABLE"), { status: 503 });
  const quota = Object.assign(new Error('{"status":"RESOURCE_EXHAUSTED"}'), { status: 429 });

  it("classifies 503 / high demand as UNAVAILABLE", () => {
    expect(classifyChatError(overloaded, false).code).toBe("UNAVAILABLE");
    expect(classifyChatError(new Error("The model is experiencing high demand"), false).code).toBe("UNAVAILABLE");
  });

  it("classifies 429 / RESOURCE_EXHAUSTED as QUOTA_EXCEEDED", () => {
    expect(classifyChatError(quota, false).code).toBe("QUOTA_EXCEEDED");
    expect(classifyChatError(new Error("RESOURCE_EXHAUSTED"), false).code).toBe("QUOTA_EXCEEDED");
  });

  it("prefers the model's failure over a client disconnect", () => {
    expect(classifyChatError(overloaded, true).code).toBe("UNAVAILABLE");
    expect(classifyChatError(new Error("socket closed"), true).code).toBe("CLIENT_ABORTED");
    expect(classifyChatError(new Error("boom"), false).code).toBe("INTERNAL");
  });

  it("never passes provider error text to the user", () => {
    const { message } = classifyChatError(new Error("API key not valid: AIzaSecret"), false);
    expect(message).not.toMatch(/API key|AIza/);
    expect(message).toBe("응답을 생성하지 못했습니다. 다시 시도해주세요.");
  });
});

describe("sendWithRetry", () => {
  const overloaded = () => Object.assign(new Error("503"), { status: 503 });
  const noWait = vi.fn(async (_ms: number) => {});

  it("retries 503 with growing backoff, then succeeds", async () => {
    const fn = vi.fn().mockRejectedValueOnce(overloaded()).mockRejectedValueOnce(overloaded()).mockResolvedValue("ok");
    const onRetry = vi.fn();
    await expect(sendWithRetry(fn, 3, onRetry, noWait)).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
    const [first, second] = noWait.mock.calls.map(([ms]) => ms);
    expect(first).toBeGreaterThanOrEqual(1000);
    expect(second).toBeGreaterThanOrEqual(2000);
  });

  it("gives up after the last attempt with the original error", async () => {
    const fn = vi.fn().mockRejectedValue(overloaded());
    await expect(sendWithRetry(fn, 3, undefined, noWait)).rejects.toMatchObject({ status: 503 });
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("does not retry quota or other errors", async () => {
    const quota = Object.assign(new Error("quota"), { status: 429 });
    const fn = vi.fn().mockRejectedValue(quota);
    await expect(sendWithRetry(fn, 3, undefined, noWait)).rejects.toBe(quota);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
