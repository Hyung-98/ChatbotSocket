// Session cookie settings shared by NextAuth (lib/auth.ts) and the edge middleware.
// Kept in its own file because middleware runs on the edge and must not import Prisma.
//
// Why this exists: left to itself, NextAuth picks the cookie name in two different ways.
// The server decides from the request (on Vercel always https, so "__Secure-…"), while
// the middleware decides from NEXTAUTH_URL. With NEXTAUTH_URL set to an http:// URL on
// Vercel the two disagree: the middleware never sees the session and sends "/" to the
// login page, the login page sees it and sends the user back to "/", forever.

/** Secure cookies on Vercel (always https) or when NEXTAUTH_URL is https. */
export const USE_SECURE_COOKIES =
  Boolean(process.env.VERCEL) || (process.env.NEXTAUTH_URL ?? "").startsWith("https://");

export const SESSION_COOKIE_NAME = USE_SECURE_COOKIES
  ? "__Secure-next-auth.session-token"
  : "next-auth.session-token";
