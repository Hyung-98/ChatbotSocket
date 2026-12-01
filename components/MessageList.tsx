'use client';

import { useEffect, useRef } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Message } from '@/lib/types';
import { MessageBubble } from './MessageBubble';

interface Props {
  messages: Message[];
  isStreaming: boolean;
  streamingContent: string;
  onRegenerate?: () => void;
}

export function MessageList({ messages, isStreaming, streamingContent, onRegenerate }: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamingContent]);

  const lastIsAssistant =
    messages.length > 0 && messages[messages.length - 1].role === 'ASSISTANT';

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 space-y-4 bg-background">
      {messages.length === 0 && !isStreaming && (
        <div className="flex h-full items-center justify-center text-muted text-sm">
          메시지를 입력하여 대화를 시작하세요.
        </div>
      )}
      {messages.map((msg) => (
        <MessageBubble key={msg.id} message={msg} />
      ))}
      {isStreaming && (
        <MessageBubble
          key="streaming"
          message={{ id: 'streaming', role: 'ASSISTANT', content: '', createdAt: '' }}
          isStreaming
          streamingContent={streamingContent}
        />
      )}
      {!isStreaming && lastIsAssistant && onRegenerate && (
        <div className="flex justify-start pl-1">
          <button
            onClick={onRegenerate}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-muted hover:text-foreground hover:bg-[var(--bg-surface-alt)] transition-colors"
          >
            <RefreshCw size={12} />
            재생성
          </button>
        </div>
      )}
      <div ref={bottomRef} />
    </div>
  );
}
