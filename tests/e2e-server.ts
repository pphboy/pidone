import { join } from "node:path";
import { tempDir, gitProject, taskFixture, testConfig as serverConfig } from "./helpers.js";
import { writeFile } from "node:fs/promises";
import { controlledFactory, invoke } from "./fakes.js";
import { Store, now } from "../src/server/store.js";
import { loadSettings } from "../src/server/config.js";
import { Runtime } from "../src/server/runtime.js";
import { buildServer } from "../src/server/app.js";
import { registerRuntimeRoutes } from "../src/server/routes.js";
import type { Execution, MessageType } from "../src/shared/contracts.js";
import { evolutionFixture } from "./evolution-fixture.js";
import { createServer } from "node:http";
import { once } from "node:events";
import Database from "better-sqlite3";
import { anthropicTextResponse } from "./model-http.js";
import { AppError } from "../src/server/store.js";
import { ModelSettingsStore } from "../src/server/model-settings.js";
import type { ModelSave } from "../src/shared/model-settings.js";
const port = Number(process.env.PIDONE_E2E_PORT ?? 4410);
const root = await gitProject(),
  data = await tempDir(),
  config = serverConfig(root, data, port),
  store = new Store(join(data, "test.sqlite"));
await loadSettings(config);
let runtime: Runtime;
const fixture = controlledFactory(
  config,
  store,
  async (input, text, signal) => {
    if (text.includes("fixture:conversation:slow")) {
      await runtime.runner.exec(input.taskId ?? "", input.cwd, process.execPath, [
        "-e", "setInterval(()=>{},50)",
      ], { signal });
      return "Stopped";
    }
    if (input.role === "main") {
      if (text.includes("fixture:deliver")) {
        const task = store.listTasks()[0]!;
        const sha = task.baseSha!;
        store.patchTask(task.id, { commitSha: sha, mergeSha: sha });
        store.completeTask(task.id, {
          summary: "Controlled UI fixture, not real Agent delivery evidence.",
          url: `http://127.0.0.1:${port}/api/health`,
          commitSha: sha,
          mergeSha: sha,
          checks: [],
          deliveredAt: now(),
          previewStatus: "running",
        });
        return "Fixture delivery is visible only in the initiating conversation.";
      }
      if (text.includes("慢速回复") || text.includes("fixture:chat:slow")) {
        await new Promise<void>((_resolve, reject) =>
          signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          ),
        );
        return "";
      }
      if (text.includes("只讨论B")) return "这是 B 的独立讨论。";
      if (text.includes('"event":"task_paused"'))
        return "Task 已暂停，原因是用户请求。可以在 Main 中讨论下一步处理。";
      if (text.includes('"event":"task_created"')) return "Task 已在后台开始。";
      if (text.includes("fixture:chat"))
        return (
          "已收到。可以继续补充需求和参考材料。\n\n```ts\nconst reference = '" +
          "readable-code-".repeat(20) +
          "';\n```"
        );
      const materials = text.includes("用户提供的参考附件")
        ? (store
            .messages(input.sessionId)
            .findLast((message) => message.role === "user")?.attachments ?? [])
        : [];
      await invoke(
        input,
        "propose_task",
        {
          title: "工作台验收任务",
          goal: "Controlled workbench integration test",
          criteria: ["Show real task state"],
          ...(materials.length
            ? { attachmentIds: materials.map((file) => file.id) }
            : {}),
        },
        signal,
      );
      return "请确认目标。";
    }
    if (input.role === "taskLead") {
      if (store.task(input.taskId!).status !== "running")
        return "This is the same task lead.";
      await invoke(
        input,
        "report_progress",
        { summary: "Worker 正在进行受控集成验证" },
        signal,
      );
      await invoke(
        input,
        "delegate_worker",
        {
          name: "Fixture Coder",
          assignment: "Wait for cancellation",
          thinkingLevel: "medium",
        },
        signal,
      );
      return "";
    }
    const task = store.task(input.taskId!);
    await runtime.runner.exec(
      task.id,
      task.worktree!,
      process.execPath,
      [
        "-e",
        "setInterval(()=>require('node:fs').appendFileSync('heartbeat.tmp','x'),30)",
      ],
      { signal },
    );
    return "Command stopped";
  },
);
let modelUnconfigured = false;
const resolveFixture = fixture.factory.resolveModel.bind(fixture.factory);
fixture.factory.resolveModel = async (name, role, configuration) => {
  if (modelUnconfigured && !fixture.factory.modelSettingsStore.read().defaultModelId)
    throw new AppError(400, "MODEL_CONFIGURATION_REQUIRED", "请先配置默认模型");
  return resolveFixture(name, role, configuration);
};
let modelMode: "success" | "auth" | "slow" = "success";
const modelServer = createServer(async (request, reply) => {
  for await (const _chunk of request) { /* consume real SDK HTTP input */ }
  const mode = modelMode;
  const respond = () => {
    if (reply.destroyed) return;
    if (mode === "auth") { reply.writeHead(401, { "Content-Type": "application/json" }); reply.end(JSON.stringify({ error: { type: "authentication_error", message: "Invalid test key" } })); return; }
    reply.writeHead(200, { "Content-Type": "text/event-stream" });
    reply.end(request.url?.includes("chat/completions")
      ? `data: ${JSON.stringify({ id: "browser-test", object: "chat.completion.chunk", model: "fixture-model", choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`
      : anthropicTextResponse());
  };
  if (mode === "slow") { const timer = setTimeout(respond, 1500); reply.once("close", () => clearTimeout(timer)); }
  else respond();
});
modelServer.listen(0, "127.0.0.1"); await once(modelServer, "listening");
const modelAddress = modelServer.address();
if (!modelAddress || typeof modelAddress === "string") throw new Error("No model fixture address");
runtime = new Runtime(config, store, fixture.factory);
const app = await buildServer(config, store, {
  logger: false,
  snapshot: () => runtime.snapshot(),
  onClose: async () => {
    modelServer.closeAllConnections();
    await new Promise<void>((resolve) => modelServer.close(() => resolve()));
    await runtime.close();
    store.close();
  },
});
registerRuntimeRoutes(app, runtime);
app.get("/__test/models/fixture", () => ({ protocol: "anthropic", baseUrl: `http://127.0.0.1:${modelAddress.port}`, modelId: "fixture-model", apiKey: "browser-test-model-key" }));
app.post<{ Body: { unconfigured?: boolean; mode?: "success" | "auth" | "slow" } }>("/__test/models/reset", async (request) => {
  fixture.factory.modelSettingsStore.public();
  const db = new Database(config.globalModelSettingsFile);
  try { db.prepare("UPDATE settings SET revision = revision + 1, value = ? WHERE id = 1")
    .run(JSON.stringify({ models: [], defaultModelId: null, roles: { main: null, taskLead: null, worker: null } })); }
  finally { db.close(); }
  modelUnconfigured = request.body.unconfigured ?? false; modelMode = request.body.mode ?? "success";
  return { ok: true };
});
app.post<{ Body: { mode: "success" | "auth" | "slow" } }>("/__test/models/mode", async (request) => { modelMode = request.body.mode; return { ok: true }; });
app.post<{ Body: ModelSave }>("/__test/models/external", async (request) => {
  const external = new ModelSettingsStore(config.globalModelSettingsFile);
  try { return external.save(request.body); } finally { external.close(); }
});
const evolutionContexts = new Map<string, { task: Awaited<ReturnType<typeof evolutionFixture>>["a"]; save: Awaited<ReturnType<typeof evolutionFixture>>["save"] }>();
const evolutionTasks = new Set<string>();
app.post("/__test/evolution/setup", async () => {
  const previous = new Set(store.listTasks().map(task => task.id));
  try {
  const graph = await evolutionFixture(root, store);
  const active = await graph.create("任务关系浏览（Git 标题保留）", graph.mergedA);
  await graph.save(active, "c.txt", "first update");
  const paused = await graph.create("窄屏信息整理", graph.mergedA);
  await graph.save(paused, "d.txt", "paused update");
  store.patchTask(paused.id, { status: "paused", pauseReason: "等待继续" });
  const fresh = await graph.create("准备下一次更新", graph.mergedA);
  const queued = store.insertTask(taskFixture(store, { title: "等待开始的任务", createdAt: new Date(Date.now() - 3_500_000).toISOString() }));
  const broken = store.insertTask(taskFixture(store, { title: "历史暂不可用的任务", status: "failed", baseSha: "f".repeat(40), createdAt: new Date(Date.now() - 3_400_000).toISOString() }));
  const plan = join(active.worktree!, "prototype-todos.md");
  await writeFile(plan, "- [x] 追踪任务起点\n- [ ] 连接实际更新\n");
  store.patchTask(active.id, { relatedTaskId: graph.a.id, artifacts: { tasks: [plan] }, phase: "正在连接任务更新" });
  const session = store.createSession(active.title, active.id);
  store.putExecution({ id: `${active.id}-worker`, taskId: active.id, sessionId: session.id, role: "worker", name: "演进界面实现", model: "fixture/model", thinkingLevel: "high", status: "running", assignment: "构建任务关系", result: null, createdAt: now(), updatedAt: now() });
  store.event({ taskId: active.id, actorId: `${active.id}-worker`, kind: "tool", summary: "已连接实际任务更新", data: { output: "保留真实父节点关系" } });
  evolutionContexts.set(active.id, { task: active, save: graph.save });
  return { a: graph.a.id, b: graph.b.id, active: active.id, paused: paused.id, fresh: fresh.id, queued: queued.id, broken: broken.id, base: graph.base, a1: graph.a1, mergedA: graph.mergedA };
  } finally {
    for (const task of store.listTasks()) if (!previous.has(task.id)) evolutionTasks.add(task.id);
  }
});
app.post<{ Params: { id: string } }>("/__test/evolution/:id/update", async request => {
  const context = evolutionContexts.get(request.params.id);
  if (!context) throw new Error("Unknown graph fixture");
  const sha = await context.save(context.task, "c.txt", "next update");
  store.patchTask(context.task.id, { status: "paused", phase: "已保留更新，等待继续" });
  return { sha };
});
app.post("/__test/evolution/cleanup", async () => {
  for (const id of evolutionTasks) {
    store.raw.prepare("DELETE FROM executions WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM messages WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM sessions WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM tasks WHERE id = ?").run(id);
  }
  evolutionTasks.clear(); evolutionContexts.clear();
  return { removed: true };
});
// Test-only event controls. Never registered by the application server.
app.post<{ Body: { status: "paused" | "completed" } }>("/__test/chat/task", async (request) => {
  const task = store.insertTask(taskFixture(store, {
    title: `后续对话 ${request.body.status}`, status: request.body.status, worktree: root,
  }));
  return { task, session: store.createSession(task.title, task.id) };
});
app.post<{
  Params: { id: string };
  Body: { id: string; name: string; role: Execution["role"]; status: Execution["status"]; createdAt: string; sessionId?: string };
}>("/__test/live/:id/identity", async (request) => {
  const task = store.task(request.params.id);
  const execution: Execution = {
    ...request.body,
    taskId: task.id,
    sessionId: request.body.sessionId ?? store.createSession(task.title, task.id).id,
    model: "fixture/identity", thinkingLevel: "low", assignment: "Chat identity verification",
    result: null, updatedAt: now(),
  };
  store.putExecution(execution);
  return execution;
});
app.post("/__test/live/setup", async () => {
  const workspace = await tempDir();
  const tasks = join(workspace, "tasks.md");
  await writeFile(
    tasks,
    Array.from(
      { length: 60 },
      (_, i) => `- [ ] Todo ${i + 1} for log visibility`,
    ).join("\n"),
  );
  const task = store.insertTask(
    taskFixture(store, {
      title: `实时日志 ${Date.now()}`,
      status: "running",
      worktree: workspace,
      artifacts: { tasks: [tasks] },
      phase: "受控实时日志验证",
    }),
  );
  const other = store.insertTask(
    taskFixture(store, { title: `隔离日志 ${Date.now()}`, status: "paused" }),
  );
  store.message(
    store.createSession(task.title, task.id).id,
    "assistant",
    "旧执行记录，没有执行者信息",
    { taskId: task.id },
  );
  return { task, other };
});
app.post<{ Params: { id: string }; Body: { count: number; update?: boolean } }>(
  "/__test/live/:id/members",
  async (request) => {
    const task = store.task(request.params.id);
    for (let i = 0; i < request.body.count; i++) {
      const id = `${task.id}-W-${i}`,
        previous = store.executions(task.id).find((row) => row.id === id);
      store.putExecution({
        id,
        taskId: task.id,
        sessionId: store.createSession(task.title, task.id).id,
        role: "worker",
        name:
          request.body.update && i === 0
            ? "Updated Developer"
            : `Developer ${i + 1}`,
        model:
          request.body.update && i === 0
            ? "fixture/updated"
            : i === 4
              ? "fixture/a-long-model-name-that-wraps-without-hiding-thinking"
              : "fixture/model",
        thinkingLevel: (["high", "off", null, "low", "medium"] as const)[i] ?? null,
        status: request.body.update
          ? i === 0
            ? "completed"
            : "paused"
          : "running",
        assignment: "Controlled UI events",
        result: null,
        createdAt: previous?.createdAt ?? now(),
        updatedAt: now(),
      });
    }
    return { accepted: true };
  },
);
app.post<{
  Params: { id: string };
  Body: { count: number; label: string; actorIndex?: number };
}>("/__test/live/:id/logs", async (request) => {
  const task = store.task(request.params.id),
    workers = store.executions(task.id).filter((row) => row.role === "worker"),
    worker = workers[request.body.actorIndex ?? 0]!;
  for (let i = 0; i < request.body.count; i++)
    store.event({
      taskId: task.id,
      actorId: worker.id,
      role: worker.role,
      model: worker.model,
      kind: i % 2 ? "message" : "tool",
      summary: `${request.body.label}-${i}`,
      data: {
        phase: "update",
        logOnly: true,
        output: i % 2 ? "公开进展" : "实际输出示例\n".repeat(20),
      },
    });
  return { accepted: true };
});
app.post<{
  Params: { id: string };
  Body: { role: "taskLead" | "worker"; actorIndex?: number; label: string };
}>("/__test/live/:id/action", async (request) => {
  const task = store.task(request.params.id);
  let actor: Execution | undefined;
  if (request.body.role === "taskLead") {
    actor = store
      .executions(task.id)
      .find((row) => row.role === "taskLead");
    if (!actor) {
      const lead: Execution = {
        id: `${task.id}-L-0`,
        taskId: task.id,
        sessionId: store.createSession(task.title, task.id).id,
        role: "taskLead",
        name: "Fixture Lead",
        model: "fixture/lead",
        thinkingLevel: "high",
        status: "running",
        assignment: "Controlled TaskLead action",
        result: null,
        createdAt: now(),
        updatedAt: now(),
      };
      actor = lead;
      store.putExecution(lead);
    }
  } else
    actor = store
      .executions(task.id)
      .filter((row) => row.role === "worker")
      [request.body.actorIndex ?? 0];
  if (!actor) throw new Error("Controlled actor is missing");
  store.event({
    taskId: task.id,
    actorId: actor.id,
    role: actor.role,
    model: actor.model,
    kind: "tool",
    summary: `${request.body.label} · 动作`,
    data: {
      activityId: `${request.body.label}-${Date.now()}`,
      phase: "start",
    },
  });
  return { actorId: actor.id, name: actor.name };
});
app.post<{ Params: { id: string } }>(
  "/__test/live/:id/command",
  async (request) => {
    const task = store.task(request.params.id),
      actor = store.executions(task.id).find((row) => row.role === "worker")!;
    void runtime.runner.exec(
      task.id,
      task.worktree!,
      process.execPath,
      [
        "-e",
        "const fs=require('node:fs');console.log('live-first');setTimeout(()=>console.log('live-second'),250);let t=setInterval(()=>{if(fs.existsSync('finish-command'))clearInterval(t)},30)",
      ],
      { actor },
    );
    return { accepted: true };
  },
);
app.post<{ Params: { id: string } }>(
  "/__test/live/:id/release",
  async (request) => {
    await writeFile(
      join(store.task(request.params.id).worktree!, "finish-command"),
      "",
    );
    return { accepted: true };
  },
);
app.post<{ Params: { id: string }; Body: { type: MessageType; content: string } }>(
  "/__test/messages/:id",
  async (request) =>
    store.message(
      request.params.id,
      "assistant",
      request.body.content,
      { type: request.body.type },
      { role: "main" },
    ),
);
app.post<{ Body: { messageId: string } }>(
  "/__test/messages/replay",
  async (request) => {
    const message = store
      .sessions()
      .flatMap((session) => store.messages(session.id))
      .find((row) => row.id === request.body.messageId);
    if (!message) throw new Error("Missing fixture message");
    store.event({
      sessionId: message.sessionId,
      actorId: "M-fixture",
      role: "main",
      model: "fixture/model",
      kind: "message",
      summary: message.content.slice(0, 180),
      data: { message },
    });
    return { accepted: true };
  },
);
app.post<{ Body: { sessionId: string } }>(
  "/__test/events/delivery",
  async (request) => {
    store.event({
      sessionId: request.body.sessionId,
      kind: "delivery",
      summary: "受控交付事件",
      data: { result: { summary: "fixture" } },
    });
    return { accepted: true };
  },
);
await app.listen({ host: "127.0.0.1", port });
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
