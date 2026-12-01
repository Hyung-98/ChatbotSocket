import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  chatUsage: {
    count: vi.fn(),
    create: vi.fn(),
  },
};
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

// Limits are read from env at import time.
async function load(env: Record<string, string> = {}) {
  vi.resetModules();
  for (const name of ["USER_DAILY_LIMIT", "GUEST_DAILY_LIMIT", "GLOBAL_DAILY_LIMIT"]) {
    vi.stubEnv(name, env[name] ?? "");
  }
  return import("@/lib/rateLimit");
}

/** count() is called with a userId filter for the per-user count and without one for the global count. */
function counts(user: number, global: number) {
  prismaMock.chatUsage.count.mockImplementation(async ({ where }: { where: { userId?: string } }) =>
    where.userId ? user : global,
  );
}

const meta = { kind: "chat" as const, model: "test-model" };

afterEach(() => {
  vi.unstubAllEnvs();
  prismaMock.chatUsage.count.mockReset();
  prismaMock.chatUsage.create.mockReset();
});

describe("consumeChatUsage", () => {
  it("records a pending usage row with kind and model and returns its id", async () => {
    const { consumeChatUsage } = await load();
    counts(0, 0);
    prismaMock.chatUsage.create.mockResolvedValue({ id: "usage-1" });
    await expect(consumeChatUsage("u1", false, meta)).resolves.toEqual({ ok: true, usageId: "usage-1" });
    expect(prismaMock.chatUsage.create).toHaveBeenCalledWith({
      data: { userId: "u1", kind: "chat", model: "test-model" },
    });
  });

  it("applies the default per-user limit of 30 in the rolling window", async () => {
    const { consumeChatUsage } = await load();
    counts(30, 30);
    const result = await consumeChatUsage("u1", false, meta);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("30회") });
    expect(prismaMock.chatUsage.create).not.toHaveBeenCalled();
  });

  it("gives guests their own lower limit and a sign-up hint", async () => {
    const { consumeChatUsage } = await load();
    counts(10, 10);
    const result = await consumeChatUsage("g1", true, meta);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("게스트 체험 한도(10회)") });
  });

  it("applies the global limit across users", async () => {
    const { consumeChatUsage } = await load({ GLOBAL_DAILY_LIMIT: "100" });
    counts(0, 100);
    const result = await consumeChatUsage("u1", false, meta);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("전체 사용량") });
  });

  it("treats 0 as no limit and skips the count query", async () => {
    const { consumeChatUsage } = await load({ USER_DAILY_LIMIT: "0", GLOBAL_DAILY_LIMIT: "0" });
    prismaMock.chatUsage.create.mockResolvedValue({ id: "u" });
    await expect(consumeChatUsage("u1", false, meta)).resolves.toMatchObject({ ok: true });
    expect(prismaMock.chatUsage.count).not.toHaveBeenCalled();
  });

  it("ignores invalid limit values and keeps the default", async () => {
    const { USER_DAILY_LIMIT, GUEST_DAILY_LIMIT } = await load({ USER_DAILY_LIMIT: "abc", GUEST_DAILY_LIMIT: "-5" });
    expect(USER_DAILY_LIMIT).toBe(30);
    expect(GUEST_DAILY_LIMIT).toBe(10);
  });

  it("only counts usage from the last 24 hours", async () => {
    const { consumeChatUsage } = await load();
    counts(0, 0);
    prismaMock.chatUsage.create.mockResolvedValue({ id: "u" });
    const before = Date.now();
    await consumeChatUsage("u1", false, meta);
    const since: Date = prismaMock.chatUsage.count.mock.calls[0][0].where.createdAt.gte;
    expect(before - since.getTime()).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000 - 1000);
    expect(before - since.getTime()).toBeLessThanOrEqual(24 * 60 * 60 * 1000 + 1000);
  });
});
