import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";

const HOUR_MS = 60 * 60 * 1000;

/** How long a guest can use the app after starting a trial. */
export const GUEST_SESSION_MS = 24 * HOUR_MS;

/**
 * Guest accounts (and their conversations) are deleted after this long. It is longer
 * than the session so that a guest's usage rows are already outside the rolling 24h
 * window when they are deleted, keeping the global usage count accurate.
 */
const GUEST_RETENTION_MS = 2 * GUEST_SESSION_MS;

/** Deletes expired guest accounts with their conversations, messages and usage rows. */
export async function cleanupExpiredGuests(): Promise<void> {
  const cutoff = new Date(Date.now() - GUEST_RETENTION_MS);
  const expired = { isGuest: true, createdAt: { lt: cutoff } };
  // Conversation.userId is ON DELETE SET NULL, so delete conversations explicitly first.
  await prisma.$transaction([
    prisma.conversation.deleteMany({ where: { user: expired } }),
    prisma.user.deleteMany({ where: expired }),
  ]);
}

/** Creates a new throwaway guest account. Also prunes expired guests opportunistically. */
export async function createGuestUser() {
  await cleanupExpiredGuests().catch((err) => console.error("Guest cleanup failed:", err));

  const suffix = randomBytes(6).toString("hex");
  return prisma.user.create({
    data: {
      name: "게스트",
      email: `guest-${suffix}@guest.local`,
      isGuest: true,
    },
  });
}
