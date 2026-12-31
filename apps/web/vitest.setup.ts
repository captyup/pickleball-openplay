import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// 這個專案沒有開 globals，Testing Library 不會自動清理；每個測試結束後把渲染出來的畫面卸掉。
afterEach(() => {
  cleanup();
});
