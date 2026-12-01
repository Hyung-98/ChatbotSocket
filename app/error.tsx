'use client';

import { useEffect, startTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

// App-wide error screen for page render failures (e.g. the database is unreachable).
// Without it, users would see Next.js's bare "Application error" page.
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();

  useEffect(() => {
    console.error(error);
  }, [error]);

  // reset() alone re-renders with the cached server payload; refresh() refetches it.
  const retry = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });

  return (
    <main className="min-h-[100dvh] flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-surface p-6 text-center">
        <h1 className="text-base font-semibold text-foreground">페이지를 불러오지 못했습니다</h1>
        <p className="mt-2 text-sm text-muted">
          일시적인 문제일 수 있습니다. 잠시 후 다시 시도해주세요.
        </p>
        {error.digest && <p className="mt-2 text-xs text-muted">오류 코드: {error.digest}</p>}
        <div className="mt-5 flex justify-center gap-2">
          <button
            onClick={retry}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-[var(--bg-surface)] hover:opacity-90 transition-opacity"
          >
            다시 시도
          </button>
          <Link
            href="/"
            className="rounded-lg border border-[var(--border-subtle)] px-4 py-2 text-sm text-foreground hover:bg-[var(--bg-surface-alt)] transition-colors"
          >
            처음으로
          </Link>
        </div>
      </div>
    </main>
  );
}
