import { prisma } from "@/lib/prisma";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q")?.trim();

  if (!q || q.length < 1) {
    return new Response(JSON.stringify([]), {
      headers: { "Content-Type": "application/json" },
    });
  }

  const messages = await prisma.message.findMany({
    where: {
      content: { contains: q, mode: "insensitive" },
      conversation: { userId: session.user.id },
    },
    include: {
      conversation: { select: { id: true, title: true } },
    },
    distinct: ["conversationId"],
    orderBy: { createdAt: "desc" },
    take: 20,
  });

  const results = messages.map((m) => ({
    conversationId: m.conversation.id,
    conversationTitle: m.conversation.title,
    snippet: m.content.length > 80 ? m.content.slice(0, 80) + "…" : m.content,
  }));

  return new Response(JSON.stringify(results), {
    headers: { "Content-Type": "application/json" },
  });
}
