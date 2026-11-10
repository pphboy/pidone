import { it, expect, vi } from "vitest";
import { join } from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { Runtime } from "../src/server/runtime.js";
import { Store, newId, now } from "../src/server/store.js";
import { loadSettings, serverConfig } from "../src/server/config.js";
import type { Message } from "../src/shared/contracts.js";
import { controlledFactory, invoke, waitFor } from "./fakes.js";
import { gitProject, taskFixture, tempDir } from "./helpers.js";
import {
  prepareAttachments,
  saveAttachmentFiles,
} from "../src/server/attachments.js";

it("confirms once, delegates actual scope work and pauses all workers without coupling Main stop", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let runtime: Runtime;
  const controlled = controlledFactory(
    config,
    store,
    async (input, _text, signal) => {
      if (input.role === "main") return "Main summary";
      if (input.role === "taskLead") {
        await invoke(
          input,
          "delegate_worker",
          {
            name: "Coder",
            assignment: "Wait for task cancellation",
            thinkingLevel: "medium",
          },
          signal,
        );
        return "Waiting";
      }
      await new Promise<void>((_resolve, reject) =>
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        ),
      );
      return "unreachable";
    },
  );
  runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "prepare").mockImplementation(async (task) =>
    store.patchTask(task.id, {
      worktree: root,
      changeRoot: join(root, "change"),
      baseSha: "base",
      baseBranch: "main",
    }),
  );
  const a = store.sessions()[0]!,
    b = store.createSession("Main B");
  const goal = { title: "Goal", goal: "Build a page", criteria: ["Works"] };
  runtime.proposal(a.id, goal);
  expect(store.listTasks()).toHaveLength(0);
  expect(
    store.messages(a.id).find((m) => m.proposal)?.type,
  ).toBe("attention");
  const task = await runtime.confirm(
    a.id,
    store.session(a.id).pendingProposal!.id,
  );
  expect("id" in task).toBe(true);
  const id = store.listTasks()[0]!.id;
  await waitFor(() => runtime.scope(id).workers.size === 1);
  expect(controlled.inputs.filter((i) => i.role === "taskLead")).toHaveLength(
    1,
  );
  const worker = controlled.inputs.find((i) => i.role === "worker")!;
  const lead = controlled.inputs.find((i) => i.role === "taskLead")!;
  expect(worker.tools.map((t) => t.name)).not.toContain("finish_task");
  expect(lead.tools.map((t) => t.name)).not.toContain("send_message");
  expect(worker.tools.map((t) => t.name)).not.toContain("send_message");
  const read = await invoke(worker, "read_scope", { taskId: "not-this-scope" });
  expect(JSON.stringify(read)).toContain(id);
  expect(JSON.stringify(read)).not.toContain("not-this-scope");
  await runtime.stopSession(a.id);
  expect(store.task(id).status).toBe("running");
  await runtime.pause(id, "Scope-wide pause");
  expect(store.task(id).status).toBe("paused");
  expect(
    store
      .executions(id)
      .filter((e) => e.role === "worker")
      .every((e) => e.status === "paused"),
  ).toBe(true);
  await waitFor(() =>
    store.messages(a.id).some((m) => m.content === "Main summary"),
  );
  expect(store.messages(b.id)).toEqual([]);
  await expect(runtime.confirm(a.id, "expired-confirmation")).rejects.toThrow(
    "摘要已变化",
  );
  await runtime.close();
  store.close();
});

