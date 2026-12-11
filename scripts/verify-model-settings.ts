// Real-service acceptance, isolated from the user's normal model database.
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { chromium, expect } from "@playwright/test";
import { createAgentSession } from "@earendil-works/pi-coding-agent";
import { ccProfile } from "./cc-profile.js";
import { prepareDemo } from "./prepare-demo.js";
import { serverConfig, loadSettings } from "../src/server/config.js";
import { AgentFactory, type Actor } from "../src/server/agents.js";
import { Runtime } from "../src/server/runtime.js";
import { Store, errorText } from "../src/server/store.js";
import { buildFixtureServer as buildServer } from "../tests/project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "../tests/project-server.js";
import type { ModelSettings } from "../src/shared/model-settings.js";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";

initializeAgentProcessEnvironment();
const folder = resolve(".pidone/model-settings-acceptance", new Date().toISOString().replace(/[:.]/g, "-"));
await mkdir(folder, { recursive: true, mode: 0o700 });
const report: Record<string, unknown> = { startedAt: new Date().toISOString(), checks: {}, requests: [] };
const checks = report.checks as Record<string, boolean>;
const requests = report.requests as { stage: string; model: string; image: boolean; thinking: boolean; status?: number }[];
const profile = await ccProfile();
const source = profile.models.getModel(profile.provider, profile.model)!;
const credentials = await profile.models.getAuth(source);
if (!credentials?.auth.apiKey) throw new Error("Existing service has no available API key");
const key = credentials.auth.apiKey;
const reservation = createServer().listen(0, "127.0.0.1"); await once(reservation, "listening");
const address = reservation.address(); if (!address || typeof address === "string") throw Error("Missing validation port");
await new Promise<void>((done) => reservation.close(() => done()));
const project = await prepareDemo(join(folder, "project-a"));
const otherProject = await prepareDemo(join(folder, "project-b"));
const config = serverConfig(project, join(folder, "data-a"), address.port);
config.globalSkillsDir = join(folder, "global-skills");
config.piDir = join(folder, "pi-a"); config.globalModelSettingsFile = join(folder, "global", "models.sqlite");
await loadSettings(config);
let stage = "setup";
const instrumented = new WeakSet<object>();
const create: typeof createAgentSession = async (options) => {
  const models = options?.modelRuntime;
  if (models && !instrumented.has(models)) {
    instrumented.add(models);
    const original = models.streamSimple.bind(models);
    models.streamSimple = (model, context, streamOptions) => {
      let fact: (typeof requests)[number] | undefined;
      return original(model, context, {
        ...streamOptions,
        onPayload: async (payload, selected) => {
          const replacement = await streamOptions?.onPayload?.(payload, selected);
          const data = (replacement ?? payload) as Record<string, unknown>;
          const encoded = JSON.stringify(data);
          const thinking = data.thinking as { type?: string } | undefined;
          const effort = data.reasoning_effort ?? (data.reasoning as { effort?: string } | undefined)?.effort;
          fact = { stage, model: selected.id,
            image: encoded.includes('"type":"image"') || encoded.includes('"type":"image_url"'),
            thinking: ["enabled", "adaptive"].includes(thinking?.type ?? "") || (typeof effort === "string" && !["off", "none"].includes(effort)) };
          requests.push(fact);
          return replacement;
        },
        onResponse: async (response, selected) => {
          if (fact) fact.status = response.status;
          await streamOptions?.onResponse?.(response, selected);
        },
      });
    };
  }
  return createAgentSession(options);
};
const store = new Store(join(config.dataDir, "history.sqlite"));
const runtime = new Runtime(config, store, new AgentFactory(config, store, create));
const peerConfig = { ...serverConfig(otherProject, join(folder, "data-b"), address.port),
  piDir: join(folder, "pi-b"), globalSkillsDir: config.globalSkillsDir, globalModelSettingsFile: config.globalModelSettingsFile };
