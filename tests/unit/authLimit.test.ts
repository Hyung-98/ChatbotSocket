import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  authAttempt: {
    count: vi.fn(),
    createMany: vi.fn(),
    deleteMany: vi.fn(),
  },
};
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

const LIMIT_ENV = ["LOGIN_MAX_FAILURES", "LOGIN_IP_MAX_FAILURES", "SIGNUP_IP_HOURLY_LIMIT", "GUEST_IP_HOURLY_LIMIT"];

// Limits are read from env at import time.
async function load(env: Record<string, string> = {}) {
  vi.resetModules();
  for (const name of LIMIT_ENV) vi.stubEnv(name, env[name] ?? "");
  return import("@/lib/authLimit");
}

/** Failure counts per key ("email:…" / "ip:…"). */
function counts(byKey: Record<string, number>) {
  prismaMock.authAttempt.count.mockImplementation(async ({ where }: { where: { key: string } }) => byKey[where.key] ?? 0);
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const fn of Object.values(prismaMock.authAttempt)) fn.mockReset();
});

describe("clientIp", () => {
  it("takes the first x-forwarded-for hop, then x-real-ip", async () => {
    const { clientIp } = await load();
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientIp({ "x-real-ip": " 198.51.100.2 " })).toBe("198.51.100.2");
    expect(clientIp({ "x-forwarded-for": ["192.0.2.1"] })).toBe("192.0.2.1");
    expect(clientIp(undefined)).toBe("unknown");
  });
});

describe("loginAllowed", () => {
  it("blocks an email after 5 failures and an IP after 20 by default", async () => {
    const { loginAllowed } = await load();
    counts({ "email:me@x.io": 4, "ip:1.1.1.1": 19 });
    await expect(loginAllowed("me@x.io", "1.1.1.1")).resolves.toBe(true);

    counts({ "email:me@x.io": 5 });
    await expect(loginAllowed("me@x.io", "1.1.1.1")).resolves.toBe(false);

    counts({ "ip:1.1.1.1": 20 });
    await expect(loginAllowed("other@x.io", "1.1.1.1")).resolves.toBe(false);
  });

  it("counts only the last 15 minutes", async () => {
    const { loginAllowed } = await load();
    counts({});
    const before = Date.now();
    await loginAllowed("me@x.io", "1.1.1.1");
    const { where } = prismaMock.authAttempt.count.mock.calls[0][0];
    expect(where.kind).toBe("login");
    expect(before - where.createdAt.gte.getTime()).toBeGreaterThanOrEqual(15 * 60 * 1000);
    expect(before - where.createdAt.gte.getTime()).toBeLessThan(15 * 60 * 1000 + 1000);
  });

  it("0 turns a limit off", async () => {
    const { loginAllowed } = await load({ LOGIN_MAX_FAILURES: "0", LOGIN_IP_MAX_FAILURES: "0" });
    counts({ "email:me@x.io": 100, "ip:1.1.1.1": 100 });
    await expect(loginAllowed("me@x.io", "1.1.1.1")).resolves.toBe(true);
    expect(prismaMock.authAttempt.count).not.toHaveBeenCalled();
  });
});

describe("recordLoginFailure", () => {
  it("records the failure for both the email and the IP, and prunes old rows", async () => {
    const { recordLoginFailure } = await load();
    await recordLoginFailure("me@x.io", "1.1.1.1");
    expect(prismaMock.authAttempt.createMany).toHaveBeenCalledWith({
      data: [
        { kind: "login", key: "email:me@x.io" },
        { kind: "login", key: "ip:1.1.1.1" },
      ],
    });
    expect(prismaMock.authAttempt.deleteMany).toHaveBeenCalledOnce();
  });
});

describe("consumeCreateAttempt", () => {
  it("allows up to the hourly per-IP limit and counts each allowed attempt", async () => {
    const { consumeCreateAttempt } = await load({ SIGNUP_IP_HOURLY_LIMIT: "3" });
    counts({ "ip:1.1.1.1": 2 });
    await expect(consumeCreateAttempt("signup", "1.1.1.1")).resolves.toBe(true);
    expect(prismaMock.authAttempt.createMany).toHaveBeenCalledWith({ data: [{ kind: "signup", key: "ip:1.1.1.1" }] });

    prismaMock.authAttempt.createMany.mockClear();
    counts({ "ip:1.1.1.1": 3 });
    await expect(consumeCreateAttempt("signup", "1.1.1.1")).resolves.toBe(false);
    expect(prismaMock.authAttempt.createMany).not.toHaveBeenCalled();
  });

  it("uses the guest limit (default 10) for guest trials, and 0 turns it off", async () => {
    let mod = await load();
    counts({ "ip:1.1.1.1": 10 });
    await expect(mod.consumeCreateAttempt("guest", "1.1.1.1")).resolves.toBe(false);

    mod = await load({ GUEST_IP_HOURLY_LIMIT: "0" });
    prismaMock.authAttempt.count.mockClear();
    counts({ "ip:1.1.1.1": 10 });
    await expect(mod.consumeCreateAttempt("guest", "1.1.1.1")).resolves.toBe(true);
    expect(prismaMock.authAttempt.count).not.toHaveBeenCalled();
  });
});
