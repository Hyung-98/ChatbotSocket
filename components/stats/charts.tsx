'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { RangeKey, StatsBucket } from '@/lib/stats';
import { bucketLabel, formatMs } from '@/lib/statsFormat';

// Small hand-rolled SVG charts for the /stats dashboard (no chart library).
// Specs: <=24px bars with a 4px rounded top, 2px surface gap between stacked
// segments, 2px lines, >=8px end markers with a surface ring, hairline grid,
// hover tooltip on every chart, legend + table view alongside.

const HEIGHT = 200;
const PAD = { top: 12, right: 44, bottom: 24, left: 40 };

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Clean axis maximum and ticks (0 and 3 more steps). */
function niceTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / 3;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough) ?? rough;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(Math.round(v * 1000) / 1000);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

const formatAxisMs = (v: number) => (v >= 1000 ? `${v / 1000}s` : `${v}`);

function labelEvery(n: number, width: number): number {
  const fits = Math.max(1, Math.floor((width - PAD.left - PAD.right) / 44));
  return Math.max(1, Math.ceil(n / fits));
}

function Tooltip({ x, width, children }: { x: number; width: number; children: ReactNode }) {
  const left = Math.min(Math.max(x - 80, 0), Math.max(width - 160, 0));
  return (
    <div
      role="status"
      className="pointer-events-none absolute top-0 z-10 w-40 rounded-lg border border-[var(--border-subtle)] bg-surface px-3 py-2 text-xs shadow-md"
      style={{ left }}
    >
      {children}
    </div>
  );
}

function TooltipRow({ color, label, value, line }: { color: string; label: string; value: string; line?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span
        aria-hidden
        className={line ? 'h-0.5 w-3 rounded-full' : 'h-2 w-2 rounded-sm'}
        style={{ background: color }}
      />
      <span className="text-muted">{label}</span>
      <span className="ml-auto font-semibold text-foreground">{value}</span>
    </div>
  );
}

function Grid({ ticks, y, width, format }: { ticks: number[]; y: (v: number) => number; width: number; format: (v: number) => string }) {
  return (
    <g>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" strokeWidth={1} />
          <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--text-muted)">
            {format(t)}
          </text>
        </g>
      ))}
    </g>
  );
}

function XLabels({ buckets, range, x, width }: { buckets: StatsBucket[]; range: RangeKey; x: (i: number) => number; width: number }) {
  const every = labelEvery(buckets.length, width);
  return (
    <g>
      {buckets.map((b, i) =>
        (buckets.length - 1 - i) % every === 0 ? (
          <text key={b.start} x={x(i)} y={HEIGHT - 6} textAnchor="middle" fontSize={11} fill="var(--text-muted)">
            {bucketLabel(b.start, range)}
          </text>
        ) : null,
      )}
    </g>
  );
}

