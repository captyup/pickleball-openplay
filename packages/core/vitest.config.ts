import { defineProject } from "vitest/config";

// 這份設定必須能獨立執行：Stryker 無法只挑 monorepo 裡的一個 project。
export default defineProject({
  test: {
    name: "core",
    include: ["src/**/*.test.ts", "acceptance/**/*.test.ts"],
  },
});
