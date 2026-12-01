# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev          # Start Next.js dev server on port 3100
npm run build        # Production build
npm run lint         # ESLint
npm test             # Unit tests (Vitest, tests/unit)
npm run test:e2e     # E2E tests (Playwright, tests/e2e) — needs local Postgres

npm run db:generate  # Regenerate Prisma client after schema changes
npm run db:push      # Apply schema to DB without migration history
npm run db:migrate   # Create and apply a named migration
npm run db:deploy    # Apply existing migrations (what production runs)
npm run db:studio    # Open Prisma Studio GUI
```

Schema changes must ship with a migration in `prisma/migrations/` (production runs `prisma migrate deploy`); don't rely on `db:push`.

> **Windows note:** `localhost` resolves to IPv6 (`::1`) on this machine but Postgres listens on IPv4. Always use `127.0.0.1` in `DATABASE_URL` (e.g. `postgresql://postgres:postgres@127.0.0.1:5432/ai_chatbot`).

## Testing

- **Unit** (`tests/unit`, Vitest): pure logic lives in [lib/chat.ts](lib/chat.ts) (validation, Gemini parts, history trimming, error classification, retry) and [lib/sse.ts](lib/sse.ts) (SSE parser used by `useChat`) so it can be tested without Next. Modules that read env at import (`rateLimit`, `authCookies`) are re-imported per test with `vi.resetModules()` + `vi.stubEnv()`; Prisma is mocked with `vi.mock("@/lib/prisma")` (use `vi.hoisted` for the mock object when importing statically).
- **E2E** (`tests/e2e`, Playwright): [playwright.config.ts](playwright.config.ts) builds into `.next-e2e` (`NEXT_DIST_DIR`) and serves on port 3200, so it doesn't disturb `npm run dev`. Gemini is replaced by [tests/e2e/mock-gemini.mjs](tests/e2e/mock-gemini.mjs) via `GEMINI_BASE_URL`; markers in the message pick its behaviour (`[e2e:503]`, `[e2e:slow]`, otherwise `Echo: <text>`). Global setup creates `ai_chatbot_e2e` if missing and runs `prisma migrate deploy` — never `migrate reset`. Each test signs in as a fresh guest, so no cleanup is needed.
- Next.js's route announcer is also `role="alert"`: target the chat error banner by text, not just role. `getByText` also matches a controlled `<textarea>`'s value; exclude it when asserting on messages.

## Architecture

Single Next.js 14 App Router application (no monorepo). All API logic lives in Route Handlers under `app/api/`.

**Data flow for chat:**
1. Client sends `POST /api/chat` with `{ conversationId?, message }`.
2. Route handler validates attachments, persists the user message (and its attachments) to Postgres via Prisma, then calls the Gemini API with recent history including earlier attachments. `trimHistory` in [lib/chat.ts](lib/chat.ts) keeps the newest whole turns within `HISTORY_MAX_MESSAGES` (40) and `HISTORY_MAX_CHARS` (~60k chars, images counted at a flat cost), and the route only loads that many messages from the DB.
3. Gemini streams tokens back via SSE (`StreamResponse` type). The route handler writes `data: {...}\n\n` chunks directly to a `ReadableStream`.
4. Client-side hook reads the stream and appends tokens to the UI incrementally.
5. On stream end, the assistant message is persisted. If no reply was produced (error, or stopped before the first token), the route deletes the question it just saved and the client puts the text/attachments back into the input (`failedDraft`). The stop button aborts the fetch; the route notices (`request.signal` / stream `cancel()`), stops reading the model stream, saves the partial reply if any, and records the call as `stopped`.

