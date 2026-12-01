import { describe, expect, it } from "vitest";
import { isValidEmail, normalizeEmail, validateSignup } from "@/lib/authValidation";

describe("email rules", () => {
  it("normalizes case and surrounding spaces", () => {
    expect(normalizeEmail("  Me@Example.COM ")).toBe("me@example.com");
  });

  it("accepts ordinary addresses and rejects malformed ones", () => {
    expect(isValidEmail("me@example.com")).toBe(true);
    expect(isValidEmail("first.last+tag@mail.example.co.kr")).toBe(true);
    for (const bad of ["", "me", "me@", "@example.com", "me@example", "me@@example.com", "me @example.com", "me@.com"]) {
      expect(isValidEmail(bad), bad).toBe(false);
    }
    expect(isValidEmail(`${"a".repeat(250)}@x.io`)).toBe(false);
  });
});

describe("validateSignup", () => {
  it("returns normalized values", () => {
    expect(validateSignup({ email: " Me@Example.com", password: "password1", name: "  홍길동 " })).toEqual({
      ok: true,
      value: { email: "me@example.com", password: "password1", name: "홍길동" },
    });
    expect(validateSignup({ email: "me@example.com", password: "password1" })).toEqual({
      ok: true,
      value: { email: "me@example.com", password: "password1", name: null },
    });
  });

  it("rejects bad input with a message for the user", () => {
    const cases: [unknown, string][] = [
      [null, "이메일"],
      [{ email: "not-an-email", password: "password1" }, "이메일"],
      [{ email: ["me@example.com"], password: "password1" }, "이메일"],
      [{ email: "me@example.com", password: "short" }, "8자 이상"],
      [{ email: "me@example.com", password: 12345678 }, "8자 이상"],
      // 25 three-byte characters = 75 bytes, past bcrypt's 72-byte limit.
      [{ email: "me@example.com", password: "가".repeat(25) }, "너무 깁니다"],
      [{ email: "me@example.com", password: "password1", name: 42 }, "이름"],
      [{ email: "me@example.com", password: "password1", name: "a".repeat(51) }, "50자"],
    ];
    for (const [body, message] of cases) {
      const result = validateSignup(body);
      expect(result.ok, JSON.stringify(body)).toBe(false);
      if (!result.ok) expect(result.error).toContain(message);
    }
  });
});