it("sends typed Main messages from the bound session and rejects invalid input", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Response"),
    runtime = new Runtime(config, store, controlled.factory),
    a = store.sessions()[0]!,
    b = store.createSession("Main B");
  await runtime.send(a.id, "hello");
  await runtime.send(b.id, "hello B");
  await waitFor(
    () => controlled.inputs.filter((input) => input.role === "main").length === 2,
  );
  const [mainA, mainB] = controlled.inputs.filter(
    (input) => input.role === "main",
  );
  await invoke(mainA!, "send_message", { content: "默认普通消息" });
  await invoke(mainA!, "send_message", {
    type: "attention",
    content: "请补充必要的验收信息",
  });
  await expect(
    invoke(mainA!, "send_message", { type: "urgent", content: "Unknown" }),
  ).rejects.toThrow();
  await expect(
    invoke(mainA!, "send_message", { type: "attention", content: "   " }),
  ).rejects.toThrow();
  await invoke(mainB!, "send_message", { content: "只属于 B" });
  expect(store.messages(a.id).map((message) => message.content)).toEqual(
    expect.arrayContaining(["默认普通消息", "请补充必要的验收信息"]),
  );
  expect(
    store.messages(a.id).find((message) => message.content === "默认普通消息")
      ?.type,
  ).toBe("normal");
  expect(
    store
      .messages(a.id)
      .find((message) => message.content === "请补充必要的验收信息")?.type,
  ).toBe("attention");
  expect(
    store.messages(b.id).some((message) => message.content === "只属于 B"),
  ).toBe(true);
  expect(
    store
      .messages(b.id)
      .some((message) => message.content === "请补充必要的验收信息"),
  ).toBe(false);
  const event = store
    .eventList()
    .find(
      (row) =>
        (row.data.message as { content?: string } | undefined)?.content ===
        "请补充必要的验收信息",
    );
  expect(event?.role).toBe("main");
  expect(event?.sessionId).toBe(a.id);
  await runtime.close();
  store.close();
});

it("shares worker results, preserves task identity and rejects stale goal updates", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Response"),
    runtime = new Runtime(config, store, controlled.factory);
  const task = store.insertTask(
    taskFixture(store, {
      status: "paused",
      goalRevision: 2,
      worktree: root,
      changeRoot: join(root, "change"),
    }),
  );
  store.putExecution({
    id: newId("W"),
    taskId: task.id,
    sessionId: task.originMainSessionId,
    role: "worker",
    name: "A",
    model: "fixture",
    thinkingLevel: null,
    status: "completed",
    assignment: "Build",
    result: "Artifact is in app.js",
    createdAt: now(),
    updatedAt: now(),
  });
  expect(runtime.readScope(task.id).results[0]?.result).toBe(
    "Artifact is in app.js",
  );
  await expect(
    runtime.changeGoal(task.originMainSessionId, task.id, 1, {
      title: "New",
      goal: "Different",
      criteria: ["New behavior"],
    }),
  ).rejects.toThrow("版本 2");
  expect(store.task(task.id).confirmedGoal).toBe(task.confirmedGoal);
  const a = store.createSession("Task A", task.id),
    b = store.createSession("Task B", task.id);
  expect(a.id).toBe(b.id);
  await runtime.send(a.id, "Inspect");
  await runtime.send(b.id, "Inspect again");
  await waitFor(() =>
    controlled.inputs.some((input) => input.role === "taskLead"),
  );
  expect(
    controlled.inputs.filter((input) => input.role === "taskLead"),
  ).toHaveLength(1);
  await runtime.close();
  store.close();
});

