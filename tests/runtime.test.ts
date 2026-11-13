import { it, expect, vi } from "vitest";
import { join } from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { Runtime } from "../src/server/runtime.js";
import { Store, newId, now } from "../src/server/store.js";
import { loadSettings, serverConfig } from "../src/server/config.js";
import type { Message, Task } from "../src/shared/contracts.js";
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

it("binds ask_user to the calling Main or TaskLead and keeps it away from Workers", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role === "main") {
        await invoke(
          input,
          "ask_user",
          {
            question: "Main 问题",
            kind: "single",
            options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
          },
          signal,
        );
        return "Main asked";
      }
      if (input.role === "taskLead") {
        void invoke(
          input,
          "delegate_worker",
          { name: "Reader", assignment: "Read", thinkingLevel: "low" },
          signal,
        ).catch(() => {});
        await invoke(
          input,
          "ask_user",
          {
            question: "TaskLead 问题",
            kind: "multi",
            options: [
              { id: "x", label: "X" },
              { id: "y", label: "Y" },
            ],
          },
          signal,
        );
        return "Lead asked";
      }
      return "Worker read";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory),
    a = store.sessions()[0]!,
    b = store.createSession("Main B");
  try {
    await runtime.send(a.id, "ask main");
    await waitFor(() => !!store.session(a.id).pendingQuestionId);
    const mainQuestion = store
      .messages(a.id)
      .find((message) => message.question)!;
    expect(mainQuestion.type).toBe("attention");
    expect(store.messages(b.id)).toEqual([]);
    const mainInput = controlled.inputs.find((input) => input.role === "main")!;
    expect(mainInput.tools.map((tool) => tool.name)).toContain("ask_user");
    await expect(
      invoke(mainInput, "ask_user", {
        question: " ",
        kind: "text",
      }),
    ).rejects.toThrow();
    await expect(
      invoke(mainInput, "ask_user", {
        question: "重复选项",
        kind: "single",
        options: [{ id: "same", label: "A" }, { id: "same", label: "B" }],
      }),
    ).rejects.toThrow("重复");
    expect(store.session(a.id).pendingQuestionId).toBe(mainQuestion.id);
    const task = store.insertTask(
      taskFixture(store, { status: "running", worktree: root }),
    );
    const taskSession = store.createSession(task.title, task.id);
    await runtime.send(taskSession.id, "ask lead");
    await waitFor(() => !!store.session(taskSession.id).pendingQuestionId);
    const leadQuestion = store
      .messages(taskSession.id)
      .find((message) => message.question)!;
    expect(leadQuestion.type).toBe("normal");
    expect(
      store
        .eventList()
        .find(
          (event) =>
            (event.data.message as { id?: string } | undefined)?.id ===
            leadQuestion.id,
        )?.role,
    ).toBe("taskLead");
    await waitFor(() =>
      controlled.inputs.some((input) => input.role === "worker"),
    );
    const worker = controlled.inputs.find((input) => input.role === "worker")!;
    expect(worker.tools.map((tool) => tool.name)).not.toContain("ask_user");
    expect(worker.tools.map((tool) => tool.name)).not.toContain("ask_main");
  } finally {
    await runtime.close();
    store.close();
  }
});

it("waits a running TaskLead for exactly one answer while Workers finish", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role === "main") return "Main";
      if (input.role === "worker") return "Worker completed";
      if (text.includes("task_start")) {
        void invoke(
          input,
          "delegate_worker",
          { name: "Waiting Worker", assignment: "Work", thinkingLevel: "low" },
          signal,
        ).catch(() => {});
        await invoke(
          input,
          "ask_user",
          {
            question: "继续当前实现吗？",
            kind: "confirm",
            options: [
              { id: "yes", label: "继续" },
              { id: "no", label: "停止" },
            ],
          },
          signal,
        );
        return "等待回答";
      }
      return "继续实现";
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
    title: "Question task",
    goal: "Implement waiting",
    criteria: ["Works"],
  });
  await runtime.confirm(main.id, store.session(main.id).pendingProposal!.id);
  const task = store.listTasks()[0]!,
    taskSession = store.createSession(task.title, task.id);
  try {
    await waitFor(() => !!store.session(taskSession.id).pendingQuestionId);
    const question = store
      .messages(taskSession.id)
      .find((message) => message.question)!;
    await waitFor(() =>
      store
        .executions(task.id)
        .some((execution) => execution.role === "worker" && execution.status === "completed"),
    );
    expect(store.task(task.id).status).toBe("running");
    expect(
      controlled.runs.filter((run) => run.input.role === "taskLead"),
    ).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(
      controlled.runs.filter((run) => run.input.role === "taskLead"),
    ).toHaveLength(1);
    expect(
      controlled.runs.some((run) => run.text.includes("task_continue")),
    ).toBe(false);
    expect(store.session(taskSession.id).pendingQuestionId).toBe(question.id);
    const accepted = await runtime.answer(taskSession.id, {
      questionId: question.id,
      optionIds: ["yes"],
      text: "",
    });
    expect(accepted.accepted).toBe(true);
    await waitFor(() =>
      controlled.runs.some((run) => run.text.includes("question_answer")),
    );
    const answered = controlled.runs.filter((run) =>
      run.text.includes("question_answer"),
    );
    expect(answered).toHaveLength(1);
    expect(answered[0]?.input.role).toBe("taskLead");
    expect(answered[0]?.text).toContain(question.content);
    expect(answered[0]?.text).not.toContain("task_continue");
    expect(
      controlled.inputs.filter((input) => input.role === "taskLead"),
    ).toHaveLength(1);
    expect(store.task(task.id).status).toBe("running");
  } finally {
    await runtime.pause(task.id);
    await runtime.close();
    store.close();
  }
});

