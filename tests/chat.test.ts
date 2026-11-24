import { it, expect, vi } from "vitest";
import { readFile, readdir, chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildServer } from "../src/server/app.js";
import { registerRuntimeRoutes } from "../src/server/routes.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { loadSettings, serverConfig } from "../src/server/config.js";
import { controlledFactory, invoke, waitFor, type Behavior } from "./fakes.js";
import { tempDir, taskFixture, writeFixturePlan } from "./helpers.js";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const image = { name: "screenshot.png", mimeType: "image/png", data: png };
const text = (name: string, value: string) => ({
  name,
  mimeType: "text/plain",
  data: Buffer.from(value).toString("base64"),
});
const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
async function fixture(behavior: Behavior = async () => "Received") {
  const config = serverConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(join(config.dataDir, "chat.sqlite"));
  const controlled = controlledFactory(config, store, behavior);
  const runtime = new Runtime(config, store, controlled.factory);
  const app = await buildServer(config, store, {
    logger: false,
    snapshot: () => runtime.snapshot(),
  });
  registerRuntimeRoutes(app, runtime);
  const request = (method: "GET" | "POST", url: string, payload?: unknown) =>
    app.inject({ method, url, payload: payload as never, headers });
  return {
    config,
    store,
    runtime,
    controlled,
    app,
    request,
    close: async () => {
      await runtime.close();
      await app.close();
      store.close();
    },
  };
}

it("honors a Task pause while a workbench goal confirmation checks its models", async () => {
  const f = await fixture(async (input, _text, signal) => {
    if (input.name.includes("目标更新")) {
      await writeFile(join(input.cwd, "openspec/changes/existing/proposal.md"), "Revised proposal");
      await invoke(input, "complete_plan_update", { summary: "Updated" }, signal);
    }
    return "Done";
  });
  let started!: () => void, release!: () => void;
  const checking = new Promise<void>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const resolveModel = f.controlled.factory.resolveModel.bind(f.controlled.factory);
  vi.spyOn(f.controlled.factory, "resolveModel").mockImplementationOnce(async (...args) => {
    started();
    await gate;
    return resolveModel(...args);
  });
  const schedule = vi.spyOn(f.runtime as unknown as { schedule(): void }, "schedule").mockImplementation(() => {});
  try {
    const changeRoot = join(f.config.project, "openspec/changes/existing");
    await writeFixturePlan(changeRoot);
    await writeFile(join(f.config.project, "openspec/config.yaml"), "schema: spec-driven\n");
    const file = join(changeRoot, "proposal.md");
    const original = await readFile(file, "utf8");
    const task = f.store.insertTask(taskFixture(f.store, { status: "running", worktree: f.config.project, changeName: "existing", changeRoot }));
    const session = task.originMainSessionId;
    const proposal = f.runtime.proposal(session, { title: "New", goal: "Revised goal", criteria: ["Works"] },
      { taskId: task.id, baseRevision: 1 });
    const confirm = async () => f.request("POST", `/api/sessions/${session}/confirm`, { proposalId: proposal.proposalId, action: "confirm" });
    const pending = confirm();
    await checking;
    expect((await f.request("POST", `/api/tasks/${task.id}/pause`, {})).statusCode).toBe(202);
    await waitFor(() => f.store.task(task.id).status === "paused");
    const cancelled = await pending;
    expect(cancelled.statusCode).toBe(409);
    expect(cancelled.json().code).toBe("GOAL_CONFIRMATION_CANCELLED");
    release();
    expect(f.store.task(task.id)).toMatchObject({ status: "paused", goalRevision: 1 });
    expect(await readFile(file, "utf8")).toBe(original);
    expect(schedule).not.toHaveBeenCalled();
    expect(f.store.messages(session).some(m => m.role === "user" && m.proposal?.id === proposal.proposalId)).toBe(false);

    expect((await confirm()).statusCode).toBe(202);
    await waitFor(() => schedule.mock.calls.length > 0);
    expect(f.store.task(task.id)).toMatchObject({ goalRevision: 2, status: "queued" });
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(await readFile(file, "utf8")).toBe("Revised proposal");
  } finally { release(); await f.close(); }
});

