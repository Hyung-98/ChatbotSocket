import { prisma } from "@/lib/prisma";
import { gemini, GEMINI_MODEL } from "@/lib/google";
import type { StreamResponse, AttachmentInput } from "@/lib/types";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { consumeChatUsage } from "@/lib/rateLimit";
import { isAcceptedMimeType, MAX_ATTACHMENTS, MAX_TOTAL_SIZE } from "@/lib/attachments";

export const dynamic = "force-dynamic";
// Streaming replies (plus 503 retries) can outlast the default serverless timeout.
export const maxDuration = 60;

const MAX_MESSAGE_LENGTH = 10_000;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } };
type StoredAttachment = Pick<AttachmentInput, "mimeType" | "fileName" | "data">;

function jsonError(error: string, status: number) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Validates attachments from the request body. The client enforces the same limits,
 * but the API can be called directly, so the server re-checks type, encoding and size
 * (computed from the decoded data, not the client-reported `size`).
 */
function parseAttachments(raw: unknown): { ok: true; value: AttachmentInput[] } | { ok: false; error: string } {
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
function toParts(text: string, attachments: StoredAttachment[] = []): GeminiPart[] {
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

export async function POST(request: Request) {
  // Latency metrics are measured from here, i.e. as the user experiences them server-side.
  const requestStart = Date.now();
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid request body", 400);
  }

  const conversationId = typeof body.conversationId === "string" ? body.conversationId : "";
  const regenerate = body.regenerate === true;
  let message = typeof body.message === "string" ? body.message.trim() : "";
  let attachments: StoredAttachment[] = [];
  let newAttachments: AttachmentInput[] = [];

  if (!conversationId) return jsonError("Missing conversationId", 400);
  if (!regenerate) {
    const parsed = parseAttachments(body.attachments);
    if (!parsed.ok) return jsonError(parsed.error, 400);
    newAttachments = parsed.value;
    attachments = newAttachments;
    if (!message && attachments.length === 0) return jsonError("Missing message", 400);
    if (message.length > MAX_MESSAGE_LENGTH) {
      return jsonError(`메시지는 ${MAX_MESSAGE_LENGTH.toLocaleString()}자까지 입력할 수 있습니다.`, 400);
    }
  }

  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId, userId: session.user.id },
    include: {
      messages: {
        orderBy: { createdAt: "asc" },
        include: { attachments: { orderBy: { createdAt: "asc" } } },
      },
    },
  });

  if (!conversation) return jsonError("Conversation not found", 404);

  // Regenerate mode: re-answer the last user message (with its attachments). A trailing
  // assistant reply is replaced, but only deleted once the new reply has been generated,
  // so a failed regenerate never loses the existing answer.
  let replaceMessageId: string | null = null;
  if (regenerate) {
    const last = conversation.messages[conversation.messages.length - 1];
    if (last?.role === "ASSISTANT") {
      replaceMessageId = last.id;
      conversation.messages.pop();
    }
    const lastUser = conversation.messages[conversation.messages.length - 1];
    if (lastUser?.role !== "USER" || (!lastUser.content && lastUser.attachments.length === 0)) {
      return jsonError("No user message to regenerate", 400);
    }
    // History is everything before the message being re-answered.
    conversation.messages.pop();
    message = lastUser.content;
    attachments = lastUser.attachments;
  }

  const usage = await consumeChatUsage(session.user.id, session.user.isGuest === true, {
    kind: regenerate ? "regenerate" : "chat",
    model: GEMINI_MODEL,
  });
  if (!usage.ok) return jsonError(usage.error, 429);
  const usageId = usage.usageId;

  let userMessageId: string | null = null;
  if (!regenerate) {
    const created = await prisma.message.create({
      data: {
        conversationId,
        role: "USER",
        content: message,
        ...(newAttachments.length > 0
          ? {
              attachments: {
                create: newAttachments.map((a) => ({
                  mimeType: a.mimeType,
                  fileName: a.fileName,
                  data: a.data,
                  size: a.size,
                })),
              },
            }
          : {}),
      },
      select: { id: true },
    });
    userMessageId = created.id;
  }

  const wasEmpty = !regenerate && conversation.messages.length === 0;

  // Prior turns, including their attachments, so the model can still see earlier images/files.
  const geminiHistory = conversation.messages.map((m) => ({
    role: m.role === "USER" ? "user" : "model",
    parts: toParts(m.content, m.attachments),
  }));
  const messageParts = toParts(message, attachments);

  const encode = (obj: StreamResponse) =>
    new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`);

  // Set when the client goes away: the stop button aborts the fetch, or the tab closes.
  let clientGone = request.signal.aborted;
  request.signal.addEventListener("abort", () => { clientGone = true; });

  /** Saves the reply, replacing the old one on regenerate, in one transaction. */
  async function saveReply(content: string) {
    await prisma.$transaction([
      ...(replaceMessageId ? [prisma.message.deleteMany({ where: { id: replaceMessageId } })] : []),
      prisma.message.create({ data: { conversationId, role: "ASSISTANT", content } }),
      prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } }),
    ]);
    if (wasEmpty && content) {
      generateTitle(conversationId, message || attachments.map((a) => a.fileName).join(", "))
        .catch(console.error);
    }
  }

  /**
   * No reply was produced: drop this request's question so a failed or cancelled turn
   * doesn't linger in the conversation and leak into later answers. The client puts the
   * text and attachments back into the input. On regenerate the question already existed,
   * so it stays (and so does the old reply).
   */
  async function discardQuestion() {
    if (!userMessageId) return;
    await prisma.message
      .delete({ where: { id: userMessageId } })
      .catch((err) => console.error("Failed to remove unanswered message:", err));
  }

  const stream = new ReadableStream({
    async start(controller) {
      let fullContent = "";
      let ttftMs: number | null = null;
      let retries = 0;
      let usageMetadata: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } | undefined;
      let status: "success" | "error" | "stopped" = "error";
      let errorCode: string | null = null;

      // Enqueue/close throw once the client has disconnected; ignore that.
      const send = (obj: StreamResponse) => {
        try { controller.enqueue(encode(obj)); } catch { /* client gone */ }
      };

      try {
        const chat = gemini.chats.create({
          model: GEMINI_MODEL,
          config: {
            ...(conversation.systemPrompt
              ? { systemInstruction: conversation.systemPrompt }
              : {}),
          },
          history: geminiHistory,
        });

        const geminiResponse = await sendWithRetry(
          () => chat.sendMessageStream({ message: messageParts }),
          3,
          () => { retries += 1; },
        );

        for await (const chunk of geminiResponse) {
          // Stop generating (and paying for tokens) once nobody is listening.
          if (clientGone) break;
          if (chunk.usageMetadata) usageMetadata = chunk.usageMetadata;
          const text = chunk.text;
          if (text) {
            if (ttftMs === null) ttftMs = Date.now() - requestStart;
            fullContent += text;
            send({ type: "content", content: text });
          }
        }

        if (clientGone) {
          // Stopped by the user: keep whatever was generated, like the client does.
          status = "stopped";
          if (fullContent) await saveReply(fullContent);
          else await discardQuestion();
        } else {
          await saveReply(fullContent);
          status = "success";
          send({ type: "done", conversationId });
        }
      } catch (error) {
        console.error("Chat stream error:", error);
        await discardQuestion();
        const unavailable = isUnavailableError(error);
        const quota = isQuotaError(error);
        // The model's own failure wins; CLIENT_ABORTED only when nothing else explains it.
        errorCode = unavailable
          ? "UNAVAILABLE"
          : quota
            ? "QUOTA_EXCEEDED"
            : clientGone
              ? "CLIENT_ABORTED"
              : "INTERNAL";
        // Provider error text can expose internals (keys, quotas, model names); details stay in the server log.
        const errMsg = unavailable
          ? "서비스가 일시적으로 혼잡합니다. 잠시 후 다시 시도해주세요."
          : quota
            ? "AI 모델 사용량 한도에 도달했습니다. 잠시 후 다시 시도해주세요."
            : "응답을 생성하지 못했습니다. 다시 시도해주세요.";
        send({ type: "error", error: errMsg });
      } finally {
        try { controller.close(); } catch { /* already closed */ }
        await prisma.chatUsage
          .update({
            where: { id: usageId },
            data: {
              status,
              errorCode,
              ttftMs,
              durationMs: Date.now() - requestStart,
              retries,
              inputTokens: usageMetadata?.promptTokenCount ?? null,
              outputTokens:
                usageMetadata?.candidatesTokenCount != null || usageMetadata?.thoughtsTokenCount != null
                  ? (usageMetadata?.candidatesTokenCount ?? 0) + (usageMetadata?.thoughtsTokenCount ?? 0)
                  : null,
            },
          })
          .catch((err) => console.error("Failed to record usage metrics:", err));
      }
    },
    cancel() {
      clientGone = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

function isUnavailableError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { status?: number; message?: string };
  if (e.status === 503) return true;
  const msg = (e.message ?? "").toLowerCase();
  return msg.includes("unavailable") || msg.includes("high demand");
}

/** Provider-side quota / rate limit (HTTP 429 RESOURCE_EXHAUSTED). Not retried: it won't clear in seconds. */
function isQuotaError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { status?: number; message?: string };
  return e.status === 429 || (e.message ?? "").includes("RESOURCE_EXHAUSTED");
}

async function sendWithRetry<T>(
  fn: () => Promise<T>,
  attempts = 3,
  onRetry?: () => void,
): Promise<T> {
  let delay = 1000;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (error) {
      if (i === attempts || !isUnavailableError(error)) throw error;
      onRetry?.();
      const jitter = Math.floor(Math.random() * 250);
      await new Promise((res) => setTimeout(res, delay + jitter));
      delay *= 2;
    }
  }
  throw new Error("sendWithRetry: exhausted without result");
}

async function generateTitle(conversationId: string, firstMessage: string) {
  const response = await gemini.models.generateContent({
    model: GEMINI_MODEL,
    contents: `다음 메시지를 보고 대화 제목을 한국어로 20자 이내로 만들어줘. 제목만 출력하고 다른 설명은 하지 마.\n\n메시지: ${firstMessage}`,
  });

  const title = response.text?.trim().slice(0, 20) ?? "새 대화";

  await prisma.conversation.update({
    where: { id: conversationId },
    data: { title },
  });
}
