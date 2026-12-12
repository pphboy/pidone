import { defineConfig } from "@playwright/test";
const port = Number(process.env.PIDONE_E2E_PORT ?? 4410);
const httpsPort = Number(process.env.PIDONE_E2E_HTTPS_PORT ?? 0);
const baseURL = httpsPort ? `https://127.0.0.1:${httpsPort}` : `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: "tests/browser",
  ...(process.env.PIDONE_E2E_RUN && { globalSetup: "./tests/e2e-ownership.ts" }),
  ...(process.env.PIDONE_E2E_OUTPUT && { outputDir: process.env.PIDONE_E2E_OUTPUT + "/results" }),
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  projects: httpsPort ? [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
  ] : undefined,
  use: {
    baseURL,
    ignoreHTTPSErrors: Boolean(httpsPort),
    viewport: { width: 1440, height: 1000 },
    headless: true,
    locale: "zh-CN",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "pnpm exec tsx tests/e2e-server.ts",
    // In isolated runs, let our child bind first. URL preflight can see a
    // different server's catch-all 200 before the child can report EADDRINUSE.
    ...(process.env.PIDONE_E2E_RUN
      ? { wait: { stdout: /PiDone E2E server ready/ } }
      : { url: `${baseURL}/api/health` }),
    ignoreHTTPSErrors: Boolean(httpsPort),
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