it("applies a goal change only after stopped work and successful artifact validation", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let planRevision = 0;
  const controlled = controlledFactory(
    config,
    store,
    async (input, _text, signal) => {
      if (input.role === "worker") {
        expect(store.task(input.taskId!).status).toBe("paused");
        const shared = await invoke(input, "read_scope", {}, signal);
        const context = JSON.parse((shared.content[0] as { text: string }).text);
        expect(context.control.kind).toBe("goal_update");
        expect(context.control.attachments.map((file: { name: string }) => file.name))
          .toEqual([planRevision ? "updated.md" : "original.md"]);
        await writeFile(
          join(input.cwd, "openspec", "changes", "existing", "proposal.md"),
          `Updated confirmed goal ${++planRevision}`,
        );
      } else if (input.name.includes("目标更新")) {
        await invoke(input, "delegate_worker", {
          name: "Goal editor", assignment: "Update the confirmed goal artifacts", thinkingLevel: "low",
        }, signal);
        await invoke(
          input,
          "complete_plan_update",
          { summary: "Updated" },
          signal,
        );
      }
      return "Updated";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory),
    changeRoot = join(root, "openspec", "changes", "existing");
  await mkdir(changeRoot, { recursive: true });
  const task = store.insertTask(
    taskFixture(store, {
      status: "paused",
      worktree: root,
      changeName: "existing",
      changeRoot,
    }),
  );
  const materials = await prepareAttachments(
    ["original.md", "updated.md"].map((name) => ({
      name,
      mimeType: "text/plain",
      data: Buffer.from(name).toString("base64"),
    })),
  );
  await saveAttachmentFiles(config.dataDir, materials);
  store.message(task.originMainSessionId, "user", "Reference materials", {
    attachments: materials,
  });
  store.patchTask(task.id, { attachmentIds: [materials[0]!.id] });
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () =>
    store.task(task.id),
  );
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const updated = await runtime.changeGoal(
    task.originMainSessionId,
    task.id,
    1,
    {
      title: "Revised",
      goal: "New confirmed behavior",
      criteria: ["Revised works"],
    },
  );
  expect(updated.id).toBe(task.id);
  expect(updated.goalRevision).toBe(2);
  expect(updated.confirmedGoal).toBe("New confirmed behavior");
  expect(updated.attachmentIds).toEqual([materials[0]!.id]);
  const replaced = await runtime.changeGoal(
    task.originMainSessionId,
    task.id,
    2,
    {
      title: "Replaced materials",
      goal: "Use the updated reference",
      criteria: ["Updated"],
      attachmentIds: [materials[1]!.id],
    },
  );
  expect(replaced.attachmentIds).toEqual([materials[1]!.id]);
  expect(
    controlled.runs.filter((run) => run.input.name.includes("目标更新")).at(-1)
      ?.text,
  ).toContain(materials[1]!.id);
  const broken = store.insertTask(
    taskFixture(store, {
      status: "paused",
      worktree: root,
      changeName: "existing",
      changeRoot,
      attachmentIds: [materials[0]!.id],
    }),
  );
  vi.mocked(runtime.engineering.cli).mockRejectedValue(
    new Error("Invalid artifact"),
  );
  await expect(
    runtime.changeGoal(broken.originMainSessionId, broken.id, 1, {
      title: "Bad update",
      goal: "New goal",
      criteria: ["New"],
      attachmentIds: [materials[1]!.id],
    }),
  ).rejects.toThrow();
  expect(store.task(broken.id).status).toBe("paused");
  expect(store.task(broken.id).goalRevision).toBe(1);
  expect(store.task(broken.id).attachmentIds).toEqual([materials[0]!.id]);
  await runtime.close();
  store.close();
});

