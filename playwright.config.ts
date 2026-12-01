import { defineConfig, devices } from "@playwright/test";

// End-to-end tests run a production build of the app against a mock Gemini API
// (tests/e2e/mock-gemini.mjs) and a separate, disposable Postgres database.
const PORT = 3200;
const BASE_URL = `http://localhost:${PORT}`;
const MOCK_GEMINI_PORT = 3299;

/** Must name a throwaway database: global setup wipes it (see tests/e2e/global-setup.ts). */
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/ai_chatbot_e2e";

const appEnv = {
  ...process.env,
  DATABASE_URL: E2E_DATABASE_URL,
  DATABASE_URL_UNPOOLED: "",
  GEMINI_API_KEY: "e2e-key",
  GEMINI_BASE_URL: `http://127.0.0.1:${MOCK_GEMINI_PORT}`,
  GEMINI_MODEL: "e2e-model",
  NEXTAUTH_SECRET: "e2e-secret",
  NEXTAUTH_URL: BASE_URL,
  GLOBAL_DAILY_LIMIT: "0",
  // Every test signs in from the same IP; per-IP limits would trip across tests and runs.
  // The per-email sign-in limit stays on (default 5) and is tested with a fresh email.
  GUEST_IP_HOURLY_LIMIT: "0",
  SIGNUP_IP_HOURLY_LIMIT: "0",
  LOGIN_IP_MAX_FAILURES: "0",
  GITHUB_CLIENT_ID: "",
  GITHUB_CLIENT_SECRET: "",
  // Separate build output so a running dev server's .next is left alone.
  NEXT_DIST_DIR: ".next-e2e",
} as Record<string, string>;

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    locale: "ko-KR",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node tests/e2e/mock-gemini.mjs",
      port: MOCK_GEMINI_PORT,
      env: { MOCK_GEMINI_PORT: String(MOCK_GEMINI_PORT) },
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `npx next build && npx next start -p ${PORT}`,
      // /login, not /api/health: the health check needs the DB, which global setup may create later.
      url: `${BASE_URL}/login`,
      env: appEnv,
      timeout: 300_000,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
