import { prisma } from '@/lib/prisma';
import { requireUserId } from '@/lib/session';
import { ChatInterface } from '@/components/ChatInterface';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const userId = await requireUserId();

  let conversation = await prisma.conversation.findFirst({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
    include: {
      messages: { orderBy: { createdAt: 'asc' } },
    },
  });

  if (!conversation) {
    conversation = await prisma.conversation.create({
      data: { title: '새 대화', userId },
      include: { messages: true },
    });
  }

  const serialized = JSON.parse(JSON.stringify(conversation));

  return <ChatInterface initialConversation={serialized} />;
}
