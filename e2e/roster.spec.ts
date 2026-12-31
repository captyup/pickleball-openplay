import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// 驗收「輸入選手名單並顯示等待名單」。
// 需求沒指定的介面，這裡的約定如下：
// - 「等待名單」區塊是名稱為「等待名單」的 region（例如帶 aria-labelledby 的 <section>）。
// - 區塊裡每位選手是一個 listitem，內容依序是名字與「N 場」。

const DUPLICATE_MESSAGE = "這個名字已經在名單裡";
const EMPTY_MESSAGE = "還沒有選手";

function nameInput(page: Page) {
  return page.getByLabel("選手名字");
}

function addButton(page: Page) {
  return page.getByRole("button", { name: "加入" });
}

function roster(page: Page) {
  return page.getByRole("region", { name: "等待名單" });
}

function players(page: Page) {
  return roster(page).getByRole("listitem");
}

async function addPlayer(page: Page, name: string) {
  await nameInput(page).fill(name);
  await addButton(page).click();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("首頁保留標題，並有「選手名字」輸入框與「加入」按鈕", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "Open Play 看板" })).toBeVisible();
  await expect(nameInput(page)).toBeVisible();
  await expect(addButton(page)).toBeVisible();
});

test("還沒有任何選手時，等待名單區塊顯示「還沒有選手」", async ({ page }) => {
  await expect(roster(page).getByText(EMPTY_MESSAGE)).toBeVisible();
  await expect(players(page)).toHaveCount(0);
});

test("按「加入」後選手出現在等待名單、顯示 0 場，輸入框清空", async ({ page }) => {
  await addPlayer(page, "小明");

  await expect(players(page)).toHaveText([/小明\D*0 場/]);
  await expect(nameInput(page)).toHaveValue("");
  await expect(roster(page).getByText(EMPTY_MESSAGE)).toBeHidden();
});

test("按 Enter 也能加入選手，輸入框清空", async ({ page }) => {
  await nameInput(page).fill("小華");
  await nameInput(page).press("Enter");

  await expect(players(page)).toHaveText([/小華\D*0 場/]);
  await expect(nameInput(page)).toHaveValue("");
});

test("陸續加入的選手依加入時間先後排列", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-01-01T10:00:00Z"));
  await addPlayer(page, "丙");
  await page.clock.setFixedTime(new Date("2026-01-01T10:01:00Z"));
  await addPlayer(page, "甲");
  await page.clock.setFixedTime(new Date("2026-01-01T10:02:00Z"));
  await addPlayer(page, "乙");

  await expect(players(page)).toHaveText([/丙\D*0 場/, /甲\D*0 場/, /乙\D*0 場/]);
});

test("名單順序由 waitingList 依開始等待的時間決定，而不是按下加入的順序", async ({ page }) => {
  // 刻意把瀏覽器時間往回撥：後加入的人開始等待的時間較早，應排在前面。
  await page.clock.setFixedTime(new Date("2026-01-01T10:05:00Z"));
  await addPlayer(page, "小明");
  await page.clock.setFixedTime(new Date("2026-01-01T10:00:00Z"));
  await addPlayer(page, "小華");

  await expect(players(page)).toHaveText([/小華\D*0 場/, /小明\D*0 場/]);
});

test("名字前後的空白會去掉，去掉後相同的名字視為重複", async ({ page }) => {
  await addPlayer(page, "  小明  ");
  await expect(players(page)).toHaveText([/^小明\D*0 場/]);

  await addPlayer(page, "小明");

  await expect(page.getByText(DUPLICATE_MESSAGE)).toBeVisible();
  await expect(players(page)).toHaveCount(1);
});

test("空字串或只有空白的名字不會加入，名單不變", async ({ page }) => {
  await addPlayer(page, "");
  await addPlayer(page, "   ");

  await expect(players(page)).toHaveCount(0);
  await expect(roster(page).getByText(EMPTY_MESSAGE)).toBeVisible();

  await addPlayer(page, "小明");
  await addPlayer(page, "   ");
  await nameInput(page).press("Enter");

  await expect(players(page)).toHaveText([/小明\D*0 場/]);
});

test("名字已在名單裡時不加入並顯示提示，下一次成功加入後提示消失", async ({ page }) => {
  await addPlayer(page, "小明");
  await expect(page.getByText(DUPLICATE_MESSAGE)).toBeHidden();

  await addPlayer(page, " 小明 ");

  await expect(page.getByText(DUPLICATE_MESSAGE)).toBeVisible();
  await expect(players(page)).toHaveText([/小明\D*0 場/]);

  await addPlayer(page, "小華");

  await expect(page.getByText(DUPLICATE_MESSAGE)).toBeHidden();
  await expect(players(page)).toHaveText([/小明\D*0 場/, /小華\D*0 場/]);
});

test("名單只放在記憶體，重新整理後回到沒有選手", async ({ page }) => {
  await addPlayer(page, "小明");
  await expect(players(page)).toHaveCount(1);

  await page.reload();

  await expect(roster(page).getByText(EMPTY_MESSAGE)).toBeVisible();
  await expect(players(page)).toHaveCount(0);
});
