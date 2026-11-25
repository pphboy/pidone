import { AgentResources } from "../src/server/agent-resources.js";
import { testConfig } from "./helpers.js";

const [data, global] = process.argv.slice(2) as [string, string];
const config = testConfig(data, data, 4310);
config.globalSkillsDir = global;
const resources = new AgentResources(config);
const lease = await resources.acquire("main");
process.stdout.write("ready\n");
process.stdin.once("data", () => {
  lease.release();
  setTimeout(() => process.exit(0), 200);
});
process.stdin.resume();
