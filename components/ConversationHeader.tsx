'use client';

import { useState, useRef, useEffect } from 'react';
import { signOut, useSession } from 'next-auth/react';
import Link from 'next/link';
import { Menu, Settings, LogOut, Sun, Moon, Download, Copy, Check, BarChart3 } from 'lucide-react';
import type { Conversation, Message } from '@/lib/types';
import { SystemPromptModal } from './SystemPromptModal';
import { cn, conversationToMarkdown } from '@/lib/utils';
import { useTheme } from '@/hooks/useTheme';

interface Props {
  conversation: Conversation;
  messages: Message[];
  onToggleSidebar: () => void;
  onSystemPromptSaved: (prompt: string) => void;
}

export function ConversationHeader({
  conversation,
  messages,
  onToggleSidebar,
  onSystemPromptSaved,
}: Props) {
  const { data: session } = useSession();
  const { theme, toggleTheme } = useTheme();
  const [showModal, setShowModal] = useState(false);
  const [showAvatarMenu, setShowAvatarMenu] = useState(false);
  const [copied, setCopied] = useState(false);
  const avatarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (avatarRef.current && !avatarRef.current.contains(e.target as Node)) {
        setShowAvatarMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const initials = session?.user?.name
    ? session.user.name.slice(0, 1).toUpperCase()
    : session?.user?.email
    ? session.user.email.slice(0, 1).toUpperCase()
    : 'U';

  const handleExportMarkdown = () => {
    const md = conversationToMarkdown(conversation, messages);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${conversation.title}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setShowAvatarMenu(false);
  };

  const handleCopyToClipboard = async () => {
    const md = conversationToMarkdown(conversation, messages);
    await navigator.clipboard.writeText(md);
    setCopied(true);
    setShowAvatarMenu(false);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <header className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)] bg-background shrink-0">
      {/* Left: hamburger */}
      <button
        onClick={onToggleSidebar}
        className="p-2 rounded-xl hover:bg-[var(--bg-surface-alt)] transition-colors"
        aria-label="대화 목록 열기"
      >
        <Menu size={20} className="text-foreground" />
      </button>

      {/* Center: title */}
      <h1 className="text-sm font-semibold text-foreground truncate max-w-[160px] sm:max-w-xs">
        {conversation.title}
      </h1>

      {/* Right: theme toggle + avatar */}
      <div className="flex items-center gap-1">
        <button
          onClick={toggleTheme}
          className="p-2 rounded-xl hover:bg-[var(--bg-surface-alt)] transition-colors"
          aria-label="테마 전환"
        >
          {theme === 'dark' ? (
            <Sun size={18} className="text-foreground" />
          ) : (
            <Moon size={18} className="text-foreground" />
          )}
        </button>

        {copied && (
          <span className="text-xs text-muted px-1">복사됨!</span>
        )}

        <div className="relative" ref={avatarRef}>
          <button
            onClick={() => setShowAvatarMenu((v) => !v)}
            className={cn(
              'w-9 h-9 rounded-full flex items-center justify-center',
              'bg-accent text-[var(--bg-surface)] text-sm font-semibold',
              'hover:opacity-80 transition-opacity shrink-0'
            )}
            aria-label="사용자 메뉴"
          >
            {session?.user?.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={session.user.image}
                alt="avatar"
                className="w-full h-full rounded-full object-cover"
              />
            ) : (
              initials
            )}
          </button>

          {showAvatarMenu && (
            <div className={cn(
              'absolute top-full right-0 mt-2 w-52 rounded-xl z-40',
              'bg-surface border border-[var(--border-subtle)] shadow-lg overflow-hidden'
            )}>
              {session?.user?.isGuest ? (
                <div className="px-4 py-2.5 border-b border-[var(--border-subtle)]">
                  <p className="text-xs font-medium text-foreground">게스트 체험 중</p>
                  <p className="text-xs text-muted mt-0.5">
                    {session.user.guestExpiresAt
                      ? `${new Date(session.user.guestExpiresAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}까지 사용 가능`
                      : '24시간 동안 사용 가능'}
                  </p>
                </div>
              ) : session?.user?.email && (
                <div className="px-4 py-2.5 border-b border-[var(--border-subtle)]">
                  <p className="text-xs text-muted truncate">{session.user.email}</p>
                </div>
              )}
              <button
                onClick={() => {
                  setShowAvatarMenu(false);
                  setShowModal(true);
                }}
                className={cn(
                  'w-full flex items-center gap-2.5 px-4 py-2.5 text-sm',
                  'hover:bg-[var(--bg-surface-alt)] transition-colors text-left',
                  conversation.systemPrompt ? 'text-foreground font-medium' : 'text-foreground/70'
                )}
              >
                <Settings size={15} />
                시스템 프롬프트
                {conversation.systemPrompt && (
                  <span className="ml-auto w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
                )}
              </button>
              <button
                onClick={handleExportMarkdown}
                className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-foreground/70 hover:bg-[var(--bg-surface-alt)] transition-colors text-left"
              >
                <Download size={15} />
                마크다운 내보내기
              </button>
              <button
                onClick={handleCopyToClipboard}
                className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-foreground/70 hover:bg-[var(--bg-surface-alt)] transition-colors text-left"
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
                클립보드에 복사
              </button>
              <Link
                href="/stats"
                onClick={() => setShowAvatarMenu(false)}
                className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-foreground/70 hover:bg-[var(--bg-surface-alt)] transition-colors text-left"
              >
                <BarChart3 size={15} />
                운영 대시보드
              </Link>
              <button
                onClick={() => {
                  setShowAvatarMenu(false);
                  signOut({ callbackUrl: '/login' });
                }}
                className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-foreground/70 hover:bg-[var(--bg-surface-alt)] transition-colors text-left border-t border-[var(--border-subtle)]"
              >
                <LogOut size={15} />
                로그아웃
              </button>
            </div>
          )}
        </div>
      </div>

      {showModal && (
        <SystemPromptModal
          conversationId={conversation.id}
          currentPrompt={conversation.systemPrompt}
          onSave={onSystemPromptSaved}
          onClose={() => setShowModal(false)}
        />
      )}
    </header>
  );
}
