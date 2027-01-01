import { expect, test, type Page } from "@playwright/test";

const FAKE_LLM = "http://localhost:3103";

async function send(page: Page, text: string) {
  await page.getByLabel("メッセージ").fill(text);
  await page.getByRole("button", { name: "送信" }).click();
}

// Next.js has its own role=alert element (the route announcer); this is the chat error banner only.
const errorBanner = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');
const assistantBubbles = (page: Page) => page.locator('[data-role="assistant"]');
const userBubbles = (page: Page) => page.locator('[data-role="user"]');
const historyButton = (page: Page, title: string) =>
  page.getByRole("navigation", { name: "会話の履歴" }).getByRole("button", { name: title, exact: true });

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page, request }) => {
  await request.post(`${FAKE_LLM}/__control`, { data: { failNext: 0 } });
  await page.goto("/");
});

test("starts empty: no history and a prompt to begin", async ({ page }) => {
  await expect(page.getByText("履歴はまだありません。")).toBeVisible();
  await expect(page.getByText("メッセージを送って会話を始めましょう。")).toBeVisible();
  await expect(page.getByRole("button", { name: "送信" })).toBeDisabled();
});

test("sends a message, shows the answer, and adds the conversation to the history", async ({ page }) => {
  await send(page, "こんにちは");

  await expect(userBubbles(page)).toHaveText(["こんにちは"]);
  await expect(assistantBubbles(page)).toHaveText(["了解しました:こんにちは(履歴1件)"]);
  await expect(historyButton(page, "こんにちは")).toBeVisible();
  await expect(page.getByLabel("メッセージ")).toHaveValue("");
});

test("shows the answer piece by piece while it is still being produced", async ({ page }) => {
  await send(page, "[slow] 逐次表示");
  const answer = assistantBubbles(page);

  // The first piece is on screen while the stop button is still there, i.e. before the answer is complete.
  await expect(answer).toContainText("了解しました");
  await expect(page.getByRole("button", { name: "停止" })).toBeVisible();
  await expect(answer).not.toContainText("履歴1件");

  await expect(answer).toContainText("履歴1件", { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "停止" })).toBeHidden();
  await expect(page.getByRole("button", { name: "送信" })).toBeVisible();
});

test("keeps the history after a reload and continues a conversation with its earlier messages", async ({ page }) => {
  await send(page, "履歴テストA");
  await expect(assistantBubbles(page)).toHaveText(["了解しました:履歴テストA(履歴1件)"]);

  await page.reload();
  await expect(userBubbles(page)).toHaveCount(0); // a reload starts on an empty chat
  await historyButton(page, "履歴テストA").click();
  await expect(userBubbles(page)).toHaveText(["履歴テストA"]);
  await expect(assistantBubbles(page)).toHaveText(["了解しました:履歴テストA(履歴1件)"]);

  await send(page, "履歴テストB");
  // 2 stored messages + the new question are sent to the LLM.
  await expect(assistantBubbles(page)).toHaveText([
    "了解しました:履歴テストA(履歴1件)",
    "了解しました:履歴テストB(履歴3件)",
  ]);
  // Same conversation: no second history entry for the follow-up.
  await expect(historyButton(page, "履歴テストB")).toHaveCount(0);
});

test("the new-conversation button starts a separate conversation", async ({ page }) => {
  await send(page, "会話その1");
  await expect(assistantBubbles(page)).toHaveCount(1);

  await page.getByRole("button", { name: "新しい会話" }).click();
  await expect(page.getByText("メッセージを送って会話を始めましょう。")).toBeVisible();

  await send(page, "会話その2");
  await expect(assistantBubbles(page)).toHaveText(["了解しました:会話その2(履歴1件)"]);
  await expect(historyButton(page, "会話その1")).toBeVisible();
  await expect(historyButton(page, "会話その2")).toBeVisible();
});

test("renders the answer as Markdown and neutralises hostile content", async ({ page, request }) => {
  await send(page, "[md] 書式");
  const answer = assistantBubbles(page);

  await expect(answer.locator("strong")).toHaveText("重要");
  await expect(answer.locator("li")).toHaveText(["りんご", "みかん"]);
  const link = answer.getByRole("link", { name: "公式サイト" });
  await expect(link).toHaveAttribute("href", "https://example.com/docs");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");

  // Raw HTML from the model is shown as text, never run; images are not loaded.
  await expect(answer.locator("script")).toHaveCount(0);
  await expect(answer.locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  const state = await (await request.get(`${FAKE_LLM}/__state`)).json();
  expect(state.leakHits).toBe(0);
});

test("a failed answer shows an error, and Resend asks again", async ({ page, request }) => {
  await request.post(`${FAKE_LLM}/__control`, { data: { failNext: 1 } });

  await send(page, "失敗テスト");
  const alert = errorBanner(page);
  await expect(alert).toContainText("AIからの応答を取得できませんでした");
  await expect(userBubbles(page)).toHaveText(["失敗テスト"]);
  await expect(assistantBubbles(page)).toHaveCount(0);
  await expect(alert).not.toContainText("llm_failed");

  await alert.getByRole("button", { name: "再送" }).click();

  await expect(assistantBubbles(page)).toHaveText(["了解しました:失敗テスト(履歴2件)"]);
  await expect(alert).toBeHidden();
});

test("an answer cut off midway is discarded on screen and not saved", async ({ page }) => {
  await send(page, "[cut] 途中切断");

  await expect(errorBanner(page)).toBeVisible();
  await expect(assistantBubbles(page)).toHaveCount(0);
  await expect(page.getByText("途中まで")).toHaveCount(0);

  await page.reload();
  await historyButton(page, "[cut] 途中切断").click();
  await expect(userBubbles(page)).toHaveText(["[cut] 途中切断"]);
  await expect(assistantBubbles(page)).toHaveCount(0);
});

test("the stop button discards the partial answer without an error and the chat stays usable", async ({ page }) => {
  await send(page, "[slow] 停止テスト");
  await expect(assistantBubbles(page)).toContainText("了解しました");

  await page.getByRole("button", { name: "停止" }).click();

  await expect(page.getByRole("button", { name: "送信" })).toBeVisible();
  await expect(assistantBubbles(page)).toHaveCount(0);
  await expect(errorBanner(page)).toHaveCount(0);

  await send(page, "停止のあと");
  await expect(assistantBubbles(page)).toContainText("了解しました:停止のあと");
});

test("Enter confirming a Japanese IME conversion does not send; Shift+Enter adds a line; plain Enter sends", async ({
  page,
}) => {
  const box = page.getByLabel("メッセージ");
  await box.fill("変換中");

  await box.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(userBubbles(page)).toHaveCount(0);
  await expect(box).toHaveValue("変換中");

  await box.press("Shift+Enter");
  await box.pressSequentially("次の行");
  await expect(box).toHaveValue("変換中\n次の行");
  await expect(userBubbles(page)).toHaveCount(0);

  await box.press("Enter");
  await expect(userBubbles(page)).toHaveCount(1);
  await expect(box).toHaveValue("");
});

test("talks to the stand-in LLM with the configured app key and user id, never the real API", async ({ request }) => {
  const state = await (await request.get(`${FAKE_LLM}/__state`)).json();

  expect(state.tokenCalls).toBeGreaterThan(0);
  expect(state.chatCalls).toBeGreaterThan(0);
  expect(state.lastChat.stream).toBe(true);
  expect(JSON.parse(state.lastChat.user)).toEqual({ appkey: "e2e-app-key", user: "e2e-user-id" });
});
