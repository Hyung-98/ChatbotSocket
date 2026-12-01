import type { AuthOptions } from 'next-auth';
import type { Adapter, AdapterUser, AdapterSession, AdapterAccount } from 'next-auth/adapters';
import CredentialsProvider from 'next-auth/providers/credentials';
import GitHubProvider from 'next-auth/providers/github';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { createGuestUser, GUEST_SESSION_MS } from '@/lib/guest';
import { USE_SECURE_COOKIES } from '@/lib/authCookies';
import { clientIp, consumeCreateAttempt, loginAllowed, recordLoginFailure, TOO_MANY_ATTEMPTS } from '@/lib/authLimit';
import { normalizeEmail } from '@/lib/authValidation';

/** GitHub sign-in is offered only when its OAuth app is configured. */
export const GITHUB_ENABLED = Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);

/** Compared against when the email has no password, so a miss takes as long as a wrong password. */
const DUMMY_HASH = '$2b$12$vTG8pldDmyI/et8QhyTg0u7uHRSLNAxZ6ll.e5Q0KL9mARtusQPWK';

// ---------------------------------------------------------------------------
// Custom Prisma Adapter (Prisma 7 호환, @next-auth/prisma-adapter 미사용)
// ---------------------------------------------------------------------------
function buildPrismaAdapter(): Adapter {
  return {
    async createUser({ name, email, emailVerified, image }: Omit<AdapterUser, 'id'>) {
      const user = await prisma.user.create({ data: { name, email, emailVerified, image } });
      return user as AdapterUser;
    },
    async getUser(id) {
      const user = await prisma.user.findUnique({ where: { id } });
      return (user as AdapterUser | null);
    },
    async getUserByEmail(email) {
      const user = await prisma.user.findUnique({ where: { email } });
      return (user as AdapterUser | null);
    },
    async getUserByAccount({ provider, providerAccountId }) {
      const account = await prisma.account.findUnique({
        where: { provider_providerAccountId: { provider, providerAccountId } },
        include: { user: true },
      });
      return (account?.user ?? null) as AdapterUser | null;
    },
    async updateUser({ id, name, email, emailVerified, image }: Partial<AdapterUser> & { id: string }) {
      const user = await prisma.user.update({ where: { id }, data: { name, email, emailVerified, image } });
      return user as AdapterUser;
    },
    async deleteUser(id) {
      await prisma.user.delete({ where: { id } });
    },
    async linkAccount({ userId, type, provider, providerAccountId, refresh_token, access_token, expires_at, token_type, scope, id_token, session_state }: AdapterAccount) {
      await prisma.account.create({ data: { userId, type, provider, providerAccountId, refresh_token, access_token, expires_at, token_type, scope, id_token, session_state } });
    },
    async unlinkAccount({ provider, providerAccountId }: Pick<AdapterAccount, 'provider' | 'providerAccountId'>) {
      await prisma.account.delete({
        where: { provider_providerAccountId: { provider, providerAccountId } },
      });
    },
    async createSession(data) {
      const session = await prisma.session.create({ data });
      return session as AdapterSession;
    },
    async getSessionAndUser(sessionToken) {
      const result = await prisma.session.findUnique({
        where: { sessionToken },
        include: { user: true },
      });
      if (!result) return null;
      const { user, ...session } = result;
      return { session: session as AdapterSession, user: user as AdapterUser };
    },
    async updateSession(data) {
      const session = await prisma.session.update({
        where: { sessionToken: data.sessionToken },
        data,
      });
      return session as AdapterSession;
    },
    async deleteSession(sessionToken) {
      await prisma.session.delete({ where: { sessionToken } });
    },
    async createVerificationToken(data) {
      return prisma.verificationToken.create({ data });
    },
    async useVerificationToken({ identifier, token }) {
      try {
        return await prisma.verificationToken.delete({
          where: { identifier_token: { identifier, token } },
        });
      } catch {
        return null;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// AuthOptions
// ---------------------------------------------------------------------------
export const authOptions: AuthOptions = {
  adapter: buildPrismaAdapter(),
  session: { strategy: 'jwt' }, // CredentialsProvider는 JWT 전략 필요
  // Must match the middleware's cookie name; see lib/authCookies.ts.
  useSecureCookies: USE_SECURE_COOKIES,
  providers: [
    ...(GITHUB_ENABLED
      ? [
          GitHubProvider({
            clientId: process.env.GITHUB_CLIENT_ID!,
            clientSecret: process.env.GITHUB_CLIENT_SECRET!,
          }),
        ]
      : []),
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials, req) {
        if (!credentials?.email || !credentials?.password) return null;
        const email = normalizeEmail(credentials.email);
        const ip = clientIp(req?.headers);

        // Thrown errors reach the client as `result.error`; returning null means "wrong password".
        if (!(await loginAllowed(email, ip))) throw new Error(TOO_MANY_ATTEMPTS);

        // Case-insensitive so accounts created before emails were lower-cased still match.
        const user = await prisma.user.findFirst({
          where: { email: { equals: email, mode: 'insensitive' }, isGuest: false },
        });
        const isValid = await bcrypt.compare(credentials.password, user?.passwordHash ?? DUMMY_HASH);
        if (!user?.passwordHash || !isValid) {
          await recordLoginFailure(email, ip);
          return null;
        }

        return { id: user.id, email: user.email, name: user.name, image: user.image };
      },
    }),
    // "게스트로 체험하기": creates a throwaway account so visitors can try the app without
    // signing up. Guests get a lower usage limit (lib/rateLimit.ts) and expire after 24h.
    CredentialsProvider({
      id: 'guest',
      name: 'guest',
      credentials: {},
      async authorize(_credentials, req) {
        if (!(await consumeCreateAttempt('guest', clientIp(req?.headers)))) throw new Error(TOO_MANY_ATTEMPTS);
        const user = await createGuestUser();
        return { id: user.id, email: user.email, name: user.name, image: null, isGuest: true };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        if (user.isGuest) {
          token.isGuest = true;
          token.guestExpiresAt = Date.now() + GUEST_SESSION_MS;
        }
      }
      // An expired guest token loses its user id, so middleware and pages treat it as signed out.
      if (token.isGuest && (token.guestExpiresAt ?? 0) < Date.now()) {
        delete token.id;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && token.id) {
        session.user.id = token.id;
        session.user.isGuest = token.isGuest === true;
        if (token.isGuest) session.user.guestExpiresAt = token.guestExpiresAt;
      }
      return session;
    },
  },
  pages: {
    signIn: '/login',
  },
  secret: process.env.NEXTAUTH_SECRET,
};
