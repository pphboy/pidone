import { createAgentSession } from "@earendil-works/pi-coding-agent";
import { join, resolve } from "node:path";
import { ccProfile } from "./cc-profile.js";
import { prepareDemo } from "./prepare-demo.js";
import { serverConfig, loadSettings } from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import { AgentFactory } from "../src/server/agents.js";
import { Runtime } from "../src/server/runtime.js";
import { buildFixtureServer as buildServer } from "../tests/project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "../tests/project-server.js";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";

initializeAgentProcessEnvironment();
const profile = await ccProfile();
const project = await prepareDemo(
  process.env.PIDONE_TEST_PROJECT ?? ".demo/project",
);
const port = Number(process.env.PIDONE_TEST_PORT ?? 4310);
const config = serverConfig(
  project,
  resolve(process.env.PIDONE_TEST_DATA ?? ".pidone/demo"),
  port,
);
config.globalSkillsDir = join(config.dataDir, "global-skills");
await loadSettings(config);
const store = new Store(join(config.dataDir, "pidone.sqlite"));
const runtime = new Runtime(
  config,
  store,
  new AgentFactory(config, store, createAgentSession, profile),
);
const app = await buildServer(config, store, {
  snapshot: () => runtime.snapshot(),
  onClose: async () => {
    await runtime.close();
    store.close();
  },
});
registerRuntimeRoutes(app, runtime);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
await app.listen({ host: config.host, port });
store.markInterrupted();
console.log(
  `PiDone real SDK validation: http://127.0.0.1:${port}/projects/P-000000000001 · ${profile.model}`,
);
