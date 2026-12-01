import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

// A 1x1 red PNG.
const RED_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  "base64",
);

async function startGuest(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: "가입 없이 게스트로 체험하기" }).click();
  await expect(page).toHaveURL("/");
  await expect(input(page)).toBeVisible();
}

const input = (page: Page) => page.getByPlaceholder("메시지를 입력하세요...");
const sendButton = (page: Page) => page.getByRole("button", { name: "전송" });
const stopButton = (page: Page) => page.getByRole("button", { name: "답변 생성 중지" });
// The chat's error banner. (Next.js's route announcer is also role="alert", so filter by text.)
const errorBanner = (page: Page) => page.getByRole("alert").filter({ hasText: "다시 시도해주세요" });

/** Text shown in the conversation, ignoring the input box (React mirrors a textarea's value into its text). */
const shown = (page: Page, text: string | RegExp) => page.getByText(text).and(page.locator(":not(textarea)"));

async function send(page: Page, text: string) {
  await input(page).fill(text);
  await sendButton(page).click();
}

test("signed-out visitors are sent to the login page", async ({ page }) => {
  await page.goto("/stats");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("button", { name: "가입 없이 게스트로 체험하기" })).toBeVisible();
});

test("a guest can chat: streamed reply, generated title, saved history", async ({ page }) => {
  await startGuest(page);
  await send(page, "안녕하세요");

  await expect(page.getByText("Echo: 안녕하세요")).toBeVisible();
  await expect(page.getByRole("heading", { name: "테스트 대화" })).toBeVisible();

  await page.reload();
  await expect(page.getByText("Echo: 안녕하세요")).toBeVisible();
});

test("a failed send removes the question and puts it back in the input", async ({ page }) => {
  await startGuest(page);
  await send(page, "[e2e:503] 실패할 질문");

  // Three attempts with backoff, then the "busy" message.
  await expect(errorBanner(page)).toContainText("서비스가 일시적으로 혼잡합니다", { timeout: 20_000 });
  await expect(input(page)).toHaveValue("[e2e:503] 실패할 질문");
  await expect(shown(page, "[e2e:503] 실패할 질문")).toHaveCount(0);

  // Not left behind on the server either.
  await page.reload();
  await expect(shown(page, "[e2e:503] 실패할 질문")).toHaveCount(0);
});

test("a failed send also restores the attachment", async ({ page }) => {
  await startGuest(page);
  await page.locator('input[type="file"]').setInputFiles({ name: "red.png", mimeType: "image/png", buffer: RED_PNG });
  await expect(page.getByAltText("red.png")).toBeVisible();

  await send(page, "[e2e:503] 이미지 질문");
  await expect(errorBanner(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByAltText("red.png")).toHaveCount(1); // back in the input preview
  await expect(input(page)).toHaveValue("[e2e:503] 이미지 질문");
});

test("unsupported attachments are rejected in the browser", async ({ page }) => {
  await startGuest(page);
  // alert() blocks the page, so dismiss it as soon as it opens (setInputFiles waits on it).
  let message = "";
  page.once("dialog", (dialog) => {
    message = dialog.message();
    void dialog.dismiss();
  });
  await page.locator('input[type="file"]').setInputFiles({ name: "doc.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") });
  await expect.poll(() => message).toContain("doc.pdf");
  await expect(page.getByText("doc.pdf")).toHaveCount(0);
});

test("stop keeps the partial reply, and the server saves it", async ({ page }) => {
  await startGuest(page);
  await send(page, "[e2e:slow] 길게 설명해줘");

  await expect(page.getByText(/문장 3\./)).toBeVisible();
  await stopButton(page).click();
  await expect(sendButton(page)).toBeVisible();
  await expect(page.getByText(/문장 1\./)).toBeVisible();
  await expect(page.getByText(/문장 60\./)).toHaveCount(0);
  await expect(errorBanner(page)).toHaveCount(0);

  // The server saves the partial reply when it notices the disconnect (on its next chunk).
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(/문장 1\./)).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  await expect(page.getByText(/문장 60\./)).toHaveCount(0);
});

