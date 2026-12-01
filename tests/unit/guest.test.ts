import { afterEach, describe, expect, it, vi } from "vitest";

// vi.mock is hoisted above imports, so the mock object must be hoisted too.
const prismaMock = vi.hoisted(() => ({
  $transaction: vi.fn(async (ops: unknown[]) => ops),
  conversation: { deleteMany: vi.fn((args: unknown) => ({ op: "conversation.deleteMany", args })) },
  user: {
    deleteMany: vi.fn((args: unknown) => ({ op: "user.deleteMany", args })),
    create: vi.fn(async ({ data }: { data: object }) => ({ id: "guest-1", ...data })),
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { cleanupExpiredGuests, createGuestUser, GUEST_SESSION_MS } from "@/lib/guest";

afterEach(() => vi.clearAllMocks());

describe("guest accounts", () => {
  it("sessions last 24 hours", () => {
    expect(GUEST_SESSION_MS).toBe(24 * 60 * 60 * 1000);
  });

  it("deletes expired guests' conversations before the guests themselves, in one transaction", async () => {
    await cleanupExpiredGuests();
    const [ops] = prismaMock.$transaction.mock.calls[0] as [Array<{ op: string }>];
    // Conversation.userId is ON DELETE SET NULL, so conversations must go first and explicitly.
    expect(ops.map((o) => o.op)).toEqual(["conversation.deleteMany", "user.deleteMany"]);
  });

  it("only removes guests older than 48 hours (twice the session), never regular users", async () => {
    const now = Date.now();
    await cleanupExpiredGuests();
    const { where } = prismaMock.user.deleteMany.mock.calls[0][0] as {
      where: { isGuest: boolean; createdAt: { lt: Date } };
    };
    expect(where.isGuest).toBe(true);
    expect(now - where.createdAt.lt.getTime()).toBeGreaterThanOrEqual(48 * 60 * 60 * 1000 - 1000);
    expect(prismaMock.conversation.deleteMany.mock.calls[0][0]).toEqual({ where: { user: where } });
  });

  it("creates a guest with a unique throwaway email", async () => {
    await createGuestUser();
    await createGuestUser();
    const emails = prismaMock.user.create.mock.calls.map(([{ data }]) => (data as { email: string }).email);
    expect(emails[0]).toMatch(/^guest-[0-9a-f]{12}@guest\.local$/);
    expect(emails[0]).not.toBe(emails[1]);
    expect(prismaMock.user.create.mock.calls[0][0].data).toMatchObject({ isGuest: true, name: "게스트" });
  });

  it("still creates the guest when cleanup fails", async () => {
    prismaMock.$transaction.mockRejectedValueOnce(new Error("db hiccup"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(createGuestUser()).resolves.toMatchObject({ id: "guest-1" });
  });
});
