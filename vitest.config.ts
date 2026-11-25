import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    env: { OPENSPEC_TELEMETRY: "0" },
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
