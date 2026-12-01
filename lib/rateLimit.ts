import { prisma } from "@/lib/prisma";

const WINDOW_MS = 24 * 60 * 60 * 1000;

export function readLimit(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

/** Per-user model calls per rolling 24h. `0` disables the limit. */
export const USER_DAILY_LIMIT = readLimit("USER_DAILY_LIMIT", 30);
/** Per-guest model calls per rolling 24h (guest trial accounts). `0` disables the limit. */
export const GUEST_DAILY_LIMIT = readLimit("GUEST_DAILY_LIMIT", 10);
/** Model calls per rolling 24h across all users (guards against sign-up farming). `0` disables. */
export const GLOBAL_DAILY_LIMIT = readLimit("GLOBAL_DAILY_LIMIT", 500);

export type UsageCheck = { ok: true; usageId: string } | { ok: false; error: string };

export interface UsageMeta {
  kind: "chat" | "regenerate";
  model: string;
}

/**
 * Checks the rolling 24h limits and, if allowed, records one usage for the user.
 * Concurrent requests can overshoot by a request or two, which is fine for a demo budget guard.
 */
export async function consumeChatUsage(
  userId: string,
  isGuest: boolean,
  meta: UsageMeta,
): Promise<UsageCheck> {
  const since = new Date(Date.now() - WINDOW_MS);
  const userLimit = isGuest ? GUEST_DAILY_LIMIT : USER_DAILY_LIMIT;

  const [userCount, globalCount] = await Promise.all([
    userLimit > 0
      ? prisma.chatUsage.count({ where: { userId, createdAt: { gte: since } } })
      : Promise.resolve(0),
    GLOBAL_DAILY_LIMIT > 0
      ? prisma.chatUsage.count({ where: { createdAt: { gte: since } } })
      : Promise.resolve(0),
  ]);

  if (userLimit > 0 && userCount >= userLimit) {
    return {
      ok: false,
      error: isGuest
        ? `게스트 체험 한도(${userLimit}회)를 모두 사용했습니다. 회원가입하면 더 사용할 수 있습니다.`
        : `24시간 사용 한도(${userLimit}회)를 모두 사용했습니다. 나중에 다시 시도해주세요.`,
    };
  }
  if (GLOBAL_DAILY_LIMIT > 0 && globalCount >= GLOBAL_DAILY_LIMIT) {
    return {
      ok: false,
      error: "데모 서비스의 오늘 전체 사용량이 소진되었습니다. 나중에 다시 시도해주세요.",
    };
  }

  // The row is created as "pending"; /api/chat fills in its metrics when the call ends.
  const row = await prisma.chatUsage.create({ data: { userId, kind: meta.kind, model: meta.model } });
  return { ok: true, usageId: row.id };
}
