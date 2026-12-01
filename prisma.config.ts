import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // CLI only (migrate/generate). Prefer the direct (non-pooled) connection when the
    // host provides one — e.g. Neon on Vercel sets DATABASE_URL_UNPOOLED — because
    // migrations need session-level locks that poolers don't support.
    url: process.env.DATABASE_URL_UNPOOLED || env('DATABASE_URL'),
  },
});