it("pause ends a pending question wait and a later answer does not resume the Task", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role === "main") return "Main";
      if (input.role === "worker") return "Worker";
      if (text.includes("task_start")) {
        await invoke(
          input,
          "ask_user",
          { question: "暂停后还继续吗？", kind: "action", options: [{ id: "go", label: "继续" }] },
          signal,
        );
        return "等待回答";
      }
      return "已回答";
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
    title: "Pause task",
    goal: "Pause waiting",
    criteria: ["Works"],
  });
  await runtime.confirm(main.id, store.session(main.id).pendingProposal!.id);
  const task = store.listTasks()[0]!,
    taskSession = store.createSession(task.title, task.id);
  try {
    await waitFor(() => !!store.session(taskSession.id).pendingQuestionId);
    const question = store
      .messages(taskSession.id)
      .find((message) => message.question)!;
    await runtime.pause(task.id, "User pause");
    expect(store.task(task.id).status).toBe("paused");
    const accepted = await runtime.answer(taskSession.id, {
      questionId: question.id,
      optionIds: ["go"],
      text: "",
    });
    expect(accepted.accepted).toBe(true);
    await waitFor(() =>
      controlled.runs.some((run) => run.text.includes("question_answer")),
    );
    expect(store.task(task.id).status).toBe("paused");
  } finally {
    await runtime.pause(task.id).catch(() => {});
    await runtime.close();
    store.close();
  }
});

it("hands early and late answers to Main exactly once without closing ordinary chat", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let hold = true;
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role !== "main") return "Worker";
      if (text === "ask") {
        await invoke(
          input,
          "ask_user",
          {
            question: "先做哪一项？",
            kind: "single",
            options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
          },
          signal,
        );
        if (hold) await gate;
        return "问题已发布";
      }
      return "收到";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory),
    a = store.sessions()[0]!,
    b = store.createSession("Main B");
  try {
    void runtime.send(a.id, "ask");
    await waitFor(() => !!store.session(a.id).pendingQuestionId);
    const question = store.messages(a.id).find((message) => message.question)!;
    await runtime.send(a.id, "普通聊天不会回答问题");
    expect(store.session(a.id).pendingQuestionId).toBe(question.id);
    await runtime.answer(a.id, {
      questionId: question.id,
      optionIds: ["a"],
      text: "",
    });
    release();
    await waitFor(() =>
      controlled.runs.some((run) => run.text.includes("question_answer")),
    );
    expect(
      controlled.runs.filter((run) => run.text.includes("question_answer")),
    ).toHaveLength(1);
    expect(
      store.messages(a.id).filter((message) => message.role === "user"),
    ).toHaveLength(3);
    hold = false;
    await runtime.send(a.id, "ask");
    await waitFor(() => !!store.session(a.id).pendingQuestionId);
    const lateQuestion = store
      .messages(a.id)
      .find(
        (message) =>
          message.question &&
          message.id === store.session(a.id).pendingQuestionId,
      )!;
    await runtime.answer(a.id, {
      questionId: lateQuestion.id,
      optionIds: ["b"],
      text: "",
    });
    await waitFor(
      () =>
        controlled.runs.filter((run) => run.text.includes("question_answer"))
          .length === 2,
    );
    expect(
      controlled.runs.filter((run) => run.text.includes("question_answer")),
    ).toHaveLength(2);
    await runtime.send(b.id, "hello B");
    await waitFor(() =>
      controlled.runs.some(
        (run) => run.input.sessionId === b.id && run.text === "hello B",
      ),
    );
    expect(store.session(a.id).pendingQuestionId).toBeNull();
  } finally {
    release();
    await runtime.close();
    store.close();
  }
});

