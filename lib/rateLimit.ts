import { prisma } from "@/lib/prisma";

const WINDOW_MS = 24 * 60 * 60 * 1000;

function readLimit(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

/** Per-user model calls per rolling 24h. `0` disables the limit. */
export const USER_DAILY_LIMIT = readLimit("USER_DAILY_LIMIT", 30);
/** Model calls per rolling 24h across all users (guards against sign-up farming). `0` disables. */
export const GLOBAL_DAILY_LIMIT = readLimit("GLOBAL_DAILY_LIMIT", 500);

export type UsageCheck = { ok: true } | { ok: false; error: string };

/**
 * Checks the rolling 24h limits and, if allowed, records one usage for the user.
 * Concurrent requests can overshoot by a request or two, which is fine for a demo budget guard.
 */
export async function consumeChatUsage(userId: string): Promise<UsageCheck> {
  const since = new Date(Date.now() - WINDOW_MS);

  const [userCount, globalCount] = await Promise.all([
    USER_DAILY_LIMIT > 0
      ? prisma.chatUsage.count({ where: { userId, createdAt: { gte: since } } })
      : Promise.resolve(0),
    GLOBAL_DAILY_LIMIT > 0
      ? prisma.chatUsage.count({ where: { createdAt: { gte: since } } })
      : Promise.resolve(0),
  ]);

  if (USER_DAILY_LIMIT > 0 && userCount >= USER_DAILY_LIMIT) {
    return {
      ok: false,
      error: `24시간 사용 한도(${USER_DAILY_LIMIT}회)를 모두 사용했습니다. 나중에 다시 시도해주세요.`,
    };
  }
  if (GLOBAL_DAILY_LIMIT > 0 && globalCount >= GLOBAL_DAILY_LIMIT) {
    return {
      ok: false,
      error: "데모 서비스의 오늘 전체 사용량이 소진되었습니다. 나중에 다시 시도해주세요.",
    };
  }

  await prisma.chatUsage.create({ data: { userId } });
  return { ok: true };
}