it("does not record passing evidence when a real command changes its verification input", async () => {
  const root = await gitProject(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const runtime = new Runtime(config, store),
    task = store.insertTask(taskFixture(store, { status: "running", worktree: root }));
  try {
    await expect(runtime.runCheck(task.id, "Changing input", `node -e "require('node:fs').appendFileSync('README.md','changed')"`))
      .rejects.toThrow("验证期间代码或目标发生变化");
    expect(store.checks(task.id)).toEqual([]);
    expect(store.eventList(task.id).some((event) => event.data.exitCode === 0)).toBe(true);
    const checked = await runtime.runCheck(task.id, "Stable input", `node -e "console.log('verified')"`);
    expect(checked.exitCode).toBe(0);
    expect(checked.codeSha).toBe(await runtime.engineering.git(task.id, root, ["rev-parse", "HEAD"]));
  } finally { await runtime.close(); store.close(); }
});

it("does not accept self-reports or stale evidence and retains completed deliveries on feedback", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
      config,
      store,
      async () => "Delivery summary",
    ),
    runtime = new Runtime(config, store, controlled.factory);
  const task = store.insertTask(
    taskFixture(store, {
      status: "running",
      worktree: root,
      commitSha: "current",
      mergeSha: "current",
    }),
  );
  vi.spyOn(runtime.engineering, "git").mockImplementation(
    async (_id, _cwd, args) => (args[0] === "rev-parse" ? "current" : ""),
  );
  vi.spyOn(runtime.engineering, "todos").mockResolvedValue([
    { id: "1", text: "Works", done: true },
  ]);
  vi.spyOn(runtime.previews, "get").mockReturnValue({
    ready: true,
    codeSha: "current",
    goalRevision: 1,
    url: "http://127.0.0.1:9999",
  } as never);
  await expect(runtime.finish(task.id, "Worker says done")).rejects.toThrow(
    "缺少真实测试",
  );
  for (const kind of ["test", "browser"] as const)
    store.check({
      id: newId("check"),
      taskId: task.id,
      name: kind,
      kind,
      command: "fixture",
      codeSha: "stale",
      goalRevision: 1,
      exitCode: 0,
      output: "pass",
      createdAt: now(),
    });
  await expect(runtime.finish(task.id, "Old checks")).rejects.toThrow(
    "缺少真实测试",
  );
  for (const kind of ["test", "browser"] as const)
    store.check({
      id: newId("check"),
      taskId: task.id,
      name: kind,
      kind,
      command: "fixture",
      codeSha: "current",
      goalRevision: 1,
      exitCode: 0,
      output: "pass",
      createdAt: now(),
    });
  await runtime.finish(task.id, "Verified result");
  expect(store.task(task.id).status).toBe("completed");
  expect(
    store
      .messages(task.originMainSessionId)
      .some((m) => m.delivery?.url === "http://127.0.0.1:9999"),
  ).toBe(true);
  const unfinished = store.insertTask(
    taskFixture(store, { status: "running", originMainSessionId: task.originMainSessionId }),
  );
  await runtime.send(task.originMainSessionId, "publish the delivery");
  const otherMain = store.createSession("Other Main");
  await runtime.send(otherMain.id, "unrelated discussion");
  await waitFor(
    () =>
      controlled.inputs.filter((input) => input.role === "main").length === 2,
  );
  const [deliveryMain, unrelatedMain] = controlled.inputs.filter(
    (input) => input.role === "main",
  );
  await expect(
    invoke(deliveryMain!, "publish_delivery", { taskId: unfinished.id }),
  ).rejects.toThrow("没有该任务的已验证交付结果");
  await expect(
    invoke(unrelatedMain!, "publish_delivery", { taskId: task.id }),
  ).rejects.toThrow("没有该任务的已验证交付结果");
  await invoke(deliveryMain!, "publish_delivery", { taskId: task.id });
  await invoke(deliveryMain!, "publish_delivery", { taskId: task.id });
  const completions = store
    .messages(task.originMainSessionId)
    .filter((message) => message.type === "completion");
  expect(completions).toHaveLength(1);
  expect(completions[0]?.delivery?.url).toBe("http://127.0.0.1:9999");
  expect(
    store
      .eventList()
      .find(
        (event) =>
          (event.data.message as Message | undefined)?.id === completions[0]?.id,
      )?.role,
  ).toBe("main");
  await expect(runtime.resume(task.id)).rejects.toThrow("完成后的修改");
  runtime.proposal(task.originMainSessionId, {
    title: "Iteration",
    goal: "Improve the delivery",
    criteria: ["Improved"],
    relatedTaskId: task.id,
  });
  vi.spyOn(runtime.engineering, "prepare").mockRejectedValue(
    new Error("Controlled iteration setup"),
  );
  await runtime.confirm(
    task.originMainSessionId,
    store.session(task.originMainSessionId).pendingProposal!.id,
  );
  const iteration = store.listTasks().find((t) => t.relatedTaskId === task.id)!;
  expect(iteration.id).not.toBe(task.id);
  expect(iteration.changeName).not.toBe(task.changeName);
  expect(store.task(task.id).result?.summary).toBe("Verified result");
  await runtime.close();
  store.close();
});

