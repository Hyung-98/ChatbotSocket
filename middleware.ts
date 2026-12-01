import { withAuth } from 'next-auth/middleware';

export default withAuth({
  // Require a user id, not just a token: an expired guest token keeps no id (lib/auth.ts).
  callbacks: { authorized: ({ token }) => Boolean(token?.id) },
});

export const config = {
  matcher: [
    '/((?!login|api/auth|api/health|_next/static|_next/image|favicon\\.ico).*)',
  ],
};
