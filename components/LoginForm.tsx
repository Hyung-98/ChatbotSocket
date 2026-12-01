'use client';

import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { isValidEmail, normalizeEmail, PASSWORD_MIN_LENGTH } from '@/lib/authValidation';

type Tab = 'login' | 'signup';

// Must match TOO_MANY_ATTEMPTS in lib/authLimit.ts (a server module, so not imported here).
const TOO_MANY_ATTEMPTS = 'TOO_MANY_ATTEMPTS';

interface Props {
  githubEnabled: boolean;
  guestLimit: number;
}

const inputClass =
  'w-full rounded-xl border border-[var(--border-subtle)] bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30 focus:border-[var(--accent)]/50 transition-colors';

export function LoginForm({ githubEnabled, guestLimit }: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [guestLoading, setGuestLoading] = useState(false);
  const busy = loading || guestLoading;

  function switchTab(next: Tab) {
    setTab(next);
    setError('');
  }

  function enterApp() {
    router.push('/');
    router.refresh();
  }

  async function handleLogin() {
    const result = await signIn('credentials', { email, password, redirect: false });
    if (!result?.error) return enterApp();
    setError(
      result.error === TOO_MANY_ATTEMPTS
        ? '로그인 시도가 너무 많습니다. 15분 후 다시 시도해주세요.'
        : '이메일 또는 비밀번호가 올바르지 않습니다.'
    );
  }

  async function handleSignup() {
    const res = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, name: name || undefined }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error ?? '회원가입 실패');
      return;
    }

    const result = await signIn('credentials', { email, password, redirect: false });
    if (!result?.error) return enterApp();
    setError('가입 완료. 로그인 탭에서 로그인해주세요.');
    setTab('login');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!isValidEmail(normalizeEmail(email))) {
      setError('올바른 이메일 주소를 입력해주세요.');
      return;
    }
    if (tab === 'signup' && password.length < PASSWORD_MIN_LENGTH) {
      setError(`비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상이어야 합니다.`);
      return;
    }
    setLoading(true);
    try {
      await (tab === 'login' ? handleLogin() : handleSignup());
    } catch {
      setError('요청을 처리하지 못했습니다. 다시 시도해주세요.');
    } finally {
      setLoading(false);
    }
  }

  async function handleGuest() {
    setGuestLoading(true);
    setError('');
    const result = await signIn('guest', { redirect: false }).catch(() => undefined);
    if (result && !result.error) return enterApp();
    setGuestLoading(false);
    setError(
      result?.error === TOO_MANY_ATTEMPTS
        ? '체험 시작 요청이 너무 많습니다. 잠시 후 다시 시도해주세요.'
        : '게스트 체험을 시작하지 못했습니다. 다시 시도해주세요.'
    );
  }

  return (
    <div className="w-full max-w-sm">
      <div className="mb-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-[var(--bg-surface)]">
          <Sparkles size={22} aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-semibold text-foreground">AI 챗봇</h1>
        <p className="mt-1.5 text-sm text-muted">이미지·텍스트 첨부를 지원하는 Gemini 스트리밍 챗봇</p>
      </div>

      <div className="rounded-2xl border border-[var(--border-subtle)] bg-surface p-6 shadow-sm">
        <button
          type="button"
          onClick={handleGuest}
          disabled={busy}
          className="w-full rounded-xl bg-accent py-2.5 text-sm font-medium text-[var(--bg-surface)] hover:opacity-90 disabled:opacity-50 transition-opacity"
        >
          {guestLoading ? '준비 중...' : '가입 없이 게스트로 체험하기'}
        </button>
        <p className="mt-2 text-center text-xs text-muted">
          {guestLimit > 0 ? `게스트는 ${guestLimit}회까지 사용할 수 있고, ` : ''}
          대화는 24시간 뒤 사용할 수 없게 됩니다.
        </p>

        <div className="my-5 flex items-center gap-3">
          <hr className="flex-1 border-[var(--border-subtle)]" />
          <span className="text-xs text-muted">또는 계정으로</span>
          <hr className="flex-1 border-[var(--border-subtle)]" />
        </div>

        <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-[var(--bg-surface-alt)] p-1">
          {(['login', 'signup'] as Tab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => switchTab(t)}
              aria-pressed={tab === t}
              className={cn(
                'rounded-lg py-1.5 text-sm font-medium transition-colors',
                tab === t ? 'bg-background text-foreground shadow-sm' : 'text-muted hover:text-foreground'
              )}
            >
              {t === 'login' ? '로그인' : '회원가입'}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-3">
          {tab === 'signup' && (
            <input
              type="text"
              aria-label="이름"
              placeholder="이름 (선택)"
              autoComplete="name"
              maxLength={50}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputClass}
            />
          )}
          <input
            type="email"
            aria-label="이메일"
            placeholder="이메일"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputClass}
          />
          <input
            type="password"
            aria-label="비밀번호"
            placeholder={tab === 'signup' ? `비밀번호 (${PASSWORD_MIN_LENGTH}자 이상)` : '비밀번호'}
            autoComplete={tab === 'signup' ? 'new-password' : 'current-password'}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputClass}
          />

          {error && (
            <p role="alert" className="text-sm text-[var(--status-critical)]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-background py-2.5 text-sm font-medium text-foreground hover:bg-[var(--bg-surface-alt)] disabled:opacity-50 transition-colors"
          >
            {loading ? '처리 중...' : tab === 'login' ? '로그인' : '회원가입'}
          </button>
        </form>

        {githubEnabled && (
          <button
            type="button"
            onClick={() => signIn('github', { callbackUrl: '/' })}
            disabled={busy}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] py-2.5 text-sm font-medium text-foreground hover:bg-[var(--bg-surface-alt)] disabled:opacity-50 transition-colors"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
            </svg>
            GitHub으로 계속하기
          </button>
        )}
      </div>

      <p className="mt-6 text-center text-xs text-muted">
        <a
          href="https://github.com/Hyung-98/ChatbotSocket"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-foreground"
        >
          소스 코드
        </a>
      </p>
    </div>
  );
}
