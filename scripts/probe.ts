import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession } from "@earendil-works/pi-coding-agent";
import { ccProfile } from "./cc-profile.js";
import { Store } from "../src/server/store.js";
import { serverConfig } from "../src/server/config.js";
import { AgentFactory } from "../src/server/agents.js";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";

initializeAgentProcessEnvironment();
const profile = await ccProfile();
const root = await mkdtemp(join(tmpdir(), "pidone-agent-probe-"));
const store = new Store(":memory:");
const session = store.createSession("Real SDK probe");
const config = { ...serverConfig(process.cwd(), root, 4310), globalModelSettingsFile: join(root, "models.sqlite"), globalSkillsDir: join(root, "global-skills") };
const factory = new AgentFactory(
  config,
  store,
  createAgentSession,
  profile,
);
let actor;
try {
  actor = await factory.createActor({
    role: "main",
    taskId: null,
    sessionId: session.id,
    name: "SDK connectivity check",
    cwd: process.cwd(),
    tools: [],
  });
  const response = await actor.run("Respond OK.");
  console.log(
    JSON.stringify({
      provider: profile.provider,
      model: profile.model,
      response: response.trim(),
      sdkAgent: true,
    }),
  );
} catch (error) {
  console.error(
    profile.redact(error instanceof Error ? error.message : String(error)),
  );
  process.exitCode = 1;
} finally {
  actor?.dispose();
  factory.modelSettingsStore.close();
  store.close();
}