await loadSettings(peerConfig);
const peerStore = new Store(join(peerConfig.dataDir, "history.sqlite"));
const peer = new Runtime(peerConfig, peerStore, new AgentFactory(peerConfig, peerStore, create));
const app = await buildServer(config, store, { logger: false, snapshot: () => runtime.snapshot(), onClose: async () => { await runtime.close(); store.close(); } });
registerRuntimeRoutes(app, runtime); await app.listen({ host: "127.0.0.1", port: config.port });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
page.setDefaultTimeout(90_000);
const origin = `http://127.0.0.1:${config.port}`;
const readSettings = async () => await (await page.request.get(origin + "/api/projects/P-000000000001/model-settings")).json() as ModelSettings;
const idle = async (sessionId: string) => {
  await expect.poll(() => runtime.snapshot().busySessionIds.includes(sessionId), { timeout: 120_000 }).toBe(false);
};
const direct = new Set<Actor>();
try {
  await page.goto(origin + '/projects/P-000000000001');
  await page.getByRole("button", { name: "配置模型", exact: true }).click();
  await page.getByRole("combobox", { name: "接口类型", exact: true }).selectOption("anthropic");
  await page.getByRole("textbox", { name: "API 地址", exact: true }).fill(source.baseUrl);
  await page.getByLabel("API Key", { exact: true }).fill(key);
  await page.getByRole("textbox", { name: "模型 ID", exact: true }).fill(source.id);
  const before = JSON.stringify(await readSettings());
  const sessionCount = store.sessions().length;
  stage = "connection-test";
  await page.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(page.getByText("连接测试成功", { exact: true })).toBeVisible({ timeout: 40_000 });
  checks.realTestSucceeded = true;
  checks.testDidNotSaveOrCreateWork = before === JSON.stringify(await readSettings()) && sessionCount === store.sessions().length && store.executions().length === 0;
  await page.screenshot({ path: join(folder, "connection-test.png"), fullPage: true });
  await page.getByRole("button", { name: "保存默认模型", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "设置", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "设置", exact: true })).toBeHidden();
  const saved = await readSettings();
  checks.defaultInheritance = Object.values(saved.roles).every((value) => value === null) && Object.values(saved.effective).every((value) => value.configured);
  const main = store.sessions()[0]!;
  stage = "main-default";
  await page.getByRole("textbox", { name: "输入消息", exact: true }).fill("这是连通性验证，不是项目任务。不要使用任何工具或创建任务。计算 7+5，只回答结果数字。");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect.poll(() => store.messages(main.id).some((message) => message.role === "assistant" && message.content.includes("12")), { timeout: 120_000 }).toBe(true);
  await idle(main.id);
  const sessionFile = store.session(main.id).sdkSessionFile;
  checks.mainRealReply = true;

  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("combobox", { name: "Worker 模型", exact: true }).selectOption("__add");
  await page.getByRole("textbox", { name: "API 地址", exact: true }).fill(source.baseUrl);
  await page.getByLabel("API Key", { exact: true }).fill(key);
  await page.getByRole("textbox", { name: "模型 ID", exact: true }).fill(source.id);
  await page.getByRole("button", { name: "保存模型", exact: true }).click();
  await expect(page.getByText("单独指定", { exact: true })).toHaveCount(1);
  const overridden = await readSettings(), second = overridden.roles.worker!;
  await page.getByRole("combobox", { name: "TaskLead 模型", exact: true }).selectOption(second);
  await expect.poll(async () => (await readSettings()).roles.taskLead).toBe(second);
  await page.getByRole("button", { name: "完成", exact: true }).click();
  checks.roleOverrideStored = overridden.defaultModelId !== second;
  for (const role of ["taskLead", "worker"] as const) {
    stage = role;
    const session = store.createSession(`Live ${role} connection check`);
    const actor = await runtime.factory.createActor({ role, taskId: null, sessionId: session.id,
      name: `Live ${role}`, cwd: project, tools: [], thinkingLevel: role === "worker" ? "high" : "low" });
    direct.add(actor);
    const result = await actor.run("This is a read-only connection check, not a project task. Do not use tools or delegate. Reply only ROLE_OK.");
    checks[`${role}RealReply`] = result.includes("ROLE_OK");
    checks[`${role}SelectedOverride`] = actor.record.model.startsWith(`pidone-${second}/`);
    if (role === "worker") checks.workerThinkingAdopted = !!actor.record.thinkingLevel && actor.record.thinkingLevel !== "off";
    actor.dispose(); direct.delete(actor);
  }
  const picture = await browser.newPage({ viewport: { width: 128, height: 128 } });
  await picture.setContent('<html style="margin:0;background:#e9f0f5"><body style="margin:0;height:128px;display:grid;place-items:center;font:bold 64px sans-serif;color:#172535">47</body></html>');
  const image = await picture.screenshot(); await picture.close();
  stage = "main-image";
  await page.getByLabel("选择附件", { exact: true }).setInputFiles({ name: "visual-check.png", mimeType: "image/png", buffer: image });
  await page.getByRole("textbox", { name: "输入消息", exact: true }).fill("不要使用工具。读取图片中央的两位数字，只回答这两位数字。");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect.poll(() => store.messages(main.id).some((message) => message.role === "assistant" && message.content.includes("47")), { timeout: 120_000 }).toBe(true);
  await idle(main.id);
  checks.realVisualAnswer = true;
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("combobox", { name: "Main 模型", exact: true }).selectOption(second);
  await expect.poll(async () => (await readSettings()).roles.main).toBe(second);
  await page.screenshot({ path: join(folder, "b1-real-config.png"), fullPage: true });
  await page.getByRole("button", { name: "完成", exact: true }).click();
  stage = "main-after-idle-switch";
  const prior = store.messages(main.id).length;
  await page.getByRole("textbox", { name: "输入消息", exact: true }).fill("不要使用工具。你在这个会话回答的第一道加法题结果是多少？只回答数字。");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect.poll(() => store.messages(main.id).slice(prior).some((message) => message.role === "assistant" && message.content.includes("12")), { timeout: 120_000 }).toBe(true);
  await idle(main.id);
  checks.idleSwitchPreservedHistory = store.session(main.id).sdkSessionFile === sessionFile;
  const mainExecutions = store.executions().filter((row) => row.role === "main" && row.sessionId === main.id);
  checks.mainRebuiltOnlyForItsConnectionChange = mainExecutions.length === 2 && mainExecutions.some((row) => row.model.startsWith(`pidone-${second}/`));
  const shared = await peer.factory.modelSettings();
  checks.crossProjectConfiguration = shared.defaultModelId === saved.defaultModelId && shared.roles.main === second;
  stage = "other-project-main";
  const other = await peer.factory.createActor({ role: "main", taskId: null, sessionId: peerStore.sessions()[0]!.id,
    name: "Peer Main", cwd: otherProject, tools: [], persistConversation: true });
  direct.add(other);
  checks.otherProjectRealReply = (await other.run("Read-only connectivity check. Do not use tools or create a task. Compute 2+3. Reply only the result.")).includes("5");
  other.dispose(); direct.delete(other);
  checks.actualImagePayload = requests.some((request) => request.stage === "main-image" && request.image && request.status === 200);
  checks.actualThinkingPayload = requests.some((request) => request.stage === "worker" && request.thinking && request.status === 200);
  checks.savedKeysNeverReturned = !(await (await page.request.get(origin + "/api/projects/P-000000000001/model-settings")).text()).includes(key);
  checks.noEngineeringTasksCreated = store.listTasks().length === 0 && peerStore.listTasks().length === 0;
  report.model = source.id; report.protocol = "anthropic";
  report.limitations = ["Live calls used one already configured upstream model; separate connection IDs exercised role overrides. Both managed interface adapters are covered by local HTTP protocol tests."];
  if (Object.values(checks).some((value) => !value)) throw new Error("One or more real-service acceptance checks failed");
  report.success = true;
} catch (error) {
  report.success = false; report.error = profile.redact(errorText(error)); process.exitCode = 1;
} finally {
  for (const actor of direct) actor.dispose();
  await browser.close(); await app.close(); await peer.close(); peerStore.close();
  report.completedAt = new Date().toISOString();
  await writeFile(join(folder, "report.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ report: join(folder, "report.json"), success: report.success, checks }));
}
