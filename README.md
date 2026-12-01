# AI Assistant Chatbot

[![CI](https://github.com/Hyung-98/ChatbotSocket/actions/workflows/ci.yml/badge.svg)](https://github.com/Hyung-98/ChatbotSocket/actions/workflows/ci.yml)

Google Gemini API를 활용한 AI 개인 비서 챗봇입니다. 스트리밍 응답, 멀티모달 첨부, 대화 관리, 인증과 사용량 제한, 운영 대시보드까지 갖춘 풀스택 Next.js 앱입니다.

**데모:** https://chatbot-socket.vercel.app — 로그인 화면의 **"가입 없이 게스트로 체험하기"** 로 바로 사용해 볼 수 있습니다. 데모 비용 보호를 위해 게스트는 10회, 가입 계정은 24시간 30회로 사용량이 제한됩니다.

![게스트 로그인부터 답변 스트리밍, 운영 대시보드까지](docs/images/demo.gif)

## 핵심 포인트

- **공개 데모를 위한 비용·남용 방어** — 가입 없는 게스트 체험(24시간 만료, 만료 계정 자동 정리), 사용자·게스트·전체 단위의 24시간 사용량 제한, 첨부는 서버에서 디코딩한 실제 크기로 재검증
- **실패에 강한 스트리밍** — 503 재시도(지수 백오프), 실패한 질문은 대화에서 지우고 입력창에 되돌림, 중지하면 서버도 모델 스트림을 끊고 일부 답변 저장, 재생성이 실패해도 기존 답변 보존
- **운영 관측** — 호출마다 첫 토큰 지연·전체 시간·토큰·재시도·오류 유형을 기록하고 `/stats`에서 p50/p95와 추정 비용으로 시각화 (차트 라이브러리 없이 SVG). 무료 할당량 소진을 계기로 모델을 교체해 첫 토큰 p50을 약 0.7초로 단축
- **검증된 동작** — 단위 테스트 49개(Vitest), 목 Gemini 서버를 쓰는 E2E 테스트 8개(Playwright)를 CI에서 실행
- **실제로 겪은 문제와 해결 기록** — Vercel에서만 생긴 Safari 무한 리다이렉트, 할당량 소진, 오류 주입으로 찾은 버그들 → [트러블슈팅 기록](docs/TROUBLESHOOTING.md)

## 스크린샷

| 채팅 (라이트) | 채팅 (다크) |
|---|---|
| ![채팅 화면: 코드 블록과 수식이 포함된 답변](docs/images/chat-light.png) | ![다크 모드 채팅 화면](docs/images/chat-dark.png) |

| 운영 대시보드 | 모바일 | 로그인 |
|---|---|---|
| ![운영 대시보드: 호출 수, 첫 토큰 지연 p50/p95, 토큰과 추정 비용](docs/images/dashboard.png) | ![모바일 화면](docs/images/chat-mobile.png) | ![로그인 화면과 게스트 체험 버튼](docs/images/login.png) |

> 대시보드 스크린샷은 로컬에서 실제 Gemini 호출 9건으로 찍은 화면입니다.

## 아키텍처

```mermaid
flowchart LR
  B["브라우저<br/>React · useChat"] -- "POST /api/chat" --> M["미들웨어<br/>세션 확인"]
  M --> R["Route Handler<br/>/api/chat"]
  R -- "사용량 확인·기록" --> DB[("PostgreSQL<br/>Neon · Prisma")]
  R -- "스트리밍 요청<br/>503 재시도" --> G["Google Gemini API"]
  G -- "토큰 스트림" --> R
  R -- "SSE: content / done / error" --> B
  R -- "답변 저장·지표 기록" --> DB
  S["/stats<br/>Server Component"] -- "백분위수·버킷 집계" --> DB
```

- **요청 흐름**: 미들웨어가 세션을 확인하고, 라우트가 첨부 검증 → 사용량 확인(`ChatUsage` 행 생성) → 질문 저장 → Gemini 스트리밍 → SSE 전달 순으로 처리합니다. 스트림이 끝나면 답변을 저장하고 같은 `ChatUsage` 행에 지표를 채웁니다.
- **실패·중지**: 답변이 없으면 질문을 지우고 클라이언트가 입력창에 되돌립니다. 클라이언트가 연결을 끊으면 서버가 감지해 모델 스트림을 멈춥니다.
- **배포**: Vercel(`main` 자동 배포, 배포 시 `prisma migrate deploy`) + Neon PostgreSQL.

## 기술 스택

| 영역 | 기술 |
|---|---|
| Frontend | Next.js 14 (App Router), TypeScript, Tailwind CSS |
| AI | Google Gemini API (`gemini-3.5-flash-lite`, `GEMINI_MODEL`로 변경 가능, `@google/genai`) |
| 인증 | NextAuth v4 (이메일/비밀번호, GitHub OAuth, 게스트 체험) |
| Database | PostgreSQL + Prisma 7 ORM (`@prisma/adapter-pg`) |
| 실시간 스트리밍 | Server-Sent Events (SSE) |
| 인프라 | Vercel, Neon PostgreSQL (Docker 이미지도 제공) |
| 테스트 | Vitest (단위), Playwright (E2E, Gemini 목 서버) |
| CI/CD | GitHub Actions (lint·타입 검사·단위 테스트 → E2E → Docker build → ghcr.io), Vercel GitHub 연동 자동 배포 |

## 주요 기능

- 실시간 스트리밍 응답 (SSE)
- 대화 히스토리 저장 및 관리
- 여러 대화 세션 관리 (사이드바에서 전환, 모바일 스와이프로 닫기)
- 첫 메시지 기반 대화 제목 자동 생성
- 대화별 시스템 프롬프트 설정 (AI 역할 커스터마이징)
- 이미지·텍스트 파일 첨부 (멀티모달, 최대 5개·합계 3MB, 서버에서 형식·크기 재검증) — 이후 대화와 답변 재생성에도 첨부가 유지됨
- 답변 재생성 (실패 시 기존 답변 보존)
- 답변 생성 중지: 중지 버튼으로 생성을 멈추면 서버도 모델 스트림을 끊고, 그때까지의 답변을 저장
- 전송 실패 시 질문을 대화에서 지우고 입력창에 그대로 되돌림 (첨부 포함) — 실패한 질문이 다음 답변의 맥락에 섞이지 않음
- 마크다운 렌더링: 코드 하이라이트, 표, 수식(KaTeX), 한국어 조사 앞 굵게 처리
- 대화 검색, 라이트/다크 테마 전환
- 이메일 회원가입, GitHub OAuth 로그인, 가입 없는 게스트 체험 (24시간 후 만료, 만료 계정 자동 정리)
- Gemini 503 과부하 시 자동 재시도(지수 백오프) 및 오류 배너
- **운영 대시보드(`/stats`)**: 모델 호출별 첫 토큰 지연(p50/p95), 전체 응답 시간, 성공률·오류 유형, 재시도, 입력/출력 토큰, 추정 비용을 24시간·7일·30일 단위로 시각화 (차트 라이브러리 없이 SVG로 구현, 전체 집계만 표시)
- 사용량 제한: 계정당 24시간 30회, 게스트 10회, 서비스 전체 24시간 500회 (환경 변수로 조정)

## 프로젝트 구조

```
├── app/
│   ├── layout.tsx               # 루트 레이아웃
│   ├── page.tsx                 # 진입점 (Server Component, 최근 대화 로드)
│   ├── login/page.tsx           # 로그인 / 회원가입
│   ├── stats/page.tsx           # 운영 대시보드 (Server Component)
│   └── api/
│       ├── chat/route.ts        # SSE 스트리밍 채팅 (첨부 검증, 재생성, 사용량 제한)
│       ├── auth/                # NextAuth 핸들러, 회원가입
│       ├── conversations/       # 대화 목록·생성·조회·수정·삭제, 검색
│       └── health/route.ts      # 헬스 체크
│
├── components/
│   ├── ChatInterface.tsx        # 최상위 클라이언트 컴포넌트 (사이드바, 검색, 오류 배너)
│   ├── ConversationHeader.tsx   # 헤더 (제목, 시스템 프롬프트, 테마)
│   ├── MessageList.tsx          # 메시지 목록 (자동 스크롤, 재생성 버튼)
│   ├── MessageBubble.tsx        # 말풍선 (Markdown, 코드 하이라이트, 첨부 미리보기)
│   ├── ChatInput.tsx            # 입력창 (파일 첨부, Enter/Shift+Enter)
│   ├── LoginForm.tsx            # 이메일·GitHub 로그인 폼
│   ├── SystemPromptModal.tsx    # 시스템 프롬프트 설정 모달
│   └── stats/charts.tsx         # 대시보드 SVG 차트 (호버 툴팁)
│
├── hooks/
│   ├── useChat.ts               # SSE 스트림 파싱, 낙관적 업데이트, 오류 처리
│   ├── useConversations.ts      # 대화 CRUD 상태 관리
│   └── useTheme.ts              # 라이트/다크 테마
│
├── lib/
│   ├── google.ts                # Gemini 클라이언트 싱글턴, 모델 설정
│   ├── prisma.ts                # Prisma 클라이언트 싱글턴 (adapter-pg)
│   ├── auth.ts                  # NextAuth 설정 (커스텀 Prisma 어댑터)
│   ├── rateLimit.ts             # 24시간 사용량 제한 (사용자·게스트·전체)
│   ├── guest.ts                 # 게스트 계정 생성, 만료 계정 정리
│   ├── stats.ts                 # 대시보드 집계 쿼리 (백분위수, 시간대별 버킷)
│   ├── attachments.ts           # 첨부 형식·개수·크기 제한 (클라이언트·서버 공용)
│   ├── types.ts                 # 공유 TypeScript 타입
│   └── utils.ts                 # cn(), 파일 변환 유틸리티
│
├── prisma/
│   ├── schema.prisma            # DB 스키마
│   └── migrations/              # 마이그레이션 (배포 시 자동 적용)
├── prisma.config.ts             # Prisma 7 설정 파일
└── .github/workflows/ci.yml     # CI (lint, Docker 이미지 빌드)
```

## 데이터베이스 스키마

```
User          id, email(unique), name?, passwordHash?(이메일 가입만), image?, isGuest
 ├─ Conversation  id, title(기본 "새 대화", 첫 메시지 후 자동 생성), systemPrompt?
 │   └─ Message     id, role(USER | ASSISTANT | SYSTEM), content
 │       └─ Attachment  id, mimeType, fileName, data(base64), size
 ├─ ChatUsage     id, createdAt, kind, status, errorCode, inputTokens, outputTokens,
 │                ttftMs, durationMs, retries
 │                — 모델 호출 1회당 1행. 사용량 제한과 운영 대시보드 지표에 함께 사용
 └─ Account / Session              — NextAuth (OAuth 계정, 세션)
```

삭제는 User → Conversation → Message → Attachment 순으로 cascade됩니다.

## API 엔드포인트

`/api/health`, `/api/auth/*`를 제외한 모든 엔드포인트는 로그인이 필요하며, 본인의 대화만 접근할 수 있습니다.

| 메서드 | 경로 | 설명 |
|---|---|---|
| `POST` | `/api/chat` | 메시지 전송(`{ conversationId, message, attachments? }`) 또는 재생성(`{ conversationId, regenerate: true }`) → SSE 스트리밍 응답 |
| `GET` | `/api/conversations` | 대화 목록 조회 (updatedAt 내림차순) |
| `POST` | `/api/conversations` | 새 대화 생성 |
| `GET` | `/api/conversations/search?q=` | 메시지 내용으로 대화 검색 |
| `GET` | `/api/conversations/:id` | 대화 + 메시지 전체 조회 |
| `PATCH` | `/api/conversations/:id` | 제목 또는 시스템 프롬프트 수정 |
| `DELETE` | `/api/conversations/:id` | 대화 삭제 (메시지 cascade) |
| `POST` | `/api/auth/signup` | 이메일 회원가입 |
| `GET` | `/api/session/clear` | DB에 없는 사용자의 세션을 정리하고 로그인 화면으로 이동 (DB 초기화 등) |
| `GET` | `/api/health` | 헬스 체크 |

## 설치 및 실행

### 1. 의존성 설치

```bash
npm install
```

### 2. 환경 변수 설정

```bash
cp .env.example .env
```

`.env` 파일에 값 입력:

```env
# PostgreSQL — Windows에서 localhost 대신 반드시 127.0.0.1 사용
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/ai_chatbot?schema=public"

# Google Gemini API 키 (https://aistudio.google.com/apikey)
GEMINI_API_KEY="AIza..."

# NextAuth
NEXTAUTH_SECRET="랜덤_문자열"
NEXTAUTH_URL="http://localhost:3100"
```

### 3. PostgreSQL 데이터베이스 실행

Docker가 필요합니다:

```bash
# 최초 실행 시 컨테이너 생성
docker run -d --name chatbot-postgres \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=ai_chatbot \
  -p 5432:5432 postgres:16-alpine

# 이후 재시작 시
docker start chatbot-postgres
```

### 4. 데이터베이스 스키마 적용

```bash
npm run db:deploy    # 마이그레이션 적용 (prisma/migrations)
npm run db:generate  # Prisma 클라이언트 재생성
```

### 5. 개발 서버 실행

```bash
npm run dev
```

브라우저에서 `http://localhost:3100`을 열어 확인하세요.

## 개발 명령어

```bash
npm run dev          # 개발 서버 실행 (포트 3100)
npm run build        # 프로덕션 빌드
npm run start        # 프로덕션 서버 실행
npm run lint         # ESLint 실행

npm run db:migrate   # 스키마 변경 시 마이그레이션 파일 생성 및 적용
npm run db:deploy    # 기존 마이그레이션 적용 (배포 시 자동 실행)
npm run db:push      # 마이그레이션 없이 스키마만 반영 (실험용)
npm run db:generate  # Prisma 클라이언트 재생성
npm run db:studio    # Prisma Studio GUI 실행
```

## 테스트

```bash
npm test             # 단위 테스트 (Vitest)
npm run test:e2e     # E2E 테스트 (Playwright) — 로컬 Postgres 필요
```

**단위 테스트** (`tests/unit`, 49개): 첨부 검증(디코딩한 실제 크기 기준), Gemini 메시지 변환, 오류 분류(503·429·연결 끊김, 내부 오류 문구 비노출), 503 재시도·백오프, SSE 파싱(청크 분할·멀티바이트), 사용량 제한(사용자·게스트·전체, 24시간 창), 게스트 계정 생성·정리, 세션 쿠키 이름 규칙(Vercel 리다이렉트 반복 회귀 방지), 마크다운의 `$` 처리(가격과 수식 구분), 대시보드 시간 표기(KST).

**E2E 테스트** (`tests/e2e`, 8개): 프로덕션 빌드를 실제 브라우저로 검증합니다. Gemini 대신 로컬 목 서버(`tests/e2e/mock-gemini.mjs`)를 써서 API 키와 비용 없이, 503 과부하나 느린 스트리밍도 재현합니다.
- 비로그인 접근 차단, 게스트 채팅(스트리밍·제목 생성·저장)
- 전송 실패 시 질문 제거와 입력창 복원(텍스트·첨부), 지원하지 않는 첨부 거부
- 중지 버튼(일부 답변 유지·서버 저장), 재생성 시 답변 교체, 대시보드 기록

E2E는 `ai_chatbot_e2e` 데이터베이스를 사용합니다(없으면 생성 후 마이그레이션 적용, 기존 데이터는 지우지 않음). 다른 DB를 쓰려면 `E2E_DATABASE_URL`을 지정하세요. 이름이 `_e2e` 또는 `_test`로 끝나야 합니다.

## CI/CD 파이프라인

```
push to main
  ├─ GitHub Actions: Lint·타입 검사·단위 테스트 ┐
  │                  E2E (Postgres 서비스 + Gemini 목) ┴→ Docker 이미지 빌드 → ghcr.io 푸시
  └─ Vercel: npm run vercel-build (prisma generate → migrate deploy → next build) → 프로덕션 배포
```

PR을 열면 Vercel이 미리보기(Preview) 배포를 따로 만듭니다.

## 배포 (Vercel + Neon)

1. [Vercel](https://vercel.com)에서 **Add New → Project** → 이 GitHub 레포 Import (Framework: Next.js, 설정 변경 불필요 — `vercel-build` 스크립트가 자동 사용됨)
2. 프로젝트 **Storage → Create Database → Neon (Postgres)** 연결 → `DATABASE_URL`, `DATABASE_URL_UNPOOLED`가 자동 주입됨
3. **Settings → Environment Variables**에 추가:
   - `GEMINI_API_KEY`
   - `NEXTAUTH_SECRET` (`openssl rand -base64 32`)
   - `NEXTAUTH_URL` = 프로덕션 주소 (예: `https://<프로젝트>.vercel.app`). 로컬 값(`http://localhost:3100`)을 그대로 넣지 마세요. 세션 쿠키 이름은 `lib/authCookies.ts`가 Vercel에서 항상 https 기준으로 맞추지만, OAuth 콜백 주소는 이 값을 따릅니다
   - (선택) `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` — GitHub OAuth App의 callback URL을 `https://<프로젝트>.vercel.app/api/auth/callback/github`로 설정
   - (선택) `USER_DAILY_LIMIT`(기본 30), `GUEST_DAILY_LIMIT`(기본 10), `GLOBAL_DAILY_LIMIT`(기본 500) — `0`이면 제한 해제
   - (선택) `GEMINI_MODEL`(기본 `gemini-3.5-flash-lite`) — 답변과 제목 생성에 쓰는 모델
   - (선택) `GEMINI_INPUT_USD_PER_M`(기본 0.3), `GEMINI_OUTPUT_USD_PER_M`(기본 2.5) — 대시보드 추정 비용 계산용 100만 토큰당 단가. 모델을 바꾸면 함께 수정
4. **Deployments → Redeploy**로 환경 변수 반영

> Gemini 콘솔(Google Cloud Billing)에서 예산 알림을 함께 설정해 두는 것을 권장합니다.

Docker로 직접 호스팅할 경우 `Dockerfile`(runner 스테이지)과 `railway.json`을 그대로 사용할 수 있습니다.

## 아키텍처 메모

- **SSE 스트리밍**: `POST /api/chat`은 `ReadableStream`으로 `data: {...}\n\n` 형식의 SSE를 클라이언트에 전송. 클라이언트의 `useChat` 훅이 TCP 청크 분리에 강건한 버퍼 파싱으로 처리
- **제목 자동 생성**: 첫 메시지 교환 후 백그라운드에서 별도 Gemini 호출로 20자 이내 한국어 제목 생성 (스트리밍 응답 블로킹 없음)
- **실패·중지 처리**: 답변이 하나도 만들어지지 않으면(오류, 첫 글자 전 중지) 서버가 이번 요청의 질문을 지우고 클라이언트는 입력창에 되돌림. 답변이 일부라도 있으면 중지 시점까지 저장. 클라이언트가 연결을 끊으면 서버가 `request.signal`과 스트림 `cancel()`로 감지해 모델 스트림을 중단하므로 토큰을 낭비하지 않음. 대시보드에서는 `stopped` 상태로 따로 집계
- **재생성 시 데이터 보존**: 기존 답변은 새 답변 생성이 성공한 뒤에 트랜잭션으로 교체. 실패하면 DB와 화면 모두 기존 답변이 그대로 남음
- **첨부 처리**: 첨부는 Attachment 테이블에 저장되고, 이후 요청의 대화 기록과 재생성 요청에 함께 실려 모델이 이전 이미지·파일을 계속 참조할 수 있음. 형식·개수·크기 제한은 `lib/attachments.ts` 한 곳에서 정의해 클라이언트와 서버가 같이 사용하고, 서버는 디코딩한 실제 크기로 재검증
- **게스트 체험**: NextAuth Credentials provider(`guest`)가 호출될 때마다 임시 계정을 만들어 바로 로그인. 기존 인증·권한 로직을 그대로 쓰므로 게스트끼리 대화가 섞이지 않음. 게스트 JWT는 24시간 뒤 사용자 id를 잃어 로그아웃 상태가 되고, 48시간이 지난 게스트 계정은 새 게스트가 생길 때 대화와 함께 삭제됨(사용량 기록이 24시간 집계 창을 벗어난 뒤 지워지므로 전체 한도 계산이 어긋나지 않음)
- **관측(Observability)**: 사용량 제한용 `ChatUsage` 행을 호출 시작 시 `pending`으로 만들고, 스트림이 끝나면 같은 행에 결과(성공/오류 유형), 첫 토큰까지 시간, 전체 시간, 503 재시도 횟수, Gemini `usageMetadata`의 토큰 수를 기록. 지표 수집용 테이블을 따로 두지 않아 쓰기가 호출당 한 번 늘어날 뿐이고, 대시보드는 Postgres `percentile_cont`와 `generate_series`로 빈 시간대까지 채운 버킷을 한 번에 집계
- **비용 보호**: 모델 호출마다 `ChatUsage` 행을 기록하고, 사용자별·전체 24시간 롤링 한도를 넘으면 메시지를 저장하기 전에 429로 거절
- **Prisma 7**: `prisma.config.ts`에서 DB URL 관리, `PrismaClient`는 `@prisma/adapter-pg` 어댑터 사용
- **날짜 직렬화**: `app/page.tsx` (Server Component)에서 클라이언트로 전달 시 `JSON.parse(JSON.stringify(...))` 로 Date → string 직렬화

## 라이선스

MIT