it("allows complete workers to collaborate and share results without write modes", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let release!: () => void;
  const gate = new Promise<void>((accept) => {
    release = accept;
  });
  let consumed = false;
  const controlled = controlledFactory(
    config,
    store,
    async (input, _text, signal) => {
      if (input.role === "main") return "Summary";
      if (input.role === "worker") {
        if (input.name === "A") {
          await gate;
          await writeFile(join(input.cwd, "app.js"), "// actual Worker output\n");
          return "Result A: app.js";
        }
        const result = await invoke(input, "read_scope", {}, signal);
        consumed = JSON.stringify(result).includes("Result A");
        if (input.name === "B")
          expect(await readFile(join(input.cwd, "app.js"), "utf8")).toContain("actual Worker output");
        return "Reviewed A";
      }
      await invoke(
        input,
        "delegate_worker",
        { name: "A", assignment: "Write code", profile: "worker", thinkingLevel: "low" },
        signal,
      );
      await invoke(
        input,
        "delegate_worker",
        { name: "B", assignment: "Review result A", profile: "worker", thinkingLevel: "high" },
        signal,
      );
      await new Promise<void>((_resolve, reject) =>
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        ),
      );
      return "";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "prepare").mockImplementation(async (task) =>
    store.patchTask(task.id, {
      worktree: root,
      changeRoot: join(root, "change"),
    }),
  );
  const session = store.sessions()[0]!;
  runtime.proposal(session.id, {
    title: "Shared",
    goal: "Collaborate",
    criteria: ["Done"],
  });
  await runtime.confirm(
    session.id,
    store.session(session.id).pendingProposal!.id,
  );
  const task = store.listTasks()[0]!;
  await waitFor(() => runtime.scope(task.id).workers.size === 1);
  const lead = controlled.inputs.find((input) => input.role === "taskLead")!;
  await invoke(lead, "delegate_worker", {
    name: "Concurrent",
    assignment: "Also write",
    thinkingLevel: "medium",
  });
  expect(controlled.inputs.find((input) => input.name === "Concurrent")).toBeDefined();
  const workerCount = controlled.inputs.filter((input) => input.role === "worker").length;
  for (const thinkingLevel of [undefined, "ultra"]) {
    await expect(
      invoke(lead, "delegate_worker", {
        name: "Invalid level",
        assignment: "Read the code",
        thinkingLevel,
      }),
    ).rejects.toThrow();
  }
  expect(controlled.inputs.filter((input) => input.role === "worker")).toHaveLength(workerCount);
  release();
  await waitFor(() => consumed);
  expect(
    store.executions(task.id).filter((e) => e.role === "worker"),
  ).toHaveLength(3);
  expect(
    controlled.inputs
      .filter((input) => input.role === "worker")
      .map((input) => [input.name, input.profile, input.thinkingLevel]),
  ).toEqual([["A", "worker", "low"], ["Concurrent", undefined, "medium"], ["B", "worker", "high"]]);
  await runtime.pause(task.id);
  await runtime.close();
  store.close();
});

it("ignores former execution allowances and still stops all work on user pause", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310),
    settings = await loadSettings(config);
  await writeFile(config.settingsFile, JSON.stringify({
    ...settings, limits: { modelTurns: 1, taskMinutes: 0.0001, commandSeconds: 0.001 },
  }));
  expect(await loadSettings(config)).not.toHaveProperty("limits");
  const controlled = controlledFactory(
    config,
    store,
    async (input, _text, signal) => {
      if (input.role === "main") return "Actual task state.";
      if (input.role === "taskLead")
        await invoke(
          input,
          "delegate_worker",
          { name: "Coder", assignment: "Work", thinkingLevel: "medium" },
          signal,
        );
      await new Promise<void>((_resolve, reject) =>
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        ),
      );
      return "";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "prepare").mockImplementation(async (task) =>
    store.patchTask(task.id, {
      worktree: root,
      changeRoot: join(root, "change"),
    }),
  );
  const main = store.sessions()[0]!;
  runtime.proposal(main.id, {
    title: "Continuous",
    goal: "Continue until the user stops",
    criteria: ["Done"],
  });
  await runtime.confirm(main.id, store.session(main.id).pendingProposal!.id);
  const task = store.listTasks()[0]!;
  await waitFor(() => runtime.scope(task.id).workers.size === 1);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(store.task(task.id).status).toBe("running");
  await runtime.pause(task.id, "Explicit user pause");
  expect(store.task(task.id).status).toBe("paused");
  expect(store.task(task.id).pauseReason).toBe("Explicit user pause");
  await runtime.close();
  store.close();
});
