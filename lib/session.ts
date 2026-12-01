import { getServerSession } from "next-auth/next";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/** Route that clears a session whose user no longer exists, then sends the browser to /login. */
export const CLEAR_SESSION_PATH = "/api/session/clear";

/** Whether the user behind a session still exists (e.g. not removed by a DB reset or guest cleanup). */
export async function userExists(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  return user !== null;
}

/**
 * For server-rendered pages: returns the signed-in user's id, or redirects.
 * - No session: to /login.
 * - Session for a user that no longer exists: to CLEAR_SESSION_PATH, which drops the
 *   cookie (a JWT stays valid after its user is deleted, and pages would otherwise fail
 *   on foreign keys when creating data for it).
 */
export async function requireUserId(): Promise<string> {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id;
  if (!userId) redirect("/login");
  if (!(await userExists(userId))) redirect(CLEAR_SESSION_PATH);
  return userId;
}
