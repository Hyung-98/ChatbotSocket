import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getServerSession } from 'next-auth/next';
import { ArrowLeft, AlertCircle } from 'lucide-react';
import { authOptions } from '@/lib/auth';
import { getStats, parseRange, RANGES, INPUT_USD_PER_M, OUTPUT_USD_PER_M, type RangeKey } from '@/lib/stats';
import { CallsChart, LatencyChart, Legend } from '@/components/stats/charts';
import { bucketLabel, formatMs } from '@/lib/statsFormat';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const metadata = { title: '운영 대시보드 · AI 챗봇' };

const ERROR_LABELS: Record<string, string> = {
  UNAVAILABLE: '모델 과부하 (503)',
  QUOTA_EXCEEDED: '모델 사용량 한도 (429)',
  CLIENT_ABORTED: '클라이언트 연결 끊김',
  INTERNAL: '기타 서버 오류',
};

const compact = (n: number) =>
  n >= 10_000 ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n) : n.toLocaleString();

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-surface px-4 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-xl font-semibold text-foreground tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted tabular-nums">{sub}</p>}
    </div>
  );
}

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-surface p-4">
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

const th = 'px-3 py-2 text-left text-xs font-medium text-muted whitespace-nowrap';
const td = 'px-3 py-2 text-xs text-foreground whitespace-nowrap tabular-nums';