it("keeps an accepted answer when the following model call fails and never resends it", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role !== "main") return "Worker";
      if (text === "ask") {
        await invoke(
          input,
          "ask_user",
          { question: "这次会失败吗？", kind: "text" },
          signal,
        );
        return "问题已发布";
      }
      throw new Error("Controlled model failure");
    },
  );
  const runtime = new Runtime(config, store, controlled.factory),
    main = store.sessions()[0]!;
  try {
    await runtime.send(main.id, "ask");
    await waitFor(() => !!store.session(main.id).pendingQuestionId);
    const question = store.messages(main.id).find((message) => message.question)!;
    const accepted = await runtime.answer(main.id, {
      questionId: question.id,
      optionIds: [],
      text: "会失败",
    });
    expect(accepted.accepted).toBe(true);
    await waitFor(() =>
      store
        .messages(main.id)
        .some((message) => message.content.includes("操作未完成")),
    );
    expect(
      store.messages(main.id).find((message) => message.id === accepted.message.id)
        ?.content,
    ).toBe("会失败");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(
      controlled.runs.filter((run) => run.text.includes("question_answer")),
    ).toHaveLength(1);
    expect(
      store.messages(main.id).filter((message) => message.replyToQuestionId === question.id),
    ).toHaveLength(1);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("does not start a waiting Main for background Task notifications", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role !== "main") return "Worker";
      if (text === "ask") {
        await invoke(
          input,
          "ask_user",
          { question: "继续吗？", kind: "text" },
          signal,
        );
        return "问题已发布";
      }
      return "收到回答";
    },
  );
  const runtime = new Runtime(config, store, controlled.factory),
    main = store.sessions()[0]!;
  try {
    await runtime.send(main.id, "ask");
    await waitFor(() => !!store.session(main.id).pendingQuestionId);
    const task = store.insertTask(
      taskFixture(store, { status: "running", originMainSessionId: main.id }),
    );
    await runtime.pause(task.id, "Background pause");
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(
      controlled.runs.some((run) => run.text.includes("task_paused")),
    ).toBe(false);
    const question = store.messages(main.id).find((message) => message.question)!;
    await runtime.answer(main.id, {
      questionId: question.id,
      text: "继续",
      optionIds: [],
    });
    await waitFor(() =>
      controlled.runs.some((run) => run.text.includes("question_answer")),
    );
    expect(
      controlled.runs.find((run) => run.text.includes("question_answer"))?.text,
    ).toContain("继续");
  } finally {
    await runtime.close();
    store.close();
  }
});

