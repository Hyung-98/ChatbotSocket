import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { userExists } from "@/lib/session";
import { SESSION_COOKIE_NAME, USE_SECURE_COOKIES } from "@/lib/authCookies";

export const dynamic = "force-dynamic";

/**
 * Signs out a session whose user no longer exists and redirects to /login.
 * Pages send the browser here (lib/session.ts) because Server Components can't change
 * cookies. A session for a user that still exists is left alone, so a link to this URL
 * can't be used to sign someone out.
 */
export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id;

  if (userId && (await userExists(userId))) {
    return NextResponse.redirect(new URL("/", request.url));
  }

  const response = NextResponse.redirect(new URL("/login", request.url));
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    path: "/",
    maxAge: 0,
    httpOnly: true,
    sameSite: "lax",
    secure: USE_SECURE_COOKIES,
  });
  return response;
}