export default async function StatsPage({ searchParams }: { searchParams: { range?: string } }) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect('/login');

  const range: RangeKey = parseRange(searchParams.range);
  const stats = await getStats(range);
  const { summary: s, buckets } = stats;
  // A reply the user stopped is neither a success nor a failure of the service.
  const successRate = s.success + s.errors > 0 ? (s.success / (s.success + s.errors)) * 100 : null;

  return (
    <main className="min-h-[100dvh] bg-background">
      <div className="mx-auto max-w-5xl px-4 py-6 space-y-4">
        <header className="flex items-center gap-3">
          <Link
            href="/"
            className="p-2 rounded-lg hover:bg-[var(--bg-surface-alt)] transition-colors"
            aria-label="채팅으로 돌아가기"
          >
            <ArrowLeft size={18} className="text-foreground" />
          </Link>
          <div>
            <h1 className="text-lg font-semibold text-foreground">운영 대시보드</h1>
            <p className="text-xs text-muted">
              모델 호출의 지연 시간, 오류, 토큰 사용량 · 전체 사용자 집계 (개인 정보 없음)
            </p>
          </div>
        </header>

        {/* Range filter: one row above everything it scopes */}
        <nav aria-label="기간" className="flex gap-1 rounded-xl bg-surface-alt p-1 w-fit">
          {(Object.keys(RANGES) as RangeKey[]).map((key) => (
            <Link
              key={key}
              href={`/stats?range=${key}`}
              aria-current={key === range ? 'page' : undefined}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
                key === range ? 'bg-surface text-foreground shadow-sm' : 'text-muted hover:text-foreground',
              )}
            >
              최근 {RANGES[key].label}
            </Link>
          ))}
        </nav>

        {/* KPI row */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile
            label="모델 호출"
            value={compact(s.calls)}
            sub={[
              s.retried > 0 ? `재시도 ${s.retried.toLocaleString()}건` : '재시도 없음',
              s.stopped > 0 ? `중지 ${s.stopped.toLocaleString()}건` : null,
            ].filter(Boolean).join(' · ')}
          />
          <Tile
            label="성공률"
            value={successRate == null ? '–' : `${successRate.toFixed(1)}%`}
            sub={`오류 ${s.errors.toLocaleString()}건`}
          />
          <Tile label="첫 토큰까지 (p50)" value={formatMs(s.ttftP50)} sub={`p95 ${formatMs(s.ttftP95)}`} />
          <Tile label="전체 응답 (p50)" value={formatMs(s.durationP50)} sub={`p95 ${formatMs(s.durationP95)}`} />
          <Tile
            label="입력 토큰"
            value={compact(s.inputTokens)}
            sub={s.success > 0 ? `호출당 평균 ${Math.round(s.inputTokens / s.success).toLocaleString()}` : undefined}
          />
          <Tile
            label="출력 토큰"
            value={compact(s.outputTokens)}
            sub={s.success > 0 ? `호출당 평균 ${Math.round(s.outputTokens / s.success).toLocaleString()}` : undefined}
          />
          <Tile
            label="추정 비용"
            value={`$${s.costUsd < 1 ? s.costUsd.toFixed(4) : s.costUsd.toFixed(2)}`}
            sub={`입력 $${INPUT_USD_PER_M} · 출력 $${OUTPUT_USD_PER_M} / 1M 토큰`}
          />
          <Tile
            label="호출당 비용"
            value={s.success > 0 ? `$${(s.costUsd / s.success).toFixed(5)}` : '–'}
            sub="정가 기준 추정"
          />
        </div>

        {s.calls === 0 ? (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-surface p-8 text-center text-sm text-muted">
            이 기간에 기록된 모델 호출이 없습니다. 채팅을 보내면 여기에 집계됩니다.
          </div>
        ) : (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <Card title="모델 호출 수" subtitle={`${range === '24h' ? '시간별' : '일별'} · 사용자가 중지한 답변은 성공에 포함`}>
                <Legend
                  items={[
                    { label: '성공', color: 'var(--series-1)' },
                    {
                      label: '오류',
                      color: 'var(--status-critical)',
                      icon: <AlertCircle size={12} aria-hidden className="text-muted" />,
                    },
                  ]}
                />
                <div className="mt-2">
                  <CallsChart buckets={buckets} range={range} />
                </div>
              </Card>
              <Card title="첫 토큰까지 걸린 시간" subtitle="요청 수신부터 첫 글자 전송까지 · 오류 제외">
                <Legend
                  items={[
                    { label: 'p50 (중앙값)', color: 'var(--series-1)', line: true },
                    { label: 'p95', color: 'var(--series-2)', line: true },
                  ]}
                />
                <div className="mt-2">
                  <LatencyChart buckets={buckets} range={range} />
                </div>
              </Card>
            </div>

            <details className="rounded-xl border border-[var(--border-subtle)] bg-surface">
              <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-foreground">차트 데이터 표로 보기</summary>
              <div className="overflow-x-auto border-t border-[var(--border-subtle)]">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className={th}>{range === '24h' ? '시간' : '날짜'}</th>
                      <th className={th}>성공</th>
                      <th className={th}>오류</th>
                      <th className={th}>첫 토큰 p50</th>
                      <th className={th}>첫 토큰 p95</th>
                    </tr>
                  </thead>
                  <tbody>
                    {buckets.map((b) => (
                      <tr key={b.start} className="border-t border-[var(--border-subtle)]">
                        <td className={td}>{bucketLabel(b.start, range, true)}</td>
                        <td className={td}>{b.success}</td>
                        <td className={td}>{b.errors}</td>
                        <td className={td}>{formatMs(b.ttftP50)}</td>
                        <td className={td}>{formatMs(b.ttftP95)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>

            <div className="grid gap-4 md:grid-cols-3">
              <Card title="오류 유형">
                {stats.errorsByCode.length === 0 ? (
                  <p className="text-xs text-muted">이 기간에 오류가 없습니다.</p>
                ) : (
                  <ul className="space-y-2">
                    {stats.errorsByCode.map((e) => (
                      <li key={e.code} className="flex items-center gap-2 text-xs">
                        <AlertCircle size={14} className="text-[var(--status-critical)] shrink-0" aria-hidden />
                        <span className="text-foreground">{ERROR_LABELS[e.code] ?? e.code}</span>
                        <span className="ml-auto font-semibold text-foreground tabular-nums">{e.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <div className="min-w-0 md:col-span-2">
                <Card title="최근 호출" subtitle="최신 15건">
                  <div className="-mx-4 overflow-x-auto">
                    <table className="w-full">
                      <thead>
                        <tr>
                          <th className={th}>시각</th>
                          <th className={th}>종류</th>
                          <th className={th}>결과</th>
                          <th className={th}>첫 토큰</th>
                          <th className={th}>전체</th>
                          <th className={th}>토큰 (입력/출력)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.recent.map((r) => (
                          <tr key={r.createdAt} className="border-t border-[var(--border-subtle)]">
                            <td className={td}>
                              {new Date(r.createdAt).toLocaleString('ko-KR', {
                                month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul',
                              })}
                            </td>
                            <td className={td}>{r.kind === 'regenerate' ? '재생성' : '메시지'}</td>
                            <td className={td}>
                              {r.status === 'success' ? (
                                <span>성공{r.retries > 0 ? ` (재시도 ${r.retries})` : ''}</span>
                              ) : r.status === 'stopped' ? (
                                <span>사용자 중지</span>
                              ) : (
                                <span className="inline-flex items-center gap-1">
                                  <AlertCircle size={12} className="text-[var(--status-critical)]" aria-hidden />
                                  {ERROR_LABELS[r.errorCode ?? 'INTERNAL'] ?? r.errorCode}
                                </span>
                              )}
                            </td>
                            <td className={td}>{formatMs(r.ttftMs)}</td>
                            <td className={td}>{formatMs(r.durationMs)}</td>
                            <td className={td}>
                              {r.inputTokens != null ? `${r.inputTokens.toLocaleString()} / ${(r.outputTokens ?? 0).toLocaleString()}` : '–'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </div>
            </div>
          </>
        )}

        <p className="text-xs text-muted">
          {new Date(stats.generatedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} 기준 · 비용은 공개 정가로 계산한 추정치이며 무료 사용량은 청구되지 않습니다.
        </p>
      </div>
    </main>
  );
}
