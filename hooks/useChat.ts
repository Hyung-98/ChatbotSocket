'use client';

import { useState, useCallback } from 'react';
import type { Message, StreamResponse, AttachmentInput } from '@/lib/types';

const GENERIC_ERROR = '오류가 발생했습니다. 다시 시도해주세요.';

async function readErrorMessage(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  return typeof body?.error === 'string' ? body.error : GENERIC_ERROR;
}

interface UseChatOptions {
  onTitleGenerated?: (conversationId: string) => void;
}

export function useChat(
  conversationId: string,
  initialMessages: Message[],
  options?: UseChatOptions
) {
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [error, setError] = useState<string | null>(null);

  const readStream = useCallback(
    async (
      res: Response,
      onMessage: (event: StreamResponse) => void,
      onError: (err: Error) => void
    ) => {
      if (!res.body) { onError(new Error('No response body')); return; }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const jsonStr = line.slice(6).trim();
            if (!jsonStr) continue;
            let event: StreamResponse;
            try {
              event = JSON.parse(jsonStr);
            } catch { continue; /* skip malformed */ }
            onMessage(event);
          }
        }
      } catch (err) {
        reader.cancel().catch(() => {});
        onError(err instanceof Error ? err : new Error('Read error'));
      }
    },
    []
  );

  const sendMessage = useCallback(
    async (text: string, attachments: AttachmentInput[] = []) => {
      if (!text.trim() && attachments.length === 0) return;
      if (isStreaming) return;

      const optimisticUser: Message = {
        id: `temp-user-${Date.now()}`,
        role: 'USER',
        content: text.trim(),
        attachments: attachments.map((a) => ({
          id: `temp-att-${Date.now()}-${Math.random()}`,
          messageId: 'temp',
          ...a,
          createdAt: new Date().toISOString(),
        })),
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUser]);
      setIsStreaming(true);
      setStreamingContent('');
      setError(null);

      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId, message: text.trim(), attachments }),
        });

        if (res.status === 429) {
          // Rate-limited before anything was saved: drop the optimistic message.
          setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
          setError(await readErrorMessage(res));
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        let accumulated = '';
        await readStream(
          res,
          (event) => {
            if (event.type === 'content' && event.content) {
              accumulated += event.content;
              setStreamingContent(accumulated);
            } else if (event.type === 'done') {
              const assistantMessage: Message = {
                id: `assistant-${Date.now()}`,
                role: 'ASSISTANT',
                content: accumulated,
                createdAt: new Date().toISOString(),
              };
              setMessages((prev) => [...prev, assistantMessage]);
              setStreamingContent('');
              setIsStreaming(false);
              if (event.conversationId) {
                options?.onTitleGenerated?.(event.conversationId);
              }
            } else if (event.type === 'error') {
              setError(event.error ?? GENERIC_ERROR);
              throw new Error(event.error ?? 'Stream error');
            }
          },
          (err) => { throw err; }
        );
      } catch (error) {
        console.error('Chat error:', error);
        setIsStreaming(false);
        setStreamingContent('');
        setError((prev) => prev ?? GENERIC_ERROR);
      }
    },
    [conversationId, isStreaming, options, readStream]
  );

  const regenerate = useCallback(async () => {
    if (isStreaming) return;

    // Hide the trailing reply while regenerating (mirrors the server); restore it on failure.
    const last = messages[messages.length - 1];
    const replaced = last?.role === 'ASSISTANT' ? last : null;
    if (replaced) setMessages((prev) => prev.filter((m) => m.id !== replaced.id));
    setIsStreaming(true);
    setStreamingContent('');
    setError(null);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, regenerate: true }),
      });

      if (res.status === 429) setError(await readErrorMessage(res));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      let accumulated = '';
      await readStream(
        res,
        (event) => {
          if (event.type === 'content' && event.content) {
            accumulated += event.content;
            setStreamingContent(accumulated);
          } else if (event.type === 'done') {
            const assistantMessage: Message = {
              id: `assistant-regen-${Date.now()}`,
              role: 'ASSISTANT',
              content: accumulated,
              createdAt: new Date().toISOString(),
            };
            setMessages((prev) => [...prev, assistantMessage]);
            setStreamingContent('');
            setIsStreaming(false);
          } else if (event.type === 'error') {
            setError(event.error ?? GENERIC_ERROR);
            throw new Error(event.error ?? 'Stream error');
          }
        },
        (err) => { throw err; }
      );
    } catch (error) {
      console.error('Regenerate error:', error);
      if (replaced) setMessages((prev) => [...prev, replaced]);
      setIsStreaming(false);
      setStreamingContent('');
      setError((prev) => prev ?? GENERIC_ERROR);
    }
  }, [conversationId, isStreaming, messages, readStream]);

  const resetMessages = useCallback((msgs: Message[]) => {
    setMessages(msgs);
    setStreamingContent('');
    setIsStreaming(false);
    setError(null);
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return { messages, isStreaming, streamingContent, error, clearError, sendMessage, regenerate, resetMessages };
}