it("records an explicit proposal rejection and rechecks the current proposal after model preflight", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Main reply"),
    runtime = new Runtime(config, store, controlled.factory),
    main = store.sessions()[0]!;
  try {
    runtime.proposal(main.id, {
      title: "Rejected goal",
      goal: "Do not run",
      criteria: ["Never"],
    });
    const rejected = store.session(main.id).pendingProposal!;
    const result = await runtime.confirm(main.id, rejected.id, "reject");
    expect("rejected" in result && result.rejected).toBe(true);
    expect(store.listTasks()).toEqual([]);
    expect(store.session(main.id).pendingProposal).toBeNull();
    const rejection = store.messages(main.id).find(
      (message) =>
        message.role === "user" &&
        message.content === "暂不创建任务：Rejected goal",
    );
    expect(rejection).toBeDefined();
    // A rejection must not carry the proposal id that apply_confirmed_change
    // treats as execution approval.
    expect(rejection?.proposal).toBeNull();
    await waitFor(() =>
      controlled.runs.some((run) => run.text.includes("proposal_rejected")),
    );
    await expect(
      runtime.confirm(main.id, rejected.id, "reject"),
    ).rejects.toThrow("摘要已变化");
    runtime.proposal(main.id, {
      title: "Race goal",
      goal: "Only current proposal runs",
      criteria: ["Current"],
    });
    const raced = store.session(main.id).pendingProposal!;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const resolve = controlled.factory.resolveModel.bind(
      controlled.factory,
    );
    vi.spyOn(controlled.factory, "resolveModel").mockImplementation(
      async (...args) => {
        await gate;
        return resolve(...args);
      },
    );
    const pending = runtime.confirm(main.id, raced.id);
    await new Promise((resolve) => setTimeout(resolve, 20));
    store.patchSession(main.id, {
      pendingProposal: { ...raced, id: "P-replaced" },
    });
    release();
    await expect(pending).rejects.toThrow("摘要已变化");
    expect(store.listTasks()).toEqual([]);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("waits for an answer inside goal-update control before completing validation", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let planRevision = 0;
  const controlled = controlledFactory(
    config,
    store,
    async (input, text, signal) => {
      if (input.role === "worker") {
        await writeFile(
          join(input.cwd, "openspec", "changes", "existing", "proposal.md"),
          `Updated confirmed goal ${++planRevision}`,
        );
        return "Worker updated";
      }
      if (input.name.includes("目标更新")) {
        if (text.includes("question_answer")) {
          await invoke(
            input,
            "complete_plan_update",
            { summary: "Updated" },
            signal,
          );
          return "Completed";
        }
        await invoke(
          input,
          "delegate_worker",
          {
            name: "Goal editor",
            assignment: "Update the confirmed goal artifacts",
            thinkingLevel: "low",
          },
          signal,
        );
        await invoke(
          input,
          "ask_user",
          {
            question: "按这个顺序继续吗？",
            kind: "confirm",
            options: [
              { id: "yes", label: "继续" },
              { id: "no", label: "停止" },
            ],
          },
          signal,
        );
        return "等待回答";
      }
      return "Main";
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
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () =>
    store.task(task.id),
  );
  vi.spyOn(
    runtime as unknown as { schedule(): void },
    "schedule",
  ).mockImplementation(() => {});
  const taskSession = store.createSession(task.title, task.id);
  const pending = runtime.changeGoal(task.originMainSessionId, task.id, 1, {
    title: "Revised",
    goal: "New confirmed behavior",
    criteria: ["Revised works"],
  });
  try {
    await waitFor(() => !!store.session(taskSession.id).pendingQuestionId);
    const question = store
      .messages(taskSession.id)
      .find((message) => message.question)!;
    expect(store.task(task.id).status).toBe("paused");
    expect(store.task(task.id).goalRevision).toBe(1);
    await runtime.answer(taskSession.id, {
      questionId: question.id,
      optionIds: ["yes"],
      text: "",
    });
    const updated = await pending;
    expect(updated.goalRevision).toBe(2);
    expect(updated.confirmedGoal).toBe("New confirmed behavior");
  } finally {
    await pending.catch(() => {});
    await runtime.close();
    store.close();
  }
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
      tags: ["保留"],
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
  expect(store.task(task.id).tags).toEqual(["保留"]);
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
      tags: ["旧标签"],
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
      tags: [" 聊天 ", "UX", "ux"],
    },
  );
  expect(updated.id).toBe(task.id);
  expect(updated.goalRevision).toBe(2);
  expect(updated.confirmedGoal).toBe("New confirmed behavior");
  expect(updated.attachmentIds).toEqual([materials[0]!.id]);
  expect(updated.tags).toEqual(["聊天", "UX"]);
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
  expect(replaced.tags).toEqual(["聊天", "UX"]);
  expect(
    controlled.runs.filter((run) => run.input.name.includes("目标更新")).at(-1)
      ?.text,
  ).toContain(materials[1]!.id);
  const broken = store.insertTask(
    taskFixture(store, {
      status: "paused",
      tags: ["保留"],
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
      tags: ["不应生效"],
    }),
  ).rejects.toThrow();
  expect(store.task(broken.id).status).toBe("paused");
  expect(store.task(broken.id).goalRevision).toBe(1);
  expect(store.task(broken.id).attachmentIds).toEqual([materials[0]!.id]);
  expect(store.task(broken.id).tags).toEqual(["保留"]);
  await runtime.close();
  store.close();
});

it("keeps proposed tags in the proposal until confirmation and persists them on the new task", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Response"),
    runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "prepare").mockImplementation(async (task) =>
    store.patchTask(task.id, {
      worktree: root,
      changeRoot: join(root, "change"),
    }),
  );
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const main = store.sessions()[0]!,
    existing = store.insertTask(
      taskFixture(store, { status: "paused", tags: ["保留"] }),
    );
  runtime.proposal(main.id, {
    title: "Tagged goal",
    goal: "Build a tagged page",
    criteria: ["Works"],
    tags: [" 聊天 ", "UX", "ux"],
  });
  expect(store.listTasks()).toHaveLength(1);
  expect(store.task(existing.id).tags).toEqual(["保留"]);
  expect(store.session(main.id).pendingProposal?.tags).toEqual(["聊天", "UX"]);
  const created = await runtime.confirm(
    main.id,
    store.session(main.id).pendingProposal!.id,
  );
  expect(store.task((created as Task).id).tags).toEqual(["聊天", "UX"]);

  runtime.proposal(
    main.id,
    {
      title: "Changed goal",
      goal: "Replace the tags",
      criteria: ["Works"],
      tags: ["新分类"],
    },
    { taskId: existing.id, baseRevision: 1 },
  );
  expect(store.task(existing.id).tags).toEqual(["保留"]);
  expect(store.session(main.id).pendingProposal?.tags).toEqual(["新分类"]);
  await runtime.close();
  store.close();
});

