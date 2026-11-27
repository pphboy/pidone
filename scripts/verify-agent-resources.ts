import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createAgentSession,
  ModelRuntime,
} from "@earendil-works/pi-coding-agent";
import { AgentFactory } from "../src/server/agents.js";
import { AgentResources } from "../src/server/agent-resources.js";
import { loadSettings, serverConfig } from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";

initializeAgentProcessEnvironment();
/**
 * Controlled acceptance for project Skill resources. It uses the real SDK
 * session and file tools against a local offline model, not a real upstream
 * model, and never writes to the user's daily project data.
 */
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const evidenceDir = join(process.cwd(), ".pidone", "agent-resources-acceptance", stamp);
const root = await mkdtemp(join(tmpdir(), "pidone-resource-acceptance-"));
const otherProject = await mkdtemp(join(tmpdir(), "pidone-resource-other-"));
const config = serverConfig(root, await mkdtemp(join(tmpdir(), "pidone-resource-data-")), 4399);
const secondConfig = serverConfig(otherProject, await mkdtemp(join(tmpdir(), "pidone-resource-other-data-")), 4398);
config.globalSkillsDir = join(config.dataDir, "global-skills");
secondConfig.globalSkillsDir = join(secondConfig.dataDir, "global-skills");
await loadSettings(config);
await loadSettings(secondConfig);
await writeFile(join(otherProject, "UNCHANGED.md"), "another project stays untouched");
const store = new Store(":memory:");
const resources = new AgentResources(config);
const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64");
await writeFile(join(root, "AGENTS.md"), "ACCEPTANCE_PROJECT_RULE\n");
const source = await mkdtemp(join(tmpdir(), "pidone-resource-source-"));
await mkdir(join(source, "acceptance-kit", "references"), { recursive: true });
await mkdir(join(source, "acceptance-kit", "assets"), { recursive: true });
await writeFile(
  join(source, "acceptance-kit", "SKILL.md"),
  "---\nname: acceptance-kit\ndescription: ACCEPTANCE_INDEX\n---\n\nACCEPTANCE_BODY\n",
);
await writeFile(join(source, "acceptance-kit", "references", "guide.md"), "ACCEPTANCE_REFERENCE\n");
const raw = Buffer.from([0, 1, 2, 255]);
await writeFile(join(source, "acceptance-kit", "assets", "logo.bin"), raw);
const files = await Promise.all(
  ["SKILL.md", "references/guide.md", "assets/logo.bin"].map(async (path) => ({
    path: `acceptance-kit/${path}`,
    data: b64(await readFile(join(source, "acceptance-kit", path))),
  })),
);
const created = await resources.importSkill({ files });
await resources.setRoleSkill("worker", created.id, true, created.selectionVersion);
await resources.writeInstruction("worker", "ACCEPTANCE_ROLE_RULE", (await resources.list()).roles
  .find((role) => role.role === "worker")!.instructionVersion);
const snapshot = await resources.snapshot("worker");
const lease = await resources.use(snapshot);
const models = await ModelRuntime.create({ refreshOnCreate: false });
models.registerProvider("acceptance-offline", {
  baseUrl: "http://127.0.0.1:9",
  apiKey: "offline",
  api: "anthropic-messages",
  models: [{
    id: "offline", name: "Offline", reasoning: false, input: ["text"],
    contextWindow: 32000, maxTokens: 1000,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }],
});
const factory = new AgentFactory(config, store, createAgentSession, {
  models, provider: "acceptance-offline", model: "offline",
});
const actor = await factory.createActor({
  role: "worker", taskId: null, sessionId: store.createSession("Acceptance").id,
  name: "Acceptance Worker", cwd: root, tools: [], persistConversation: false,
  resources: snapshot,
});
let busyRejected = false;
try {
  const loaded = actor.sdk.resourceLoader.getSkills().skills;
  const prompt = actor.sdk.systemPrompt;
  const reference = join(loaded[0]!.baseDir, "references", "guide.md");
  const read = await actor.sdk.getToolDefinition("read")!.execute(
    "acceptance-read", { path: reference }, undefined, undefined,
    { cwd: root, sessionManager: actor.sdk.sessionManager } as never,
  );
  try {
    await resources.deleteSkill(created.id, created.contentVersion);
  } catch (error) {
    busyRejected = (error as { code?: string }).code === "SKILL_IN_USE";
  }
  const roleInstructions = actor.sdk.resourceLoader.getAgentsFiles().agentsFiles
    .filter((file) => file.content.includes("ACCEPTANCE_ROLE_RULE"));
  const binary = await resources.readFile(created.id, "assets/logo.bin");
  const evidence = {
    generatedAt: new Date().toISOString(),
    controlledSdkVerification: true,
    realUpstreamModelBehavior: false,
    skill: {
      name: created.name,
      onlySelectedSkillLoaded: loaded.map((skill) => skill.name).join(",") === "acceptance-kit",
      indexOnlyInPrompt: prompt.includes("ACCEPTANCE_INDEX") &&
        !prompt.includes("ACCEPTANCE_BODY") && !prompt.includes("ACCEPTANCE_REFERENCE"),
      referenceReadThroughNativeTool: JSON.stringify(read).includes("ACCEPTANCE_REFERENCE"),
      roleInstructionAppliedOnce: roleInstructions.length === 1,
      binaryPreserved: binary.encoding === "base64" &&
        Buffer.from(binary.content, "base64").equals(raw),
    },
    activeUseProtectedDirectory: busyRejected,
    projectInstructionLoaded: prompt.includes("ACCEPTANCE_PROJECT_RULE"),
    sourceFolderPreserved:
      (await readFile(join(source, "acceptance-kit", "references", "guide.md"), "utf8"))
        .includes("ACCEPTANCE_REFERENCE"),
    otherProjectUnchanged:
      (await readFile(join(otherProject, "UNCHANGED.md"), "utf8")) === "another project stays untouched",
  };
  lease();
  const releasedDelete = await resources.deleteSkill(created.id, created.contentVersion);
  const after = await resources.list();
  const restarted = await new AgentResources(config).list();
  const allTrue = Object.values(evidence.skill).every((value) =>
    typeof value !== "boolean" || value);
  if (!allTrue || !evidence.activeUseProtectedDirectory || !evidence.sourceFolderPreserved ||
    !evidence.otherProjectUnchanged || !releasedDelete.committed ||
    after.skills.length || restarted.skills.length ||
    after.roles.some((role) => role.skillIds.length))
    throw new Error("Acceptance checks failed");
  await mkdir(evidenceDir, { recursive: true });
  await writeFile(join(evidenceDir, "evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
  console.log(`Acceptance evidence: ${join(evidenceDir, "evidence.json")}`);
} finally {
  actor.dispose();
  lease();
  store.close();
  await Promise.all([root, source, otherProject].map((path) =>
    rm(path, { recursive: true, force: true })));
}