it("accepts bounded files above the old body limit, sends actual image content and serves only the owning conversation", async () => {
  const f = await fixture();
  try {
    const session = f.store.sessions()[0]!,
      other = f.store.createSession("Other");
    const source = "const reference = '中文';\n".repeat(8000);
    const response = await f.request(
      "POST",
      `/api/sessions/${session.id}/messages`,
      {
        content: "参考这些材料",
        attachments: [
          image,
          text("source.ts", source),
          text("../../unsafe.html", "<script>alert('uploaded')</script>"),
        ],
      },
    );
    expect(response.statusCode).toBe(202);
    const files = response.json().message.attachments;
    expect(files).toHaveLength(3);
    expect(response.body).not.toContain(f.config.dataDir);
    expect(response.body).not.toContain(png);
    await waitFor(() => f.controlled.runs.length === 1);
    expect(f.controlled.runs[0]?.images).toEqual([
      { type: "image", data: png, mimeType: "image/png" },
    ]);
    expect(f.controlled.runs[0]?.text).toContain("source.ts");
    expect(f.controlled.runs[0]?.text).not.toContain(source);
    expect(
      await readFile(
        join(f.config.dataDir, "attachments", files[1].id),
        "utf8",
      ),
    ).toBe(source);
    const url = `/api/sessions/${session.id}/attachments/${files[2].id}`;
    const download = await f.request("GET", url);
    expect(download.statusCode).toBe(200);
    expect(download.headers["content-type"]).toContain("text/plain");
    expect(download.headers["content-disposition"]).toContain("attachment");
    expect(download.headers["x-content-type-options"]).toBe("nosniff");
    expect(download.body).toContain("<script>");
    expect(files[2].name).toBe("unsafe.html");
    expect(
      (
        await f.request(
          "GET",
          `/api/sessions/${other.id}/attachments/${files[0].id}`,
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await f.app.inject({
          url,
          headers: { ...headers, origin: "https://untrusted.example" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await f.request("GET", `/api/sessions/${other.id}/messages`)).json(),
    ).toEqual([]);
  } finally {
    await f.close();
  }
});

it("rejects unsupported images and invalid files before recording a message or starting an actor", async () => {
  const f = await fixture();
  try {
    const session = f.store.sessions()[0]!;
    const resolve = f.controlled.factory.resolveModel.bind(
      f.controlled.factory,
    );
    vi.spyOn(f.controlled.factory, "resolveModel").mockImplementation(
      async (name) => {
        const result = await resolve(name);
        return { ...result, model: { ...result.model, input: ["text"] } };
      },
    );
    const response = await f.request(
      "POST",
      `/api/sessions/${session.id}/messages`,
      { attachments: [image] },
    );
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toContain("不支持图片");
    expect(
      (
        await f.request("POST", `/api/sessions/${session.id}/messages`, {
          attachments: [text("bad.ts", "\0binary")],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await f.request("POST", `/api/sessions/${session.id}/messages`, {
          content: "  ",
        })
      ).statusCode,
    ).toBe(400);
    expect(f.store.messages(session.id)).toEqual([]);
    expect(f.controlled.inputs).toHaveLength(0);
    await expect(
      readdir(join(f.config.dataDir, "attachments")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    vi.mocked(f.controlled.factory.resolveModel).mockRejectedValueOnce(
      new Error("private-sdk-credential-diagnostic"),
    );
    const settings = await f.request("GET", "/api/main/settings");
    expect(settings.statusCode).toBe(200);
    expect(settings.body).not.toContain("private-sdk-credential-diagnostic");
    expect(settings.json().reason).toContain("检查服务端配置");
  } finally {
    await f.close();
  }
});

it("accepts one validated question answer and never routes its text through goal confirmation", async () => {
  const questionInput = {
    question: "这轮先完善哪一块？",
    kind: "single",
    description: "选择一项，确认后发送。",
    options: [
      { id: "focus", label: "先打通提问与回复", recommended: true },
      { id: "style", label: "先统一任务确认样式" },
    ],
  };
  const f = await fixture(async (input, value, signal) => {
    if (input.role === "main" && value === "ask") {
      await invoke(input, "ask_user", questionInput, signal);
      return "问题已发布";
    }
    return "已收到回答";
  });
  try {
    const a = f.store.sessions()[0]!,
      b = f.store.createSession("Other Main");
    await f.request("POST", `/api/sessions/${a.id}/messages`, { content: "ask" });
    await waitFor(() => !!f.store.session(a.id).pendingQuestionId);
    const question = f.store
      .messages(a.id)
      .find((message) => message.question)!;
    expect(question.type).toBe("attention");
    expect(question.question).toMatchObject({ kind: "single" });
    expect(
      f.store
        .eventList()
        .find(
          (event) =>
            (event.data.message as { id?: string } | undefined)?.id ===
            question.id,
        )?.role,
    ).toBe("main");
    expect(
      (
        await f.request("POST", `/api/sessions/${b.id}/answers`, {
          questionId: question.id,
          optionIds: ["focus"],
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await f.request("POST", `/api/sessions/${a.id}/answers`, {
          questionId: question.id,
          optionIds: ["missing"],
        })
      ).json().code,
    ).toBe("INVALID_OPTION");
    expect(
      (
        await f.request("POST", `/api/sessions/${a.id}/answers`, {
          questionId: question.id,
        })
      ).json().code,
    ).toBe("EMPTY_ANSWER");
    expect(
      (
        await f.request("POST", `/api/sessions/${a.id}/answers`, {
          questionId: question.id,
          optionIds: ["focus", "style"],
        })
      ).statusCode,
    ).toBe(400);
    const accepted = await f.request(
      "POST",
      `/api/sessions/${a.id}/answers`,
      {
        questionId: question.id,
        optionIds: ["focus"],
        text: "补充说明",
      },
    );
    expect(accepted.statusCode).toBe(202);
    expect(accepted.json().message).toMatchObject({
      role: "user",
      content: "先打通提问与回复\n补充：补充说明",
      replyToQuestionId: question.id,
    });
    expect(f.store.session(a.id).pendingQuestionId).toBeNull();
    await waitFor(() =>
      f.controlled.runs.some((run) => run.text.includes("question_answer")),
    );
    const answeredRun = f.controlled.runs.find((run) =>
      run.text.includes("question_answer"),
    )!;
    expect(answeredRun.text).toContain(question.content);
    expect(answeredRun.text).toContain("补充说明");
    expect(
      (
        await f.request("POST", `/api/sessions/${a.id}/answers`, {
          questionId: question.id,
          optionIds: ["focus"],
        })
      ).statusCode,
    ).toBe(409);
    expect(
      f.store
        .messages(a.id)
        .filter((message) => message.replyToQuestionId === question.id),
    ).toHaveLength(1);

    f.runtime.proposal(a.id, {
      title: "Structured questions",
      goal: "Implement the question flow",
      criteria: ["Works"],
    });
    const proposalId = f.store.session(a.id).pendingProposal!.id;
    await f.request("POST", `/api/sessions/${a.id}/messages`, { content: "ask" });
    await waitFor(
      () =>
        !!f.store.session(a.id).pendingQuestionId &&
        f.store.session(a.id).pendingQuestionId !== question.id,
    );
    const second = f.store
      .messages(a.id)
      .find(
        (message) =>
          message.question && message.id === f.store.session(a.id).pendingQuestionId,
      )!;
    const before = f.store.listTasks().length;
    const rejected = await f.request(
      "POST",
      `/api/sessions/${a.id}/answers`,
      { questionId: second.id, text: "确认目标并执行" },
    );
    expect(rejected.statusCode).toBe(202);
    expect(f.store.listTasks()).toHaveLength(before);
    expect(f.store.session(a.id).pendingProposal?.id).toBe(proposalId);
  } finally {
    await f.close();
  }
});

it("rejects material submission while the task is pausing without starting another lead", async () => {
  const f = await fixture();
  try {
    const task = f.store.insertTask(
      taskFixture(f.store, { status: "pausing" }),
    );
    const session = f.store.createSession("Pausing task", task.id);
    const response = await f.request(
      "POST",
      `/api/sessions/${session.id}/messages`,
      { content: "New material", attachments: [image] },
    );
    expect(response.statusCode).toBe(409);
    expect(response.json().message).toContain("正在暂停");
    expect(f.store.messages(session.id)).toEqual([]);
    expect(f.controlled.inputs).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it("removes newly written files when the message transaction fails", async () => {
  const f = await fixture();
  try {
    const session = f.store.sessions()[0]!;
    f.store.raw.exec(
      "CREATE TRIGGER fail_chat_message BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT, 'controlled write failure'); END",
    );
    const response = await f.request(
      "POST",
      `/api/sessions/${session.id}/messages`,
      { attachments: [text("not-accepted.md", "must not leave files")] },
    );
    expect(response.statusCode).toBe(500);
    expect(f.store.messages(session.id)).toEqual([]);
    expect(await readdir(join(f.config.dataDir, "attachments"))).toEqual([]);
    expect(f.controlled.inputs).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it("shares Main settings, preserves the running and queued level, and uses updates for subsequent idle calls", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const f = await fixture(async (_input, value) => {
    if (value === "hold") await gate;
    return "Done";
  });
  try {
    const a = f.store.sessions()[0]!,
      b = f.store.createSession("B");
    expect(
      (await f.request("GET", "/api/main/settings")).json().thinkingLevel,
    ).toBe("low");
    expect(f.controlled.inputs).toHaveLength(0);
    await f.request("POST", `/api/sessions/${a.id}/messages`, {
      content: "hold",
    });
    await waitFor(() => f.controlled.runs.length === 1);
    await f.request("POST", `/api/sessions/${a.id}/messages`, {
      attachments: [image],
    });
    const before = await readFile(f.config.settingsFile, "utf8");
    expect(
      (await f.request("POST", "/api/main/settings", { thinkingLevel: "max" }))
        .statusCode,
    ).toBe(400);
    expect(await readFile(f.config.settingsFile, "utf8")).toBe(before);
    expect(
      (await f.request("POST", "/api/main/settings", { thinkingLevel: "high" }))
        .statusCode,
    ).toBe(200);
    await f.request("POST", `/api/sessions/${b.id}/messages`, {
      content: "independent",
    });
    await waitFor(() =>
      f.controlled.runs.some((run) => run.input.sessionId === b.id),
    );
    expect(
      f.controlled.runs.find((run) => run.input.sessionId === b.id)
        ?.thinkingLevel,
    ).toBe("high");
    release();
    await waitFor(
      () =>
        f.controlled.runs.filter((run) => run.input.sessionId === a.id)
          .length === 2,
    );
    const queued = f.controlled.runs.filter(
      (run) => run.input.sessionId === a.id,
    )[1]!;
    expect(queued.images).toHaveLength(1);
    expect(queued.thinkingLevel).toBe("low");
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(a.id));
    await f.request("POST", `/api/sessions/${a.id}/messages`, {
      content: "next",
    });
    await waitFor(() => f.controlled.runs.some((run) => run.text === "next"));
    expect(
      f.controlled.runs.find((run) => run.text === "next")?.thinkingLevel,
    ).toBe("high");
    const settings = await loadSettings(f.config);
    expect(settings.roles.main.thinkingLevel).toBe("high");
    expect(settings.roles.taskLead).not.toHaveProperty("thinkingLevel");
    expect(f.store.eventList().some((event) => event.data.mainSettings)).toBe(
      true,
    );
  } finally {
    release();
    await f.close();
  }
});

it.skipIf(process.getuid?.() === 0)(
  "reports a failed atomic settings write without changing the saved value",
  async () => {
    const f = await fixture();
    try {
      const before = await readFile(f.config.settingsFile, "utf8");
      await chmod(f.config.dataDir, 0o500);
      const response = await f.request("POST", "/api/main/settings", {
        thinkingLevel: "high",
      });
      expect(response.statusCode).toBe(500);
      expect(response.json().message).toContain("未保存");
      expect(await readFile(f.config.settingsFile, "utf8")).toBe(before);
    } finally {
      await chmod(f.config.dataDir, 0o700);
      await f.close();
    }
  },
);

it("preserves attachment-only names and confirmation inputs, and makes selected materials readable to the task team", async () => {
  const seen: string[] = [];
  const f = await fixture(async (input, _text, signal) => {
    if (input.role === "main") return "Main";
    const result = (await invoke(input, "read_scope", {}, signal)).content[0]!;
    if (result.type !== "text") throw new Error("Expected scope text");
    const scope = JSON.parse(result.text);
    seen.push(await readFile(scope.attachments[0].path, "utf8"));
    if (input.role === "taskLead") {
      await invoke(
        input,
        "delegate_worker",
        {
          name: "Reader",
          assignment: "Read the reference",
          thinkingLevel: "low",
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
    }
    return "Read";
  });
  try {
    vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
    vi.spyOn(f.runtime.engineering, "prepare").mockImplementation(
      async (task) =>
        f.store.patchTask(task.id, {
          worktree: f.config.project,
          changeRoot: join(f.config.project, "change"),
        }),
    );
    const a = f.store.sessions()[0]!,
      b = f.store.createSession("B");
    const sent = await f.request("POST", `/api/sessions/${a.id}/messages`, {
      attachments: [text("reference.ts", "original reference")],
    });
    expect(sent.statusCode).toBe(202);
    const file = sent.json().message.attachments[0];
    expect(f.store.session(a.id).name).toBe("reference.ts");
    const goal = {
      title: "Use the material",
      goal: "Read the reference",
      criteria: ["Reference is readable"],
      attachmentIds: [file.id],
    };
    expect(() => f.runtime.proposal(b.id, goal)).toThrow("未关联");
    f.runtime.proposal(a.id, goal);
    const proposal = f.store.session(a.id).pendingProposal!;
    expect(proposal.attachments?.[0]?.name).toBe("reference.ts");
    await f.request("POST", `/api/sessions/${a.id}/messages`, {
      content: "确认",
      attachments: [text("new.md", "new material")],
    });
    await waitFor(() =>
      f.controlled.runs.some((run) => run.text.includes("new.md")),
    );
    expect(f.store.listTasks()).toHaveLength(0);
    await f.runtime.confirm(a.id, proposal.id);
    await waitFor(() => seen.length === 2);
    expect(seen).toEqual(["original reference", "original reference"]);
    expect(f.store.listTasks()[0]?.attachmentIds).toEqual([file.id]);
  } finally {
    await f.close();
  }
});
