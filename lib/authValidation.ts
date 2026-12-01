// Input rules for email/password sign-up and sign-in, shared by the form and the API.

export const PASSWORD_MIN_LENGTH = 8;
/** bcrypt only uses the first 72 bytes, so longer passwords would silently match shorter ones. */
export const PASSWORD_MAX_BYTES = 72;
export const NAME_MAX_LENGTH = 50;
const EMAIL_MAX_LENGTH = 254;

/** Practical address check (local@domain.tld); the full RFC grammar accepts things nobody uses. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

/** Trimmed and lower-cased, so "Me@Example.com " and "me@example.com" are one account. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length <= EMAIL_MAX_LENGTH && EMAIL_PATTERN.test(email);
}

export type SignupInput = { email: string; password: string; name: string | null };

export type SignupValidation = { ok: true; value: SignupInput } | { ok: false; error: string };

/** Validates a sign-up request body. Returns the normalized values or a message for the user. */
export function validateSignup(body: unknown): SignupValidation {
  const { email, password, name } = (body ?? {}) as Record<string, unknown>;

  if (typeof email !== "string" || !isValidEmail(normalizeEmail(email))) {
    return { ok: false, error: "올바른 이메일 주소를 입력해주세요." };
  }
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, error: `비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상이어야 합니다.` };
  }
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) {
    return { ok: false, error: "비밀번호가 너무 깁니다." };
  }
  if (name !== undefined && name !== null && typeof name !== "string") {
    return { ok: false, error: "이름이 올바르지 않습니다." };
  }
  const trimmedName = typeof name === "string" ? name.trim() : "";
  if (trimmedName.length > NAME_MAX_LENGTH) {
    return { ok: false, error: `이름은 ${NAME_MAX_LENGTH}자 이하로 입력해주세요.` };
  }

  return { ok: true, value: { email: normalizeEmail(email), password, name: trimmedName || null } };
}