test("regenerate replaces the reply instead of adding one", async ({ page }) => {
  await startGuest(page);
  await send(page, "재생성 테스트");
  await expect(page.getByText("Echo: 재생성 테스트")).toBeVisible();

  await page.getByRole("button", { name: "재생성" }).click();
  await expect(sendButton(page)).toBeVisible();
  await expect(page.getByText("Echo: 재생성 테스트")).toHaveCount(1);

  await page.reload();
  await expect(page.getByText("Echo: 재생성 테스트")).toHaveCount(1);
});

test("the dashboard lists the calls just made", async ({ page }) => {
  await startGuest(page);
  await send(page, "대시보드 확인");
  await expect(page.getByText("Echo: 대시보드 확인")).toBeVisible();

  await page.getByRole("button", { name: "사용자 메뉴" }).click();
  await page.getByRole("link", { name: "운영 대시보드" }).click();
  await expect(page).toHaveURL("/stats");
  await expect(page.getByRole("heading", { name: "운영 대시보드" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "최근 호출" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "메시지" }).first()).toBeVisible();
});

const uniqueEmail = () => `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
const emailInput = (page: Page) => page.getByRole("textbox", { name: "이메일" });
const passwordInput = (page: Page) => page.getByLabel("비밀번호");
const formAlert = (page: Page) => page.getByRole("alert").filter({ hasText: /\S/ }).and(page.locator("p"));

test("the login page hides GitHub sign-in when OAuth isn't configured", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "가입 없이 게스트로 체험하기" })).toBeVisible();
  await expect(page.getByRole("button", { name: "GitHub으로 계속하기" })).toHaveCount(0);
});

test("sign-up rejects a malformed email, then signs up and in with a valid one", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "회원가입", exact: true }).first().click();
  await emailInput(page).fill("not-an-email");
  await passwordInput(page).fill("password123");
  await page.locator("form").getByRole("button", { name: "회원가입" }).click();
  await expect(formAlert(page)).toHaveText("올바른 이메일 주소를 입력해주세요.");

  // The API checks too, not just the form.
  const res = await page.request.post("/api/auth/signup", { data: { email: "me@nowhere", password: "password123" } });
  expect(res.status()).toBe(400);

  await emailInput(page).fill(uniqueEmail());
  await page.locator("form").getByRole("button", { name: "회원가입" }).click();
  await expect(page).toHaveURL("/");
  await expect(input(page)).toBeVisible();
});

test("sign-in locks an email for a while after 5 wrong passwords", async ({ page, request }) => {
  const email = uniqueEmail();
  expect((await request.post("/api/auth/signup", { data: { email, password: "right-password" } })).status()).toBe(201);

  await page.goto("/login");
  await emailInput(page).fill(email);
  const submit = page.locator("form").getByRole("button", { name: "로그인" });
  for (let i = 0; i < 5; i++) {
    await passwordInput(page).fill(`wrong-${i}`);
    await submit.click();
    await expect(formAlert(page)).toHaveText("이메일 또는 비밀번호가 올바르지 않습니다.");
  }

  // Even the right password is refused now.
  await passwordInput(page).fill("right-password");
  await submit.click();
  await expect(formAlert(page)).toContainText("로그인 시도가 너무 많습니다");
  await expect(page).toHaveURL(/\/login/);
});

test("a signed-in tab whose user was deleted is sent back to sign in", async ({ page }) => {
  await startGuest(page);
  const session = await (await page.request.get("/api/auth/session")).json();
  const db = new Client({
    connectionString: process.env.E2E_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/ai_chatbot_e2e",
  });
  await db.connect();
  try {
    await db.query('DELETE FROM "User" WHERE id = $1', [session.user.id]);
  } finally {
    await db.end();
  }

  // The tab is still open; its next API call gets 401 and the stale cookie is cleared.
  await send(page, "삭제된 사용자의 질문");
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
});
