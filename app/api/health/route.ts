import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

const DB_TIMEOUT_MS = 5_000;

/** Liveness plus a database round trip, so a dead DB shows up as 503 instead of "ok". */
export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('database timeout')), DB_TIMEOUT_MS);
      }),
    ]);
    return NextResponse.json({ status: 'ok', db: 'ok' });
  } catch (error) {
    console.error('Health check: database unreachable:', error);
    return NextResponse.json({ status: 'error', db: 'unreachable' }, { status: 503 });
  } finally {
    clearTimeout(timer);
  }
}