**Key singletons:**
- [lib/prisma.ts](lib/prisma.ts) — singleton `PrismaClient` (cached on `globalThis` to survive hot-reloads)
- [lib/google.ts](lib/google.ts) — singleton `GoogleGenAI` client; exports `GEMINI_MODEL` (env `GEMINI_MODEL`, default `gemini-3.5-flash-lite`) and `gemini` instance. Throws at module load if `GEMINI_API_KEY` is absent. This is the only model provider.
- [lib/attachments.ts](lib/attachments.ts) — attachment limits (accepted MIME types, max 5 files, 3MB total) shared by `ChatInput` and `/api/chat`; the server re-validates using the decoded size
- [lib/auth.ts](lib/auth.ts) — NextAuth `authOptions` (Credentials, GitHub OAuth, and a `guest` Credentials provider). JWT carries `isGuest`/`guestExpiresAt`; an expired guest token drops `id`, and [middleware.ts](middleware.ts) requires `token.id`
- [lib/authCookies.ts](lib/authCookies.ts) — single source for the session cookie name (`useSecureCookies` in `authOptions` and `cookies.sessionToken` in [middleware.ts](middleware.ts)). Don't let them diverge: on Vercel NextAuth's server side always uses `__Secure-` cookies, and a middleware reading the other name causes an infinite `/` ↔ `/login` redirect loop
- [lib/session.ts](lib/session.ts) — `requireUserId()` for server pages: redirects to `/login` without a session, and to `/api/session/clear` when the session's user no longer exists (DB reset, deleted guest), since a JWT outlives its user and Server Components can't clear cookies. API routes use `getApiSession()` from the same file (null → 401), and client calls go through `apiFetch` ([lib/apiFetch.ts](lib/apiFetch.ts)), which sends the browser to `/api/session/clear` on a 401
- [lib/guest.ts](lib/guest.ts) — creates guest users (`isGuest = true`, 24h session) and deletes guests older than 48h with their conversations (Conversation FK is SET NULL, so they are deleted explicitly)

**Types** ([lib/types.ts](lib/types.ts)):
- `ChatMessage` — `{ role: 'user'|'assistant', content }` — chat history shape
- `StreamResponse` — `{ type: 'content'|'error'|'done', content?, error? }` — SSE payload format
- `Message` / `Conversation` — mirror the Prisma models for client-side use

## Database Schema

Models in [prisma/schema.prisma](prisma/schema.prisma):

**App models:**
- `User` (cuid PK, email unique, optional `passwordHash` for credentials auth, `isGuest` for guest trial accounts) → has many `Conversation`, `Account`, `Session`
- `Conversation` (title, optional `systemPrompt`, optional `userId` FK) → has many `Message`; indexed on `userId`, `createdAt`, `updatedAt`
- `Message` (conversationId FK, `Role` enum: USER/ASSISTANT/SYSTEM, text content); indexed on `conversationId` and `createdAt`

**NextAuth adapter models** (managed by NextAuth, do not modify manually):
- `Account` — OAuth provider accounts linked to a User
- `Session` — active sessions
- `VerificationToken` — email verification tokens

**Other:** `AuthAttempt` (failed sign-ins and sign-up / guest-trial attempts keyed by `email:` or `ip:`, counted by [lib/authLimit.ts](lib/authLimit.ts); rows older than a day are pruned on write), `Attachment` (message files, base64 in DB, cascade from `Message`), `ChatUsage` (one row per model call: created `pending` by [lib/rateLimit.ts](lib/rateLimit.ts) for rate limiting, then `/api/chat` fills in status, errorCode, tokens, ttftMs, durationMs, retries for `/stats`; cascade from `User`)

Cascade deletes: User → Conversation → Message. User → Account, Session.

## Environment Variables

Copy `.env.example` to `.env`:

| Variable | Description |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `GEMINI_API_KEY` | Google Gemini API key (required at module load — see [lib/google.ts](lib/google.ts)) |
| `NEXTAUTH_SECRET` | NextAuth encryption key (`openssl rand -base64 32`) |
| `NEXTAUTH_URL` | App URL (local: `http://localhost:3100`, prod: the Vercel production URL) |
| `USER_DAILY_LIMIT` | Optional. Model calls per user per rolling 24h (default 30, `0` = off) — see [lib/rateLimit.ts](lib/rateLimit.ts) |
| `GEMINI_MODEL` | Optional. Gemini model id for replies and titles (default `gemini-3.5-flash-lite`) |
| `GEMINI_INPUT_USD_PER_M` / `GEMINI_OUTPUT_USD_PER_M` | Optional. USD per 1M tokens for the dashboard's cost estimate (defaults 0.3 / 2.5, gemini-3.5-flash-lite rates; update them when changing `GEMINI_MODEL`) |
| `GUEST_DAILY_LIMIT` | Optional. Model calls per guest per rolling 24h (default 10, `0` = off) |
| `GLOBAL_DAILY_LIMIT` | Optional. Model calls across all users per rolling 24h (default 500, `0` = off) |
| `LOGIN_MAX_FAILURES` / `LOGIN_IP_MAX_FAILURES` | Optional. Failed sign-ins per email / per IP per 15 min before sign-in is refused (defaults 5 / 20, `0` = off) — see [lib/authLimit.ts](lib/authLimit.ts) |
| `SIGNUP_IP_HOURLY_LIMIT` / `GUEST_IP_HOURLY_LIMIT` | Optional. Sign-ups / guest trials per IP per hour (defaults 5 / 10, `0` = off) |
| `DATABASE_URL_UNPOOLED` | Optional. Direct DB URL used by the Prisma CLI for migrations (Neon on Vercel sets it) |
| `GITHUB_CLIENT_ID` | GitHub OAuth App client ID (for GitHub login; the provider and its button are left out unless both GitHub vars are set) |
| `GITHUB_CLIENT_SECRET` | GitHub OAuth App client secret (for GitHub login) |

