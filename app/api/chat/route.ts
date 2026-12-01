import { prisma } from "@/lib/prisma";
import { gemini, GEMINI_MODEL } from "@/lib/google";
import type { StreamResponse, AttachmentInput } from "@/lib/types";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { consumeChatUsage } from "@/lib/rateLimit";
import {
  classifyChatError,
  MAX_MESSAGE_LENGTH,
  parseAttachments,
  sendWithRetry,
  toParts,
  trimHistory,
  HISTORY_MAX_MESSAGES,
  type StoredAttachment,
} from "@/lib/chat";

export const dynamic = "force-dynamic";
// Streaming replies (plus 503 retries) can outlast the default serverless timeout.
export const maxDuration = 60;

function jsonError(error: string, status: number) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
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
      // Only the newest messages can reach the model (see trimHistory), so don't load the
      // rest with their attachments. +2 leaves room for regenerate's reply and question.
      messages: {
        orderBy: { createdAt: "desc" },
        take: HISTORY_MAX_MESSAGES + 2,
        include: { attachments: { orderBy: { createdAt: "asc" } } },
      },
    },
  });

  if (!conversation) return jsonError("Conversation not found", 404);
  conversation.messages.reverse();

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

  // Recent prior turns, including their attachments, so the model can still see earlier
  // images/files. Older turns are left out to keep each call's input size bounded.
  const geminiHistory = trimHistory(conversation.messages).map((m) => ({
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
        const classified = classifyChatError(error, clientGone);
        errorCode = classified.code;
        send({ type: "error", error: classified.message });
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