/** Stacked columns: successful calls with errors on top. */
export function CallsChart({ buckets, range }: { buckets: StatsBucket[]; range: RangeKey }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = buckets.length;
  const ticks = niceTicks(Math.max(...buckets.map((b) => b.success + b.errors), 0));
  const max = ticks[ticks.length - 1];
  const plotW = width - PAD.left - PAD.right;
  const band = plotW / Math.max(n, 1);
  const barW = Math.max(2, Math.min(24, band * 0.6));
  const x = (i: number) => PAD.left + band * (i + 0.5);
  const y = (v: number) => PAD.top + (HEIGHT - PAD.top - PAD.bottom) * (1 - v / max);

  // Column path with a 4px rounded top, square at the bottom.
  const column = (cx: number, top: number, bottom: number, rounded: boolean) => {
    const h = bottom - top;
    if (h <= 0) return '';
    const r = rounded ? Math.min(4, h, barW / 2) : 0;
    const l = cx - barW / 2;
    const rt = cx + barW / 2;
    return `M${l},${bottom}V${top + r}Q${l},${top} ${l + r},${top}H${rt - r}Q${rt},${top} ${rt},${top + r}V${bottom}Z`;
  };

  return (
    <div ref={ref} className="relative" onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} role="img" aria-label="시간대별 모델 호출 수 (성공, 오류)">
          <Grid ticks={ticks} y={y} width={width} format={(v) => v.toLocaleString()} />
          {buckets.map((b, i) => {
            const base = y(0);
            const sTop = y(b.success);
            const eTop = y(b.success + b.errors);
            const gap = b.success > 0 && b.errors > 0 ? 2 : 0;
            return (
              <g key={b.start} opacity={hover === null || hover === i ? 1 : 0.55}>
                <path d={column(x(i), sTop, base, b.errors === 0)} fill="var(--series-1)" />
                <path d={column(x(i), eTop, sTop - gap, true)} fill="var(--status-critical)" />
                <rect
                  x={x(i) - band / 2}
                  y={PAD.top}
                  width={band}
                  height={HEIGHT - PAD.top - PAD.bottom}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${bucketLabel(b.start, range, true)}: 성공 ${b.success}, 오류 ${b.errors}`}
                  onPointerEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                />
              </g>
            );
          })}
          <line x1={PAD.left} x2={width - PAD.right} y1={y(0)} y2={y(0)} stroke="var(--border-subtle)" strokeWidth={1} />
          <XLabels buckets={buckets} range={range} x={x} width={width} />
        </svg>
      )}
      {hover !== null && buckets[hover] && (
        <Tooltip x={x(hover)} width={width}>
          <p className="mb-1 text-muted">{bucketLabel(buckets[hover].start, range, true)}</p>
          <TooltipRow color="var(--series-1)" label="성공" value={buckets[hover].success.toLocaleString()} />
          <TooltipRow color="var(--status-critical)" label="오류" value={buckets[hover].errors.toLocaleString()} />
        </Tooltip>
      )}
    </div>
  );
}

/** Time to first token, p50 and p95 per bucket (successful calls only). */
export function LatencyChart({ buckets, range }: { buckets: StatsBucket[]; range: RangeKey }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = buckets.length;
  const ticks = niceTicks(Math.max(...buckets.map((b) => b.ttftP95 ?? 0), 0));
  const max = ticks[ticks.length - 1];
  const plotW = width - PAD.left - PAD.right;
  const x = (i: number) => PAD.left + (n <= 1 ? plotW / 2 : (plotW * i) / (n - 1));
  const y = (v: number) => PAD.top + (HEIGHT - PAD.top - PAD.bottom) * (1 - v / max);

  const series = [
    { key: 'ttftP50' as const, label: 'p50', color: 'var(--series-1)' },
    { key: 'ttftP95' as const, label: 'p95', color: 'var(--series-2)' },
  ];

  // Lines break over buckets with no successful calls.
  const path = (key: 'ttftP50' | 'ttftP95') => {
    let d = '';
    let pen = false;
    buckets.forEach((b, i) => {
      const v = b[key];
      if (v == null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i)},${y(v)}`;
      pen = true;
    });
    return d;
  };
  const lastIndex = (key: 'ttftP50' | 'ttftP95') => {
    for (let i = n - 1; i >= 0; i--) if (buckets[i][key] != null) return i;
    return -1;
  };

  // Sparse data (many empty buckets) reads better as dots than as broken line fragments.
  const sparse = buckets.filter((b) => b.ttftP50 != null).length < n * 0.6;
  // End labels only when they don't collide; otherwise the legend carries identity.
  const ends = series.map((s) => {
    const i = lastIndex(s.key);
    return i >= 0 ? y(buckets[i][s.key] as number) : null;
  });
  const showEndLabels = ends.every((v) => v != null) && Math.abs((ends[0] as number) - (ends[1] as number)) >= 14;

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = e.clientX - rect.left;
    const i = n <= 1 ? 0 : Math.round((rel / rect.width) * (n - 1));
    setHover(Math.min(Math.max(i, 0), n - 1));
  };

  return (
    <div ref={ref} className="relative" onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} role="img" aria-label="첫 토큰까지 걸린 시간 p50, p95">
          <Grid ticks={ticks} y={y} width={width} format={formatAxisMs} />
          <line x1={PAD.left} x2={width - PAD.right} y1={y(0)} y2={y(0)} stroke="var(--border-subtle)" strokeWidth={1} />
          {hover !== null && (
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={y(0)} stroke="var(--text-muted)" strokeWidth={1} />
          )}
          {/* Draw p95 first so p50 stays visible where they coincide. */}
          {[...series].reverse().map((s) => {
            const li = lastIndex(s.key);
            const lv = li >= 0 ? buckets[li][s.key] : null;
            return (
              <g key={s.key}>
                <path d={path(s.key)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {/* Isolated points (single bucket with data) still need a visible mark. */}
                {buckets.map((b, i) => {
                  const v = b[s.key];
                  const isolated = v != null && buckets[i - 1]?.[s.key] == null && buckets[i + 1]?.[s.key] == null;
                  const show = sparse || isolated || i === li || hover === i;
                  return show && v != null ? (
                    <circle key={i} cx={x(i)} cy={y(v)} r={4} fill={s.color} stroke="var(--bg-surface)" strokeWidth={2} />
                  ) : null;
                })}
                {showEndLabels && lv != null && (
                  <text x={x(li) + 8} y={y(lv)} dy="0.32em" fontSize={11} fill="var(--text-muted)">
                    {s.label}
                  </text>
                )}
              </g>
            );
          })}
          <XLabels buckets={buckets} range={range} x={x} width={width} />
          <rect
            x={PAD.left}
            y={PAD.top}
            width={Math.max(plotW, 0)}
            height={HEIGHT - PAD.top - PAD.bottom}
            fill="transparent"
            onPointerMove={onMove}
          />
        </svg>
      )}
      {hover !== null && buckets[hover] && (
        <Tooltip x={x(hover)} width={width}>
          <p className="mb-1 text-muted">{bucketLabel(buckets[hover].start, range, true)}</p>
          {series.map((s) => (
            <TooltipRow key={s.key} line color={s.color} label={s.label} value={formatMs(buckets[hover][s.key])} />
          ))}
        </Tooltip>
      )}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; line?: boolean; icon?: ReactNode }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
      {items.map((it) => (
        <span key={it.label} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={it.line ? 'h-0.5 w-3 rounded-full' : 'h-2.5 w-2.5 rounded-sm'}
            style={{ background: it.color }}
          />
          {it.icon}
          {it.label}
        </span>
      ))}
    </div>
  );
}