## API Endpoints

- `GET /api/health` — health check with a DB round trip; `{ status: 'ok', db: 'ok' }`, or 503 when the DB is unreachable (used by Railway healthcheck; Playwright waits on `/login` instead, since global setup may create the DB later)
- `POST /api/auth/signup` — register with email + password; returns `{ id, email }`. Input rules (email format, lower-cased email, 8+ chars, ≤72 bytes for bcrypt) live in [lib/authValidation.ts](lib/authValidation.ts), shared with the form
- `GET /api/session/clear` — clears the session cookie if its user no longer exists, then redirects to `/login` (a valid session is left alone and redirected to `/`)
- `GET|POST /api/auth/[...nextauth]` — NextAuth session endpoints (login, logout, OAuth callback)
- `POST /api/chat` — send a message; returns SSE stream of `StreamResponse` chunks
- `GET /api/conversations` — list conversations (auth required)
- `POST /api/conversations` — create a conversation (auth required)
- `GET /api/conversations/:id` — fetch conversation + messages (auth required)
- `PATCH /api/conversations/:id` — update `title` or `systemPrompt` (auth required)
- `DELETE /api/conversations/:id` — delete conversation and its messages (auth required)
- `GET /stats` (page) — observability dashboard; aggregate model-call metrics from `ChatUsage` via [lib/stats.ts](lib/stats.ts), any signed-in user (no per-user data shown)

## Deployment

Production runs on **Vercel** with a **Neon** Postgres database.

- Vercel builds with the `vercel-build` script: `prisma generate && prisma migrate deploy && next build`, so migrations apply on every deploy
- Vercel's GitHub integration deploys `main` to production and every PR to a preview URL; GitHub Actions only runs lint + Docker image build (GHCR)
- The Neon integration injects `DATABASE_URL` (pooled, used at runtime) and `DATABASE_URL_UNPOOLED` (used by [prisma.config.ts](prisma.config.ts) for migrations)
- Other env vars are set in Vercel → Settings → Environment Variables; set `NEXTAUTH_URL` to the production URL so GitHub OAuth callbacks match
- `POST /api/chat` sets `maxDuration = 60`; attachments are capped at 3MB total client-side to stay under Vercel's 4.5MB request body limit
- Public-demo cost guard: [lib/rateLimit.ts](lib/rateLimit.ts) records a `ChatUsage` row per model call and returns 429 past the per-user / global rolling-24h limits
- [Dockerfile](Dockerfile) + [railway.json](railway.json) remain for self-hosting as a container

## Styling

Assistant replies render through `react-markdown` in [components/MessageBubble.tsx](components/MessageBubble.tsx) with GFM, math (`remark-math` + `rehype-katex`), `remark-cjk-friendly` (bold closing before Korean particles) and highlight.js; [lib/markdown.ts](lib/markdown.ts) escapes `$` that isn't valid inline math so prices aren't rendered as formulas. Code blocks stay dark in both themes because the highlight theme assumes a dark background.

Tailwind CSS with the `cn()` helper ([lib/utils.ts](lib/utils.ts)) wrapping `clsx` + `tailwind-merge`. Global styles and the `.animate-pulse-slow` class (for streaming cursor) are in [app/globals.css](app/globals.css). Supports dark mode via `prefers-color-scheme`.
