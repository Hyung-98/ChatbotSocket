import { withAuth } from 'next-auth/middleware';
import { SESSION_COOKIE_NAME } from '@/lib/authCookies';

export default withAuth({
  // Read the same cookie the server writes (lib/authCookies.ts); otherwise the middleware
  // and the login page can disagree about the session and redirect each other forever.
  cookies: { sessionToken: { name: SESSION_COOKIE_NAME } },
  // Go straight to our login page instead of via /api/auth/signin.
  pages: { signIn: '/login' },
  callbacks: {
    // Require a user id, not just a token: an expired guest token keeps no id (lib/auth.ts).
    authorized: ({ token }) => Boolean(token?.id),
  },
});

export const config = {
  matcher: [
    '/((?!login|api/auth|api/health|_next/static|_next/image|favicon\\.ico).*)',
  ],
};
