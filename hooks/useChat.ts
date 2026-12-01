'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import type { Message, StreamResponse, AttachmentInput } from '@/lib/types';

const GENERIC_ERROR = '오류가 발생했습니다. 다시 시도해주세요.';

async function readErrorMessage(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  return typeof body?.error === 'string' ? body.error : GENERIC_ERROR;
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

/** A message that failed to send, handed back to the input so nothing the user typed is lost. */
export interface FailedDraft {
  text: string;
  attachments: AttachmentInput[];
  /** Changes on every failure so the input restores even the same text twice. */
  id: number;
}

interface UseChatOptions {
  onTitleGenerated?: (conversationId: string) => void;
}

type StreamOutcome =
  | { kind: 'done'; content: string; conversationId?: string }
  | { kind: 'stopped'; content: string }
  | { kind: 'error'; content: string; message: string };

export function useChat(
  conversationId: string,
  initialMessages: Message[],
  options?: UseChatOptions
) {
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [failedDraft, setFailedDraft] = useState<FailedDraft | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Bumped by resetMessages (conversation switch): a stream that ends after that must not
  // write into the newly shown conversation.
  const epochRef = useRef(0);

  // Leaving the conversation (or unmounting) cancels a reply in progress.
  useEffect(() => () => abortRef.current?.abort(), [conversationId]);

  /**
   * POSTs to /api/chat and reads the SSE stream to the end. Never throws: every way it
   * can end (done, stopped by the user, HTTP or stream error) comes back as an outcome,
   * together with whatever content arrived before it ended.
   */
  const streamChat = useCallback(async (body: object): Promise<StreamOutcome> => {
    const controller = new AbortController();
    abortRef.current = controller;
    let content = '';
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, ...body }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const message = res.status === 429 ? await readErrorMessage(res) : GENERIC_ERROR;
        return { kind: 'error', content, message };
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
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
          if (event.type === 'content' && event.content) {
            content += event.content;
            setStreamingContent(content);
          } else if (event.type === 'done') {
            return { kind: 'done', content, conversationId: event.conversationId };
          } else if (event.type === 'error') {
            reader.cancel().catch(() => {});
            return { kind: 'error', content, message: event.error ?? GENERIC_ERROR };
          }
        }
      }
      // Stream closed without a done event (connection dropped).
      return { kind: 'error', content, message: GENERIC_ERROR };
    } catch (err) {
      if (isAbort(err)) return { kind: 'stopped', content };
      console.error('Chat stream error:', err);
      return { kind: 'error', content, message: GENERIC_ERROR };
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [conversationId]);

  const finishStreaming = useCallback(() => {
    setStreamingContent('');
    setIsStreaming(false);
  }, []);

  const appendAssistant = useCallback((content: string) => {
    setMessages((prev) => [
      ...prev,
      { id: `assistant-${Date.now()}`, role: 'ASSISTANT', content, createdAt: new Date().toISOString() },
    ]);
  }, []);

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

      const epoch = epochRef.current;
      const outcome = await streamChat({ message: text.trim(), attachments });
      if (epoch !== epochRef.current) return;
      finishStreaming();

      if (outcome.kind === 'done' || (outcome.kind === 'stopped' && outcome.content)) {
        // Mirrors the server: a stopped reply keeps the part that was generated.
        appendAssistant(outcome.content);
        if (outcome.kind === 'done' && outcome.conversationId) {
          options?.onTitleGenerated?.(outcome.conversationId);
        }
        return;
      }

      // No reply (failed, or stopped before the first token): the server dropped the
      // question, so remove it here too and hand the text back to the input.
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
      setFailedDraft({ text: text.trim(), attachments, id: Date.now() });
      if (outcome.kind === 'error') setError(outcome.message);
    },
    [isStreaming, streamChat, finishStreaming, appendAssistant, options]
  );

  const regenerate = useCallback(async () => {
    if (isStreaming) return;

    // Hide the trailing reply while regenerating (mirrors the server); restore it unless
    // a new reply (complete, or stopped with some content) replaces it.
    const last = messages[messages.length - 1];
    const replaced = last?.role === 'ASSISTANT' ? last : null;
    if (replaced) setMessages((prev) => prev.filter((m) => m.id !== replaced.id));
    setIsStreaming(true);
    setStreamingContent('');
    setError(null);

    const epoch = epochRef.current;
    const outcome = await streamChat({ regenerate: true });
    if (epoch !== epochRef.current) return;
    finishStreaming();

    if (outcome.kind === 'done' || (outcome.kind === 'stopped' && outcome.content)) {
      appendAssistant(outcome.content);
      return;
    }
    if (replaced) setMessages((prev) => [...prev, replaced]);
    if (outcome.kind === 'error') setError(outcome.message);
  }, [isStreaming, messages, streamChat, finishStreaming, appendAssistant]);

  /** Stops the reply in progress; the part already shown is kept. */
  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const resetMessages = useCallback((msgs: Message[]) => {
    epochRef.current += 1;
    abortRef.current?.abort();
    setMessages(msgs);
    setStreamingContent('');
    setIsStreaming(false);
    setError(null);
    setFailedDraft(null);
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return {
    messages,
    isStreaming,
    streamingContent,
    error,
    clearError,
    failedDraft,
    sendMessage,
    regenerate,
    stop,
    resetMessages,
  };
}
