import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { validateSignup } from '@/lib/authValidation';
import { clientIp, consumeCreateAttempt } from '@/lib/authLimit';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const input = validateSignup(body);
    if (!input.ok) {
      return NextResponse.json({ error: input.error }, { status: 400 });
    }
    const { email, password, name } = input.value;

    if (!(await consumeCreateAttempt('signup', clientIp(request.headers)))) {
      return NextResponse.json(
        { error: '가입 요청이 너무 많습니다. 잠시 후 다시 시도해주세요.' },
        { status: 429 }
      );
    }

    // Case-insensitive so it also catches accounts created before emails were lower-cased.
    const existing = await prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) {
      return NextResponse.json(
        { error: '이미 사용 중인 이메일입니다.' },
        { status: 409 }
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.create({
      data: { email, name, passwordHash },
    });

    return NextResponse.json({ id: user.id, email: user.email }, { status: 201 });
  } catch (error) {
    console.error('Signup error:', error);
    return NextResponse.json({ error: '회원가입 실패' }, { status: 500 });
  }
}
