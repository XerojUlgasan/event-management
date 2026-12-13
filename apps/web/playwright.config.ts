import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*-e2e.test.ts",
  workers: 1,
  // The room supplies Playwright's PLAYWRIGHT_TEST_BASE_URL for relative URLs.
  use: { browserName: "chromium", headless: true },
});
