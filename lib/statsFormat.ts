// Formatting helpers shared by the /stats server page and its client charts.
import type { RangeKey } from '@/lib/stats';

const TZ = 'Asia/Seoul';

/** Bucket label in KST: "12/1" for days, "14시" for hours ("12/1 14시" when long). */
export function bucketLabel(iso: string, range: RangeKey, long = false): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23', timeZone: TZ })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  const day = `${parts.month}/${parts.day}`;
  if (range !== '24h') return day;
  return long ? `${day} ${parts.hour}시` : `${parts.hour}시`;
}

export function formatMs(ms: number | null): string {
  if (ms == null) return '–';
  return ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)}초` : `${ms}ms`;
}
