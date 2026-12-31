import { defineConfig, devices } from "@playwright/test";

// 畫面測試（QA 腳本）。測試放在 e2e/，對著真的跑起來的 apps/web 操作。
// 埠號由 harness/gate.ts 的 e2e 檢查挑一個沒人用的傳進來，多個任務同時跑才不會撞在一起。
const port = Number(process.env["E2E_PORT"] ?? "4173");

export default defineConfig({
  testDir: "e2e",
  outputDir: "reports/e2e",
  forbidOnly: true,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${String(port)}`,
    // 每個測試結束時留一張截圖，QA 關會收進任務目錄當作證據。
    screenshot: "on",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm --filter @openplay/web exec vite --port ${String(port)} --strictPort`,
    url: `http://localhost:${String(port)}`,
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "pipe",
  },
});
