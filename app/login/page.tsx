import { getServerSession } from 'next-auth/next';
import { authOptions, GITHUB_ENABLED } from '@/lib/auth';
import { GUEST_DAILY_LIMIT } from '@/lib/rateLimit';
import { redirect } from 'next/navigation';
import { LoginForm } from '@/components/LoginForm';

export default async function LoginPage() {
  const session = await getServerSession(authOptions);
  if (session?.user?.id) redirect('/');

  return (
    <main className="min-h-screen flex items-center justify-center bg-background px-4 py-12">
      <LoginForm githubEnabled={GITHUB_ENABLED} guestLimit={GUEST_DAILY_LIMIT} />
    </main>
  );
}
