import react from "@vitejs/plugin-react";
import { defineProject } from "vitest/config";

// 畫面元件的單元測試：在 jsdom 裡用 Testing Library 渲染元件。
// 實際在瀏覽器裡的操作由 repo 根目錄 e2e/ 的畫面測試負責。
export default defineProject({
  plugins: [react()],
  test: {
    name: "web",
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "acceptance/**/*.test.{ts,tsx}"],
  },
});
