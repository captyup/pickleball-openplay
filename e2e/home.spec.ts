import { expect, test } from "@playwright/test";

test("首頁顯示看板標題", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Open Play 看板" })).toBeVisible();
});
