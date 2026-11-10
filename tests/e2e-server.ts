import { join } from "node:path";
import { tempDir, gitProject, taskFixture } from "./helpers.js";
import { writeFile } from "node:fs/promises";
import { controlledFactory, invoke } from "./fakes.js";
import { Store, now } from "../src/server/store.js";
import { loadSettings, serverConfig } from "../src/server/config.js";
import { Runtime } from "../src/server/runtime.js";
import { buildServer } from "../src/server/app.js";
import { registerRuntimeRoutes } from "../src/server/routes.js";
import type { Execution, MessageType } from "../src/shared/contracts.js";
const root = await gitProject(),
  data = await tempDir(),
  config = serverConfig(root, data, 4410),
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
          url: "http://127.0.0.1:4410/api/health",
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
      if (text.includes("后台任务事件"))
        return "Task 已暂停，原因是用户请求。可以在 Main 中讨论下一步处理。";
      if (text.includes("Runtime 已创建")) return "Task 已在后台开始。";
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
runtime = new Runtime(config, store, fixture.factory);
const app = await buildServer(config, store, {
  logger: false,
  snapshot: () => runtime.snapshot(),
  onClose: async () => {
    await runtime.close();
    store.close();
  },
});
registerRuntimeRoutes(app, runtime);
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
await app.listen({ host: "127.0.0.1", port: 4410 });
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
