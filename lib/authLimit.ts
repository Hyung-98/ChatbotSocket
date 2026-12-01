import { prisma } from "@/lib/prisma";
import { readLimit } from "@/lib/rateLimit";

// Brute-force and abuse limits for the public sign-in page. Counts live in Postgres
// (AuthAttempt) because serverless instances don't share memory.

const MINUTE_MS = 60 * 1000;
const LOGIN_WINDOW_MS = 15 * MINUTE_MS;
const CREATE_WINDOW_MS = 60 * MINUTE_MS;
const RETENTION_MS = 24 * 60 * MINUTE_MS;

/** Failed sign-ins per email per 15 minutes. `0` disables. */
export const LOGIN_MAX_FAILURES = readLimit("LOGIN_MAX_FAILURES", 5);
/** Failed sign-ins per IP per 15 minutes, across all emails (password spraying). `0` disables. */
export const LOGIN_IP_MAX_FAILURES = readLimit("LOGIN_IP_MAX_FAILURES", 20);
/** Sign-ups per IP per hour. `0` disables. */
export const SIGNUP_IP_HOURLY_LIMIT = readLimit("SIGNUP_IP_HOURLY_LIMIT", 5);
/** Guest trials started per IP per hour; each one gets its own model-call allowance. `0` disables. */
export const GUEST_IP_HOURLY_LIMIT = readLimit("GUEST_IP_HOURLY_LIMIT", 10);

/** Thrown from `authorize`; NextAuth hands the message to the client as `result.error`. */
export const TOO_MANY_ATTEMPTS = "TOO_MANY_ATTEMPTS";

type HeaderSource = Headers | Record<string, string | string[] | undefined> | undefined;

function header(headers: HeaderSource, name: string): string | undefined {
  if (!headers) return undefined;
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** The caller's IP as reported by the platform proxy (Vercel sets x-forwarded-for). */
export function clientIp(headers: HeaderSource): string {
  const forwarded = header(headers, "x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || header(headers, "x-real-ip")?.trim() || "unknown";
}

const emailKey = (email: string) => `email:${email}`;
const ipKey = (ip: string) => `ip:${ip}`;

async function countSince(kind: string, key: string, windowMs: number): Promise<number> {
  return prisma.authAttempt.count({
    where: { kind, key, createdAt: { gte: new Date(Date.now() - windowMs) } },
  });
}

async function record(kind: string, keys: string[]): Promise<void> {
  await prisma.authAttempt.createMany({ data: keys.map((key) => ({ kind, key })) });
  await prisma.authAttempt.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - RETENTION_MS) } } });
}

/** Whether another sign-in may be tried for this email from this IP. */
export async function loginAllowed(email: string, ip: string): Promise<boolean> {
  const [byEmail, byIp] = await Promise.all([
    LOGIN_MAX_FAILURES > 0 ? countSince("login", emailKey(email), LOGIN_WINDOW_MS) : 0,
    LOGIN_IP_MAX_FAILURES > 0 ? countSince("login", ipKey(ip), LOGIN_WINDOW_MS) : 0,
  ]);
  return (
    (LOGIN_MAX_FAILURES === 0 || byEmail < LOGIN_MAX_FAILURES) &&
    (LOGIN_IP_MAX_FAILURES === 0 || byIp < LOGIN_IP_MAX_FAILURES)
  );
}

export async function recordLoginFailure(email: string, ip: string): Promise<void> {
  await record("login", [emailKey(email), ipKey(ip)]);
}

/**
 * Checks the hourly per-IP limit for creating an account (sign-up or guest trial) and,
 * if allowed, counts this attempt. Concurrent requests can overshoot by one or two.
 */
export async function consumeCreateAttempt(kind: "signup" | "guest", ip: string): Promise<boolean> {
  const limit = kind === "signup" ? SIGNUP_IP_HOURLY_LIMIT : GUEST_IP_HOURLY_LIMIT;
  if (limit === 0) return true;
  if ((await countSince(kind, ipKey(ip), CREATE_WINDOW_MS)) >= limit) return false;
  await record(kind, [ipKey(ip)]);
  return true;
}
