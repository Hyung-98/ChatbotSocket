'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { X, Plus, Search } from 'lucide-react';
import type { Conversation, Message } from '@/lib/types';
import { useConversations } from '@/hooks/useConversations';
import { useChat } from '@/hooks/useChat';
import { ConversationHeader } from './ConversationHeader';
import { MessageList } from './MessageList';
import { ChatInput } from './ChatInput';
import { cn } from '@/lib/utils';
import { apiFetch } from '@/lib/apiFetch';

type ConversationWithMessages = Conversation & { messages: Message[] };

interface SearchResult {
  conversationId: string;
  conversationTitle: string;
  snippet: string;
}

interface Props {
  initialConversation: ConversationWithMessages;
}

export function ChatInterface({ initialConversation }: Props) {
  const [currentConversation, setCurrentConversation] =
    useState<ConversationWithMessages>(initialConversation);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const touchStartX = useRef<number>(0);

  const {
    conversations,
    loadConversations,
    createConversation,
    updateConversationTitle,
  } = useConversations();

  const handleTitleGenerated = useCallback(
    async (conversationId: string) => {
      try {
        const res = await apiFetch(`/api/conversations/${conversationId}`);
        if (!res.ok) return;
        const data: ConversationWithMessages = await res.json();
        updateConversationTitle(conversationId, data.title);
        if (currentConversation.id === conversationId) {
          setCurrentConversation((prev) => ({ ...prev, title: data.title }));
        }
      } catch (error) {
        console.error('Failed to refresh title:', error);
      }
    },
    [currentConversation.id, updateConversationTitle]
  );

  const { messages, isStreaming, streamingContent, error, clearError, failedDraft, sendMessage, regenerate, stop, resetMessages } = useChat(
    currentConversation.id,
    currentConversation.messages,
    { onTitleGenerated: handleTitleGenerated }
  );

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  const handleNewConversation = useCallback(async () => {
    const newConv = await createConversation();
    setCurrentConversation({ ...newConv, messages: [] });
    resetMessages([]);
    setSidebarOpen(false);
    setSearchQuery('');
    setSearchResults([]);
  }, [createConversation, resetMessages]);

  const handleSwitch = useCallback(
    async (id: string) => {
      if (id === currentConversation.id) {
        setSidebarOpen(false);
        return;
      }
      try {
        const res = await apiFetch(`/api/conversations/${id}`);
        if (!res.ok) return;
        const data: ConversationWithMessages = await res.json();
        setCurrentConversation(data);
        resetMessages(data.messages ?? []);
        setSidebarOpen(false);
        setSearchQuery('');
        setSearchResults([]);
      } catch (error) {
        console.error('Failed to switch conversation:', error);
      }
    },
    [currentConversation.id, resetMessages]
  );

  const handleSystemPromptSaved = useCallback((prompt: string) => {
    setCurrentConversation((prev) => ({ ...prev, systemPrompt: prompt }));
  }, []);

  const handleSearchChange = useCallback((q: string) => {
    setSearchQuery(q);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (!q.trim()) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }
    setIsSearching(true);
    searchTimerRef.current = setTimeout(async () => {
      try {
        const res = await apiFetch(`/api/conversations/search?q=${encodeURIComponent(q)}`);
        if (res.ok) {
          setSearchResults(await res.json());
        }
      } catch { /* ignore */ } finally {
        setIsSearching(false);
      }
    }, 300);
  }, []);

  // Swipe-to-close sidebar on mobile
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
  }, []);
  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    const deltaX = e.changedTouches[0].clientX - touchStartX.current;
    if (deltaX < -50) setSidebarOpen(false);
  }, []);

  const displayConversations = searchQuery.trim()
    ? searchResults.map((r) => ({ id: r.conversationId, title: r.conversationTitle, snippet: r.snippet }))
    : conversations.map((c) => ({ id: c.id, title: c.title, snippet: null }));

  return (
    <div className="flex flex-col h-[100dvh] bg-background relative overflow-hidden">
      {/* Sidebar overlay backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/30"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar drawer */}
      <aside
        ref={sidebarRef}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className={cn(
          'fixed top-0 left-0 h-full w-[80vw] max-w-[280px] z-50 flex flex-col',
          'bg-surface border-r border-[var(--border-subtle)]',
          'transition-transform duration-200 ease-out',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="flex items-center justify-between px-4 py-4 border-b border-[var(--border-subtle)]">
          <span className="text-sm font-semibold text-foreground">대화 목록</span>
          <button
            onClick={() => setSidebarOpen(false)}
            className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-alt)] transition-colors"
          >
            <X size={16} className="text-muted" />
          </button>
        </div>

        {/* Search box */}
        <div className="px-3 py-2 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--bg-surface-alt)]">
            <Search size={14} className="text-muted shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="대화 검색..."
              className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted outline-none min-w-0"
            />
            {searchQuery && (
              <button
                onClick={() => handleSearchChange('')}
                className="text-muted hover:text-foreground transition-colors"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto py-2">
          {isSearching ? (
            <p className="px-4 py-3 text-xs text-muted">검색 중...</p>
          ) : displayConversations.length === 0 ? (
            <p className="px-4 py-3 text-xs text-muted">
              {searchQuery ? '검색 결과 없음' : '대화 없음'}
            </p>
          ) : (
            displayConversations.map((item) => (
              <button
                key={item.id}
                onClick={() => handleSwitch(item.id)}
                className={cn(
                  'w-full text-left px-4 py-2.5 text-sm transition-colors',
                  'hover:bg-[var(--bg-surface-alt)]',
                  item.id === currentConversation.id
                    ? 'font-semibold text-foreground'
                    : 'text-foreground/70'
                )}
              >
                <div className="truncate">{item.title}</div>
                {item.snippet && (
                  <div className="text-xs text-muted truncate mt-0.5">{item.snippet}</div>
                )}
              </button>
            ))
          )}
        </div>

        <div className="p-3 border-t border-[var(--border-subtle)]">
          <button
            onClick={handleNewConversation}
            className={cn(
              'w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm font-medium',
              'bg-accent text-[var(--bg-surface)] hover:opacity-90 transition-opacity'
            )}
          >
            <Plus size={16} />
            새 대화
          </button>
        </div>
      </aside>

      {/* Main layout */}
      <ConversationHeader
        conversation={currentConversation}
        messages={messages}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onSystemPromptSaved={handleSystemPromptSaved}
      />
      <MessageList
        messages={messages}
        isStreaming={isStreaming}
        streamingContent={streamingContent}
        onRegenerate={regenerate}
      />
      {error && (
        <div
          role="alert"
          aria-live="assertive"
          className="mx-4 mb-2 flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-400"
        >
          <span className="flex-1">{error}</span>
          <button
            onClick={clearError}
            className="shrink-0 rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/50"
            aria-label="닫기"
          >
            <X size={14} />
          </button>
        </div>
      )}
      <ChatInput onSend={sendMessage} disabled={isStreaming} onStop={stop} restoreDraft={failedDraft} />
    </div>
  );
}
