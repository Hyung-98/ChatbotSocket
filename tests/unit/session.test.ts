import { afterEach, describe, expect, it, vi } from "vitest";

const { getServerSession, findUnique } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  findUnique: vi.fn(),
}));
vi.mock("next-auth/next", () => ({ getServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique } } }));

import { getApiSession } from "@/lib/session";

afterEach(() => {
  getServerSession.mockReset();
  findUnique.mockReset();
});

describe("getApiSession", () => {
  it("returns the session when its user exists", async () => {
    const session = { user: { id: "u1" } };
    getServerSession.mockResolvedValue(session);
    findUnique.mockResolvedValue({ id: "u1" });
    await expect(getApiSession()).resolves.toBe(session);
  });

  it("returns null without a session or user id (e.g. an expired guest)", async () => {
    getServerSession.mockResolvedValue(null);
    await expect(getApiSession()).resolves.toBeNull();
    getServerSession.mockResolvedValue({ user: {} });
    await expect(getApiSession()).resolves.toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("returns null when the session's user was deleted", async () => {
    getServerSession.mockResolvedValue({ user: { id: "gone" } });
    findUnique.mockResolvedValue(null);
    await expect(getApiSession()).resolves.toBeNull();
  });
});
