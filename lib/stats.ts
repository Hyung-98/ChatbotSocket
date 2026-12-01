import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

// Aggregates for the /stats observability dashboard. Everything here is aggregate,
// model-call level data from ChatUsage; no user ids, emails or message content.

export const RANGES = {
  "24h": { label: "24시간", interval: "24 hours", bucket: "hour", buckets: 24 },
  "7d": { label: "7일", interval: "7 days", bucket: "day", buckets: 7 },
  "30d": { label: "30일", interval: "30 days", bucket: "day", buckets: 30 },
} as const;
export type RangeKey = keyof typeof RANGES;

export function parseRange(value: string | undefined): RangeKey {
  return value && value in RANGES ? (value as RangeKey) : "7d";
}

/** Buckets are computed in this time zone so "per day" matches the viewer's calendar. */
const TZ = "Asia/Seoul";

/**
 * Estimated list price in USD per 1M tokens. Defaults are gemini-3.5-flash-lite's published
 * paid text rates (input $0.30, output $2.50) at the time of writing; set the env vars when
 * GEMINI_MODEL or the prices change. This is an estimate (free-tier usage is not billed).
 */
function price(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 && process.env[name]?.trim() ? n : fallback;
}
export const INPUT_USD_PER_M = price("GEMINI_INPUT_USD_PER_M", 0.3);
export const OUTPUT_USD_PER_M = price("GEMINI_OUTPUT_USD_PER_M", 2.5);

export interface StatsSummary {
  calls: number;
  success: number;
  errors: number;
  /** Stopped by the user; counted as calls, not as errors. */
  stopped: number;
  retried: number;
  ttftP50: number | null;
  ttftP95: number | null;
  durationP50: number | null;
  durationP95: number | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface StatsBucket {
  /** ISO timestamp of the bucket start (in TZ, serialized as UTC). */
  start: string;
  success: number;
  errors: number;
  ttftP50: number | null;
  ttftP95: number | null;
}

export interface RecentCall {
  createdAt: string;
  kind: string;
  model: string | null;
  status: string;
  errorCode: string | null;
  ttftMs: number | null;
  durationMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  retries: number;
}

export interface Stats {
  range: RangeKey;
  generatedAt: string;
  summary: StatsSummary;
  buckets: StatsBucket[];
  errorsByCode: { code: string; count: number }[];
  recent: RecentCall[];
}

const num = (v: unknown): number => (v == null ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v == null ? null : Math.round(Number(v)));

export async function getStats(range: RangeKey): Promise<Stats> {
  const { interval, bucket, buckets } = RANGES[range];
  const since = Prisma.sql`(now() AT TIME ZONE 'UTC') - ${interval}::interval`;
  // Only finished calls count; "pending" (in flight) and "unknown" (pre-metrics) rows are excluded.
  const finished = Prisma.sql`"status" IN ('success', 'error', 'stopped')`;

  const [summaryRows, bucketRows, errorRows, recentRows] = await Promise.all([
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT
        count(*) AS calls,
        count(*) FILTER (WHERE "status" = 'success') AS success,
        count(*) FILTER (WHERE "status" = 'error') AS errors,
        count(*) FILTER (WHERE "status" = 'stopped') AS stopped,
        count(*) FILTER (WHERE "retries" > 0) AS retried,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY "ttftMs") FILTER (WHERE "status" IN ('success', 'stopped')) AS ttft_p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY "ttftMs") FILTER (WHERE "status" IN ('success', 'stopped')) AS ttft_p95,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY "durationMs") FILTER (WHERE "status" = 'success') AS dur_p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY "durationMs") FILTER (WHERE "status" = 'success') AS dur_p95,
        coalesce(sum("inputTokens"), 0) AS input_tokens,
        coalesce(sum("outputTokens"), 0) AS output_tokens
      FROM "ChatUsage"
      WHERE "createdAt" >= ${since} AND ${finished}`,
    prisma.$queryRaw<Record<string, unknown>[]>`
      WITH series AS (
        SELECT generate_series(
          date_trunc(${bucket}, now() AT TIME ZONE ${TZ}) - (${buckets - 1} * ('1 ' || ${bucket})::interval),
          date_trunc(${bucket}, now() AT TIME ZONE ${TZ}),
          ('1 ' || ${bucket})::interval
        ) AS bucket
      ),
      calls AS (
        SELECT date_trunc(${bucket}, "createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${TZ}) AS bucket, "status", "ttftMs"
        FROM "ChatUsage"
        WHERE "createdAt" >= ${since} AND ${finished}
      )
      SELECT
        s.bucket AT TIME ZONE ${TZ} AS start,
        count(c.*) FILTER (WHERE c."status" IN ('success', 'stopped')) AS success,
        count(c.*) FILTER (WHERE c."status" = 'error') AS errors,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY c."ttftMs") FILTER (WHERE c."status" IN ('success', 'stopped')) AS ttft_p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY c."ttftMs") FILTER (WHERE c."status" IN ('success', 'stopped')) AS ttft_p95
      FROM series s
      LEFT JOIN calls c ON c.bucket = s.bucket
      GROUP BY s.bucket
      ORDER BY s.bucket`,
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT coalesce("errorCode", 'INTERNAL') AS code, count(*) AS count
      FROM "ChatUsage"
      WHERE "createdAt" >= ${since} AND "status" = 'error'
      GROUP BY 1
      ORDER BY 2 DESC`,
    prisma.chatUsage.findMany({
      where: { createdAt: { gte: new Date(Date.now() - rangeMs(range)) }, status: { in: ["success", "error", "stopped"] } },
      orderBy: { createdAt: "desc" },
      take: 15,
      select: {
        createdAt: true, kind: true, model: true, status: true, errorCode: true,
        ttftMs: true, durationMs: true, inputTokens: true, outputTokens: true, retries: true,
      },
    }),
  ]);

  const s = summaryRows[0] ?? {};
  const inputTokens = num(s.input_tokens);
  const outputTokens = num(s.output_tokens);

  return {
    range,
    generatedAt: new Date().toISOString(),
    summary: {
      calls: num(s.calls),
      success: num(s.success),
      errors: num(s.errors),
      stopped: num(s.stopped),
      retried: num(s.retried),
      ttftP50: numOrNull(s.ttft_p50),
      ttftP95: numOrNull(s.ttft_p95),
      durationP50: numOrNull(s.dur_p50),
      durationP95: numOrNull(s.dur_p95),
      inputTokens,
      outputTokens,
      costUsd: (inputTokens * INPUT_USD_PER_M + outputTokens * OUTPUT_USD_PER_M) / 1_000_000,
    },
    buckets: bucketRows.map((r) => ({
      start: new Date(r.start as Date).toISOString(),
      success: num(r.success),
      errors: num(r.errors),
      ttftP50: numOrNull(r.ttft_p50),
      ttftP95: numOrNull(r.ttft_p95),
    })),
    errorsByCode: errorRows.map((r) => ({ code: String(r.code), count: num(r.count) })),
    recent: recentRows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
  };
}

function rangeMs(range: RangeKey): number {
  const hour = 60 * 60 * 1000;
  return range === "24h" ? 24 * hour : range === "7d" ? 7 * 24 * hour : 30 * 24 * hour;
}