it("does not apply replacement tags when a goal update is stopped", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let entered!: () => void;
  const started = new Promise<void>((resolve) => (entered = resolve));
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (!input.name.includes("目标更新")) return "Response";
    entered();
    await new Promise<void>((_resolve, reject) =>
      signal.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      ),
    );
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory),
    changeRoot = join(root, "openspec", "changes", "existing");
  await mkdir(changeRoot, { recursive: true });
  const task = store.insertTask(
    taskFixture(store, {
      status: "paused",
      tags: ["保留"],
      worktree: root,
      changeName: "existing",
      changeRoot,
    }),
  );
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () =>
    store.task(task.id),
  );
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const updating = runtime.changeGoal(task.originMainSessionId, task.id, 1, {
    title: "Stopped goal",
    goal: "Should not replace tags",
    criteria: ["New"],
    tags: ["新分类"],
  });
  await started;
  await runtime.pause(task.id, "验收中停止目标更新");
  await expect(updating).rejects.toThrow();
  expect(store.task(task.id).tags).toEqual(["保留"]);
  await runtime.close();
  store.close();
});

it("exposes tag metadata maintenance only to Main and preserves task execution facts", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(
    config,
    store,
    async (input, _text, signal) => {
      if (input.role === "main") return "Response";
      if (input.role === "taskLead") {
        await invoke(
          input,
          "delegate_worker",
          { name: "Coder", assignment: "Wait", thinkingLevel: "low" },
          signal,
        );
        return "";
      }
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
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const main = store.sessions()[0]!;
  const completed = store.insertTask(
    taskFixture(store, {
      status: "completed",
      phase: "已验证并交付",
      worktree: root,
      goalRevision: 4,
      result: {
        summary: "Delivered",
        url: "http://127.0.0.1:9999",
        commitSha: "abc",
        mergeSha: "abc",
        checks: ["check-1"],
        deliveredAt: now(),
        previewStatus: "running",
      },
    }),
  );
  store.putExecution({
    id: "W-completed",
    taskId: completed.id,
    sessionId: completed.originMainSessionId,
    role: "worker",
    name: "Coder",
    model: "fixture/model",
    thinkingLevel: "high",
    status: "completed",
    assignment: "Build",
    result: "Done",
    createdAt: now(),
    updatedAt: now(),
  });
  store.check({
    id: "check-1",
    taskId: completed.id,
    name: "Tests",
    kind: "test",
    command: "pnpm test",
    codeSha: "abc",
    goalRevision: 4,
    exitCode: 0,
    output: "pass",
    createdAt: now(),
  });
  const running = store.insertTask(
    taskFixture(store, { status: "running", phase: "执行中", worktree: root }),
  );
  const taskSession = store.createSession("Task chat", running.id);
  await runtime.send(main.id, "hello");
  await runtime.send(taskSession.id, "inspect");
  await waitFor(
    () =>
      controlled.inputs.some((input) => input.role === "main") &&
      controlled.inputs.some((input) => input.role === "worker"),
  );
  const mainInput = controlled.inputs.find((input) => input.role === "main")!,
    leadInput = controlled.inputs.find((input) => input.role === "taskLead")!,
    workerInput = controlled.inputs.find((input) => input.role === "worker")!;
  expect(mainInput.tools.map((item) => item.name)).toContain("set_task_tags");
  expect(leadInput.tools.map((item) => item.name)).not.toContain("set_task_tags");
  expect(workerInput.tools.map((item) => item.name)).not.toContain("set_task_tags");

  const before = store.task(completed.id),
    executions = store.executions(completed.id),
    checks = store.checks(completed.id),
    taskCount = store.listTasks().length;
  const saved = await invoke(mainInput, "set_task_tags", {
    taskId: completed.id,
    tags: [" 聊天 ", "UX", "ux"],
  });
  expect(JSON.parse((saved as { content: { text: string }[] }).content[0]!.text)).toEqual({
    taskId: completed.id,
    tags: ["聊天", "UX"],
  });
  expect(store.task(completed.id)).toMatchObject({
    ...before,
    tags: ["聊天", "UX"],
  });
  expect(store.executions(completed.id)).toEqual(executions);
  expect(store.checks(completed.id)).toEqual(checks);
  expect(store.listTasks()).toHaveLength(taskCount);

  for (const tags of [
    ["   "],
    ["bad\u0007name"],
    ["x".repeat(41)],
    ["only", 3],
    Array.from({ length: 11 }, (_, index) => `t${index}`),
  ]) {
    await expect(
      invoke(mainInput, "set_task_tags", { taskId: completed.id, tags }),
    ).rejects.toThrow();
    expect(store.task(completed.id).tags).toEqual(["聊天", "UX"]);
  }
  await expect(
    invoke(mainInput, "set_task_tags", { taskId: "T-missing", tags: ["聊天"] }),
  ).rejects.toThrow("找不到这个 Task");
  expect(store.task(completed.id).tags).toEqual(["聊天", "UX"]);
  await invoke(mainInput, "set_task_tags", { taskId: completed.id, tags: [] });
  expect(store.task(completed.id).tags).toEqual([]);

  const paused = store.insertTask(
    taskFixture(store, {
      status: "paused",
      phase: "已暂停",
      pauseReason: "等待用户",
      worktree: root,
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  store.message(main.id, "user", "给这个任务加标签并继续");
  await invoke(mainInput, "set_task_tags", {
    taskId: paused.id,
    tags: ["修复"],
  });
  expect(store.task(paused.id)).toMatchObject({
    status: "paused",
    phase: "已暂停",
    pauseReason: "等待用户",
    tags: ["修复"],
  });
  await invoke(mainInput, "resume_task", { taskId: paused.id });
  expect(store.task(paused.id).status).toBe("queued");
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

it("moves a running task to the recycle bin only after its worker and task conversation stop", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let workerStarted!: () => void;
  const started = new Promise<void>((resolve) => (workerStarted = resolve));
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role === "main") return "Main reply";
    if (input.role === "taskLead") {
      await invoke(
        input,
        "delegate_worker",
        { name: "Coder", assignment: "Wait", thinkingLevel: "low" },
        signal,
      );
      return "";
    }
    workerStarted();
    await new Promise<void>((_resolve, reject) =>
      signal.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      ),
    );
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory),
    main = store.sessions()[0]!,
    other = store.createSession("Other Main");
  const task = store.insertTask(taskFixture(store, { status: "running", worktree: root })),
    taskSession = store.createSession("Task chat", task.id);
  try {
    const sending = runtime.send(taskSession.id, "work").catch(() => null);
    await started;
    const deleted = await runtime.deleteTask(task.id);
    expect(deleted).toMatchObject({ id: task.id, status: "paused" });
    expect(deleted.deletedAt).not.toBeNull();
    await sending;
    expect(store.listTasks()).toEqual([]);
    expect(store.listTrash().map((row) => row.id)).toEqual([task.id]);
    await waitFor(() =>
      store.executions(task.id).every((execution) => execution.status !== "running"),
    );
    const writes = store.messages(taskSession.id).length;
    expect(store.messages(taskSession.id).some((message) => message.role === "user")).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(store.messages(taskSession.id)).toHaveLength(writes);
    await expect(runtime.send(taskSession.id, "again")).rejects.toThrow("回收站");
    await runtime.send(other.id, "still works");
    await waitFor(() => store.messages(other.id).some((message) => message.content === "Main reply"));
    expect(store.task(task.id).deletedAt).not.toBeNull();
    expect(store.messages(main.id)).toEqual([]);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("stops a paused task's new conversation when it is deleted", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let leadStarted!: () => void;
  const started = new Promise<void>((resolve) => (leadStarted = resolve));
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (input.role !== "taskLead") return "Main reply";
    leadStarted();
    await new Promise<void>((_resolve, reject) =>
      signal.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      ),
    );
    return "";
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const task = store.insertTask(
      taskFixture(store, { status: "paused", worktree: root, pauseReason: "等待用户" }),
    ),
    taskSession = store.createSession("Task chat", task.id);
  try {
    const sending = runtime.send(taskSession.id, "new question").catch(() => null);
    await started;
    const deleted = await runtime.deleteTask(task.id);
    await sending;
    expect(deleted.deletedAt).not.toBeNull();
    expect(store.task(task.id).status).toBe("paused");
    expect(store.messages(taskSession.id).some((message) => message.role === "assistant")).toBe(false);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("keeps a completed delivery completed, stops its preview and never re-executes on restore", async () => {
  const store = new Store(":memory:"),
    config = serverConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const runtime = new Runtime(config, store),
    stop = vi.spyOn(runtime.previews, "stop").mockResolvedValue();
  const task = store.insertTask(
    taskFixture(store, {
      status: "completed",
      phase: "已验证并交付",
      result: {
        summary: "Delivered",
        url: "http://127.0.0.1:9999",
        commitSha: "abc",
        mergeSha: "abc",
        checks: [],
        deliveredAt: now(),
        previewStatus: "running",
      },
    }),
  );
  try {
    const deleted = await runtime.deleteTask(task.id);
    expect(stop).toHaveBeenCalledWith(task.id);
    expect(deleted).toMatchObject({ status: "completed", deletedAt: expect.any(String) });
    expect(deleted.result?.previewStatus).toBe("stopped");
    const restored = await runtime.restoreTask(task.id);
    expect(restored).toMatchObject({ id: task.id, status: "completed", deletedAt: null });
    expect(restored.result?.previewStatus).toBe("stopped");
    expect(store.executions(task.id)).toEqual([]);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("does not enter the recycle bin when owned activity cannot be confirmed stopped", async () => {
  const store = new Store(":memory:"),
    config = serverConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const runtime = new Runtime(config, store);
  vi.spyOn(runtime.previews, "stop").mockRejectedValue(new Error("preview refused to stop"));
  const task = store.insertTask(taskFixture(store, { status: "paused" }));
  try {
    await expect(runtime.deleteTask(task.id)).rejects.toThrow("preview refused");
    expect(store.task(task.id).deletedAt).toBeNull();
    expect(store.listTrash()).toEqual([]);
    expect(store.listTasks().map((row) => row.id)).toEqual([task.id]);
  } finally {
    vi.restoreAllMocks();
    await runtime.close();
    store.close();
  }
});

it("settles an in-flight goal update and unanswered question before deleting without requeueing", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  let updateStarted!: () => void;
  const started = new Promise<void>((resolve) => (updateStarted = resolve));
  const controlled = controlledFactory(config, store, async (input, _text, signal) => {
    if (!input.name.includes("目标更新")) return "Response";
    updateStarted();
    await invoke(
      input,
      "ask_user",
      {
        question: "工件怎么整理？",
        kind: "single",
        options: [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
        ],
      },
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
  });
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
    ),
    goalSession = store.createSession("Goal chat", task.id);
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () => store.task(task.id));
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  try {
    const updating = runtime.changeGoal(task.originMainSessionId, task.id, 1, {
      title: "Changed goal",
      goal: "Change while deleting",
      criteria: ["New"],
    }).catch((error) => error);
    await started;
    await waitFor(() => !!store.session(goalSession.id).pendingQuestionId);
    const deleted = await runtime.deleteTask(task.id);
    const failure = await updating;
    expect(failure).toBeInstanceOf(Error);
    expect(deleted.deletedAt).not.toBeNull();
    expect(store.task(task.id)).toMatchObject({
      status: "paused",
      goalRevision: 1,
      confirmedGoal: "Build a useful page",
    });
    expect(store.task(task.id).pauseReason).not.toBe("目标工件更新未完成：");
    expect(store.listTasks()).toEqual([]);
    expect(runtime.snapshot().sessions.some((session) => session.taskId === task.id)).toBe(false);
    expect(store.sessions().some((session) => session.taskId === task.id)).toBe(true);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("restores without executing, requires explicit confirmation to purge and keeps chat history", async () => {
  const store = new Store(":memory:"),
    config = serverConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Response"),
    runtime = new Runtime(config, store, controlled.factory),
    task = store.insertTask(taskFixture(store, { status: "paused" })),
    taskSession = store.createSession("Task chat", task.id);
  store.message(taskSession.id, "user", "保留的对话");
  try {
    await runtime.deleteTask(task.id);
    const runs = controlled.runs.length;
    await expect(runtime.purgeTask(task.id, false)).rejects.toThrow("明确确认");
    expect(store.task(task.id).deletedAt).not.toBeNull();
    const restored = await runtime.restoreTask(task.id);
    expect(restored).toMatchObject({ id: task.id, status: "paused", deletedAt: null });
    expect(controlled.runs).toHaveLength(runs);
    await runtime.deleteTask(task.id);
    expect(await runtime.purgeTask(task.id, true)).toEqual({ taskId: task.id, purged: true });
    expect(() => store.task(task.id)).toThrow("找不到这个 Task");
    expect(store.listTrash()).toEqual([]);
    expect(store.messages(taskSession.id).map((message) => message.content)).toEqual([
      "保留的对话",
    ]);
    await expect(runtime.purgeTask(task.id, true)).rejects.toThrow("找不到这个 Task");
  } finally {
    await runtime.close();
    store.close();
  }
});

it("lets Main inspect and manage recycled tasks and permits one explicit restore-and-continue", async () => {
  const store = new Store(":memory:"),
    config = serverConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Main reply"),
    runtime = new Runtime(config, store, controlled.factory),
    main = store.sessions()[0]!;
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  const task = store.insertTask(
      taskFixture(store, { status: "paused", pauseReason: "等待用户", updatedAt: now() }),
    ),
    taskSession = store.createSession("Task chat", task.id);
  store.message(taskSession.id, "user", "历史");
  try {
    await runtime.deleteTask(task.id);
    await runtime.send(main.id, "管理回收站");
    await waitFor(() => controlled.inputs.some((input) => input.role === "main"));
    const mainInput = controlled.inputs.find((input) => input.role === "main")!;
    const listed = await invoke(mainInput, "list_tasks", { deleted: true });
    expect(JSON.parse((listed as { content: { text: string }[] }).content[0]!.text)).toMatchObject([
      { id: task.id, deletedAt: expect.any(String) },
    ]);
    const read = await invoke(mainInput, "get_task", { taskId: task.id });
    expect(JSON.parse((read as { content: { text: string }[] }).content[0]!.text)).toMatchObject({
      task: { id: task.id, deletedAt: expect.any(String) },
    });
    await invoke(mainInput, "set_task_tags", { taskId: task.id, tags: ["回收"] });
    expect(store.task(task.id)).toMatchObject({ tags: ["回收"], deletedAt: expect.any(String) });
    await expect(invoke(mainInput, "purge_task", { taskId: task.id })).rejects.toThrow();
    expect(() => store.task(task.id)).not.toThrow();
    await invoke(mainInput, "delete_task", { taskId: task.id });
    expect(() => store.task(task.id)).not.toThrow();
    store.message(main.id, "user", "恢复并继续");
    await invoke(mainInput, "resume_task", { taskId: task.id });
    expect(store.task(task.id).deletedAt).toBeNull();
    expect(["queued", "running"]).toContain(store.task(task.id).status);
    await runtime.pause(task.id, "验收后暂停");
    store.setTaskDeleted(task.id, now());
    store.patchTask(task.id, { pauseReason: "目标工件更新未完成：旧计划" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    store.message(main.id, "user", "把回收站里这个任务继续");
    await expect(invoke(mainInput, "resume_task", { taskId: task.id })).rejects.toThrow("工件");
    expect(store.task(task.id).deletedAt).not.toBeNull();
    await runtime.restoreTask(task.id);
    await invoke(mainInput, "restore_task", { taskId: task.id });
  } finally {
    await runtime.close();
    store.close();
  }
});

it("does not start a goal-update control that is still preparing when deletion begins", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async () => "Response");
  const resolveModel = controlled.factory.resolveModel.bind(controlled.factory);
  let preparing!: () => void;
  const started = new Promise<void>((resolve) => (preparing = resolve));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let gated = false;
  controlled.factory.resolveModel = async (name) => {
    if (name === "taskLead" && !gated) {
      gated = true;
      preparing();
      await gate;
    }
    return resolveModel(name);
  };
  const runtime = new Runtime(config, store, controlled.factory),
    changeRoot = join(root, "openspec", "changes", "preparing");
  await mkdir(changeRoot, { recursive: true });
  const task = store.insertTask(
    taskFixture(store, {
      status: "paused",
      worktree: root,
      changeName: "preparing",
      changeRoot,
    }),
  );
  vi.spyOn(runtime.engineering, "cli").mockResolvedValue("{}");
  vi.spyOn(runtime.engineering, "refresh").mockImplementation(async () => store.task(task.id));
  vi.spyOn(runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  try {
    const updating = runtime.changeGoal(task.originMainSessionId, task.id, 1, {
      title: "Preparing goal",
      goal: "Start while deleting",
      criteria: ["New"],
    }).catch((error) => error);
    await started;
    const deleting = runtime.deleteTask(task.id);
    let settled = false;
    void deleting.finally(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(settled).toBe(false);
    release();
    expect(await updating).toBeInstanceOf(Error);
    const deleted = await deleting;
    expect(deleted.deletedAt).not.toBeNull();
    expect(store.task(task.id).goalRevision).toBe(1);
    expect(store.task(task.id).pauseReason).not.toContain("工件更新未完成");
    expect(controlled.inputs.some((input) => input.name.includes("目标更新"))).toBe(false);
  } finally {
    await runtime.close();
    store.close();
  }
});

it("cancels a task conversation whose TaskLead is still initializing before deleting", async () => {
  const root = await tempDir(),
    store = new Store(":memory:"),
    config = serverConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const controlled = controlledFactory(config, store, async (input) => {
    if (input.role === "taskLead") return "Unexpected lead run";
    return "Main reply";
  });
  const createActor = controlled.factory.createActor.bind(controlled.factory);
  let initializing!: () => void;
  const started = new Promise<void>((resolve) => (initializing = resolve));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let gated = false;
  controlled.factory.createActor = async (input) => {
    if (input.role === "taskLead" && !gated) {
      gated = true;
      initializing();
      await gate;
    }
    return createActor(input);
  };
  const runtime = new Runtime(config, store, controlled.factory),
    otherMain = store.createSession("Other Main"),
    task = store.insertTask(
      taskFixture(store, {
        status: "paused",
        worktree: root,
        pauseReason: "等待用户",
      }),
    ),
    taskSession = store.createSession("Task chat", task.id);
  try {
    const sending = runtime.send(taskSession.id, "new task question").catch(() => null);
    await started;
    const deleting = runtime.deleteTask(task.id);
    let settled = false;
    void deleting.finally(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(settled).toBe(false);
    release();
    const deleted = await deleting;
    await sending;
    expect(deleted.deletedAt).not.toBeNull();
    expect(store.task(task.id)).toMatchObject({
      status: "paused",
      deletedAt: expect.any(String),
    });
    expect(store.messages(taskSession.id).filter((message) => message.role === "assistant")).toEqual([]);
    expect(controlled.runs.filter((run) => run.input.role === "taskLead")).toEqual([]);
    expect(
      store.executions(task.id).some((execution) => execution.role === "taskLead" && execution.result),
    ).toBe(false);
    await runtime.send(otherMain.id, "still works");
    await waitFor(() => store.messages(otherMain.id).some((message) => message.content === "Main reply"));
    expect(store.listTasks()).toEqual([]);
    expect(store.listTrash().map((row) => row.id)).toEqual([task.id]);
  } finally {
    await runtime.close();
    store.close();
  }
});
