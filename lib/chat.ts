// Pure helpers for /api/chat: request validation, Gemini message parts, error
// classification and retries. Kept out of the route file so they can be unit-tested.
import type { AttachmentInput } from "@/lib/types";
import { isAcceptedMimeType, MAX_ATTACHMENTS, MAX_TOTAL_SIZE } from "@/lib/attachments";

export const MAX_MESSAGE_LENGTH = 10_000;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

export type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } };
export type StoredAttachment = Pick<AttachmentInput, "mimeType" | "fileName" | "data">;

/**
 * Validates attachments from the request body. The client enforces the same limits,
 * but the API can be called directly, so the server re-checks type, encoding and size
 * (computed from the decoded data, not the client-reported `size`).
 */
export function parseAttachments(
  raw: unknown,
): { ok: true; value: AttachmentInput[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "Invalid attachments" };
  if (raw.length > MAX_ATTACHMENTS) {
    return { ok: false, error: `첨부 파일은 최대 ${MAX_ATTACHMENTS}개까지 가능합니다.` };
  }

  const value: AttachmentInput[] = [];
  let total = 0;
  for (const item of raw) {
    const { mimeType, fileName, data } = (item ?? {}) as Record<string, unknown>;
    if (typeof mimeType !== "string" || !isAcceptedMimeType(mimeType)) {
      return { ok: false, error: "이미지(PNG, JPEG, WebP, GIF)와 .txt 파일만 첨부할 수 있습니다." };
    }
    if (typeof fileName !== "string" || !fileName.trim() || fileName.length > 255) {
      return { ok: false, error: "Invalid attachment file name" };
    }
    if (typeof data !== "string" || !data || data.length % 4 !== 0 || !BASE64_RE.test(data)) {
      return { ok: false, error: "Invalid attachment data" };
    }
    const size = Buffer.byteLength(data, "base64");
    total += size;
    if (total > MAX_TOTAL_SIZE) {
      return { ok: false, error: "첨부 파일은 합계 3MB까지 가능합니다." };
    }
    value.push({ mimeType, fileName: fileName.trim(), data, size });
  }
  return { ok: true, value };
}

/** Converts a message's text and attachments into Gemini content parts. */
export function toParts(text: string, attachments: StoredAttachment[] = []): GeminiPart[] {
  const parts: GeminiPart[] = [];
  if (text) parts.push({ text });
  for (const att of attachments) {
    if (att.mimeType.startsWith("image/")) {
      parts.push({ inlineData: { mimeType: att.mimeType, data: att.data } });
    } else if (att.mimeType === "text/plain") {
      parts.push({
        text: `\n\n[첨부 파일: ${att.fileName}]\n${Buffer.from(att.data, "base64").toString("utf-8")}`,
      });
    }
  }
  // Gemini rejects a turn with no parts.
  return parts.length > 0 ? parts : [{ text: "" }];
}

/** At most this many earlier messages are sent to the model with a new question. */
export const HISTORY_MAX_MESSAGES = 40;
/**
 * Rough size budget for those messages, in characters (about 15–30k tokens). Keeps the
 * cost of one call bounded however long a conversation gets.
 */
export const HISTORY_MAX_CHARS = 60_000;
/** An image costs a fixed few hundred tokens regardless of its file size; count it as this many characters. */
const IMAGE_CHAR_COST = 1_500;

type HistoryMessage = { role: string; content: string; attachments: StoredAttachment[] };

/** Approximate size of a message as the model sees it, in characters. */
export function historyCost(message: HistoryMessage): number {
  let cost = message.content.length;
  for (const att of message.attachments) {
    cost += att.mimeType.startsWith("image/") ? IMAGE_CHAR_COST : Math.floor((att.data.length * 3) / 4);
  }
  return cost;
}

/**
 * The most recent messages that fit both the count and size budgets, oldest first.
 * The result never starts with an assistant reply whose question was cut off, so the
 * model always sees whole turns starting with the user.
 */
export function trimHistory<T extends HistoryMessage>(
  messages: T[],
  maxMessages = HISTORY_MAX_MESSAGES,
  maxChars = HISTORY_MAX_CHARS,
): T[] {
  let start = messages.length;
  let total = 0;
  while (start > 0 && messages.length - start < maxMessages) {
    const cost = historyCost(messages[start - 1]);
    if (total + cost > maxChars) break;
    total += cost;
    start--;
  }
  while (start < messages.length && messages[start].role !== "USER") start++;
  return messages.slice(start);
}

/** Model overloaded (HTTP 503 UNAVAILABLE). Worth retrying after a short wait. */
export function isUnavailableError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { status?: number; message?: string };
  if (e.status === 503) return true;
  const msg = (e.message ?? "").toLowerCase();
  return msg.includes("unavailable") || msg.includes("high demand");
}

/** Provider-side quota / rate limit (HTTP 429 RESOURCE_EXHAUSTED). Not retried: it won't clear in seconds. */
export function isQuotaError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { status?: number; message?: string };
  return e.status === 429 || (e.message ?? "").includes("RESOURCE_EXHAUSTED");
}

export type ChatErrorCode = "UNAVAILABLE" | "QUOTA_EXCEEDED" | "CLIENT_ABORTED" | "INTERNAL";

/**
 * Maps a failure to a metrics code and the message shown to the user. The model's own
 * failure wins over a client disconnect. Provider error text is never passed through:
 * it can expose internals (keys, quotas, model names); details stay in the server log.
 */
export function classifyChatError(
  error: unknown,
  clientGone: boolean,
): { code: ChatErrorCode; message: string } {
  if (isUnavailableError(error)) {
    return { code: "UNAVAILABLE", message: "서비스가 일시적으로 혼잡합니다. 잠시 후 다시 시도해주세요." };
  }
  if (isQuotaError(error)) {
    return { code: "QUOTA_EXCEEDED", message: "AI 모델 사용량 한도에 도달했습니다. 잠시 후 다시 시도해주세요." };
  }
  return {
    code: clientGone ? "CLIENT_ABORTED" : "INTERNAL",
    message: "응답을 생성하지 못했습니다. 다시 시도해주세요.",
  };
}

const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

/**
 * Calls `fn`, retrying only on 503 with exponential backoff (1s, 2s, ... plus jitter).
 * `wait` is injectable so tests don't actually sleep.
 */
export async function sendWithRetry<T>(
  fn: () => Promise<T>,
  attempts = 3,
  onRetry?: () => void,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<T> {
  let delay = 1000;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (error) {
      if (i === attempts || !isUnavailableError(error)) throw error;
      onRetry?.();
      await wait(delay + Math.floor(Math.random() * 250));
      delay *= 2;
    }
  }
  throw new Error("sendWithRetry: exhausted without result");
}
