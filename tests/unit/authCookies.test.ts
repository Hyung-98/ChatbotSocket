import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import path from "node:path";

// NextAuth's own cookie defaults (not exported via package "exports", so load the file directly).
const { defaultCookies } = createRequire(import.meta.url)(
  path.resolve("node_modules/next-auth/core/lib/cookie.js"),
) as { defaultCookies: (useSecureCookies: boolean) => { sessionToken: { name: string } } };

// lib/authCookies.ts reads env at import time, so re-import it for each case.
async function load(env: { VERCEL?: string; NEXTAUTH_URL?: string }) {
  vi.resetModules();
  vi.stubEnv("VERCEL", env.VERCEL ?? "");
  vi.stubEnv("NEXTAUTH_URL", env.NEXTAUTH_URL ?? "");
  return import("@/lib/authCookies");
}

afterEach(() => vi.unstubAllEnvs());

describe("session cookie settings", () => {
  // Regression: an http NEXTAUTH_URL on Vercel made the middleware read the
  // non-secure cookie while the server wrote "__Secure-…", looping / <-> /login.
  it("uses secure cookies on Vercel even when NEXTAUTH_URL is http", async () => {
    const { USE_SECURE_COOKIES, SESSION_COOKIE_NAME } = await load({ VERCEL: "1", NEXTAUTH_URL: "http://localhost:3100" });
    expect(USE_SECURE_COOKIES).toBe(true);
    expect(SESSION_COOKIE_NAME).toBe("__Secure-next-auth.session-token");
  });

  it("uses secure cookies when NEXTAUTH_URL is https (self-hosted behind TLS)", async () => {
    const { USE_SECURE_COOKIES } = await load({ NEXTAUTH_URL: "https://chat.example.com" });
    expect(USE_SECURE_COOKIES).toBe(true);
  });

  it("uses plain cookies for local http development", async () => {
    const { USE_SECURE_COOKIES, SESSION_COOKIE_NAME } = await load({ NEXTAUTH_URL: "http://localhost:3100" });
    expect(USE_SECURE_COOKIES).toBe(false);
    expect(SESSION_COOKIE_NAME).toBe("next-auth.session-token");
  });

  it.each([
    { VERCEL: "1", NEXTAUTH_URL: "http://localhost:3100" },
    { NEXTAUTH_URL: "https://chat.example.com" },
    { NEXTAUTH_URL: "http://localhost:3100" },
    {},
  ])("middleware cookie name matches what NextAuth writes (%o)", async (env) => {
    const { USE_SECURE_COOKIES, SESSION_COOKIE_NAME } = await load(env);
    expect(SESSION_COOKIE_NAME).toBe(defaultCookies(USE_SECURE_COOKIES).sessionToken.name);
  });
});
