import { defineConfig } from "vitest/config";
import { initializeAgentProcessEnvironment } from "./src/server/agent-environment.js";

initializeAgentProcessEnvironment();
export default defineConfig({
  test: {
    include: ["tests/**/*.test.{ts,mjs}"],
    env: { OPENSPEC_TELEMETRY: "0" },
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
