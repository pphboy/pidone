import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/browser",
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: "http://127.0.0.1:4410",
    viewport: { width: 1440, height: 1000 },
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "pnpm exec tsx tests/e2e-server.ts",
    url: "http://127.0.0.1:4410/api/health",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
