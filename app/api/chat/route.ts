import { prisma } from "@/lib/prisma";
import { gemini, GEMINI_MODEL } from "@/lib/google";
import type { ChatMessage, StreamResponse, AttachmentInput } from "@/lib/types";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { consumeChatUsage } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
// Streaming replies (plus 503 retries) can outlast the default serverless timeout.
export const maxDuration = 60;

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  let conversationId: string;
  let message: string;
  let regenerate = false;
  let attachments: AttachmentInput[] = [];

  try {
    const body = await request.json();
    conversationId = body.conversationId;
    message = body.message ?? "";
    regenerate = body.regenerate === true;
    attachments = Array.isArray(body.attachments) ? body.attachments : [];

    if (!conversationId) {
      return new Response(
        JSON.stringify({ error: "Missing conversationId" }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }
    if (!regenerate && !message?.trim()) {
      return new Response(
        JSON.stringify({ error: "Missing message" }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }
  } catch {
    return new Response(JSON.stringify({ error: "Invalid request body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId, userId: session.user.id },
    include: { messages: { orderBy: { createdAt: "asc" } } },
  });

  if (!conversation) {
    return new Response(JSON.stringify({ error: "Conversation not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }

  const usage = await consumeChatUsage(session.user.id);
  if (!usage.ok) {
    return new Response(JSON.stringify({ error: usage.error }), {
      status: 429,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Regenerate mode: re-answer the last user message. A trailing assistant reply
  // is replaced, but only deleted once the new reply has been generated, so a
  // failed regenerate never loses the existing answer.
  let replaceMessageId: string | null = null;
  if (regenerate) {
    const last = conversation.messages[conversation.messages.length - 1];
    if (last?.role === "ASSISTANT") {
      replaceMessageId = last.id;
      conversation.messages.pop();
    }
    const lastUser = [...conversation.messages]
      .reverse()
      .find((m) => m.role === "USER");
    message = lastUser?.content ?? "";
    if (!message) {
      return new Response(JSON.stringify({ error: "No user message to regenerate" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
  } else {
    const userMsg = await prisma.message.create({
      data: {
        conversationId,
        role: "USER",
        content: message.trim(),
        ...(attachments.length > 0
          ? {
              attachments: {
                create: attachments.map((a) => ({
                  mimeType: a.mimeType,
                  fileName: a.fileName,
                  data: a.data,
                  size: a.size,
                })),
              },
            }
          : {}),
      },
    });
    void userMsg;
  }

  const wasEmpty = !regenerate && conversation.messages.length === 0;

  const chatHistory: ChatMessage[] = conversation.messages.map((m) => ({
    role: m.role === "USER" ? "user" : "assistant",
    content: m.content,
  }));

  if (!regenerate) {
    chatHistory.push({ role: "user", content: message.trim() });
  }

  const encode = (obj: StreamResponse) =>
    new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`);

  const stream = new ReadableStream({
    async start(controller) {
      let fullContent = "";

      try {
        const geminiHistory = chatHistory.slice(0, -1).map((m) => ({
          role: m.role === "user" ? "user" : "model",
          parts: [{ text: m.content }],
        }));

        const chat = gemini.chats.create({
          model: GEMINI_MODEL,
          config: {
            ...(conversation.systemPrompt
              ? { systemInstruction: conversation.systemPrompt }
              : {}),
          },
          history: geminiHistory,
        });

        // Build multimodal message parts
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const messageParts: any[] = [{ text: message.trim() }];
        for (const att of attachments) {
          if (att.mimeType.startsWith("image/")) {
            messageParts.push({ inlineData: { mimeType: att.mimeType, data: att.data } });
          } else if (att.mimeType === "text/plain") {
            messageParts.push({
              text: `\n\n[첨부 파일: ${att.fileName}]\n${Buffer.from(att.data, "base64").toString("utf-8")}`,
            });
          }
        }

        const geminiResponse = await sendWithRetry(() =>
          chat.sendMessageStream({
            message: attachments.length > 0 ? messageParts : message.trim(),
          })
        );

        for await (const chunk of geminiResponse) {
          const text = chunk.text;
          if (text) {
            fullContent += text;
            controller.enqueue(encode({ type: "content", content: text }));
          }
        }

        await prisma.$transaction([
          ...(replaceMessageId
            ? [prisma.message.deleteMany({ where: { id: replaceMessageId } })]
            : []),
          prisma.message.create({
            data: { conversationId, role: "ASSISTANT", content: fullContent },
          }),
        ]);

        await prisma.conversation.update({
          where: { id: conversationId },
          data: { updatedAt: new Date() },
        });

        if (wasEmpty && fullContent) {
          generateTitle(conversationId, message.trim()).catch(console.error);
        }

        controller.enqueue(encode({ type: "done", conversationId }));
        controller.close();
      } catch (error) {
        console.error("Chat stream error:", error);
        const errMsg = isUnavailableError(error)
          ? "서비스가 일시적으로 혼잡합니다. 잠시 후 다시 시도해주세요."
          : error instanceof Error
            ? error.message
            : "Streaming error";
        controller.enqueue(encode({ type: "error", error: errMsg }));
        controller.close();
      }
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

async function sendWithRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let delay = 1000;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (error) {
      if (i === attempts || !isUnavailableError(error)) throw error;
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
