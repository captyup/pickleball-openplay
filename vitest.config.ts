import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["packages/core", "apps/api", "apps/web", "harness"],
    coverage: {
      provider: "istanbul",
      reporter: ["json", "text-summary"],
      reportsDirectory: "coverage",
      include: ["packages/*/src/**/*.{ts,tsx}", "apps/*/src/**/*.{ts,tsx}"],
      exclude: ["**/*.test.{ts,tsx}"],
    },
  },
});
