import { it, expect, vi } from "vitest";
import { readFile, readdir, chmod, writeFile, symlink, rename } from "node:fs/promises";
import { join } from "node:path";
import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { createAgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AgentFactory } from "../src/server/agents.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { loadSettings } from "../src/server/config.js";
import { controlledFactory, invoke, toolData, waitFor, type Behavior } from "./fakes.js";
import { exec, tempDir, taskFixture, testConfig, testConfig as serverConfig, writeFixturePlan, gitProject, reviewedProposalFixture } from "./helpers.js";
import { anthropicTextResponse } from "./model-http.js";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const image = { name: "screenshot.png", mimeType: "image/png", data: png };
const text = (name: string, value: string) => ({
  name,
  mimeType: "text/plain",
  data: Buffer.from(value).toString("base64"),
});
const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
async function fixture(behavior: Behavior = async () => "Received", project?: string) {
  const config = serverConfig(project ?? await tempDir(), await tempDir(), 4310);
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
    const confirm = async () => f.request("POST", `/api/projects/P-000000000001/sessions/${session}/confirm`, { proposalId: proposal.proposalId, action: "confirm" });
    const pending = confirm();
    await checking;
    expect((await f.request("POST", `/api/projects/P-000000000001/tasks/${task.id}/pause`, {})).statusCode).toBe(202);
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

type ReferenceModelRequest = {
  messages: { role: string; content: { type: string; text?: string; tool_use_id?: string; is_error?: boolean }[] }[];
};

async function referenceModelFixture(respond = (response: ServerResponse, _request: ReferenceModelRequest) => {
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  response.end(anthropicTextResponse("Received"));
}) {
  const requests: ReferenceModelRequest[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body) as ReferenceModelRequest;
    requests.push(payload);
    respond(response, payload);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  const root = await tempDir(), store = new Store(":memory:");
  const config = testConfig(root, await tempDir(), 4310);
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("reference-fixture", {
    baseUrl: `http://127.0.0.1:${address.port}`, apiKey: "offline", api: "anthropic-messages",
    models: [{ id: "fixture", name: "Fixture", reasoning: false, input: ["text"], contextWindow: 32000, maxTokens: 1000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
  });
  const factory = new AgentFactory(config, store, createAgentSession, { models, provider: "reference-fixture", model: "fixture" });
  const runtime = new Runtime(config, store, factory);
  const close = async () => {
    await runtime.close(); store.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  };
  return { requests, root, store, runtime, factory, close };
}

it("delivers selected references through real SDK sessions to a controlled model", async () => {
  const { requests, root, store, runtime, factory, close } = await referenceModelFixture();
  try {
    await writeFile(join(root, "reference.txt"), "workspace source");
    const skill = await factory.resources.createSkill({ name: "sdk-reference", description: "SDK_REFERENCE_BODY" });
    for (const role of ["main", "taskLead"] as const) {
      const current = (await factory.resources.list()).skills.find((item) => item.id === skill.id)!;
      await factory.resources.setRoleSkill(role, skill.id, true, current.selectionVersion);
      const task = role === "taskLead" ? store.insertTask(taskFixture(store, { worktree: root })) : null;
      const session = task ? store.createSession(task.title, task.id) : store.sessions()[0]!;
      const content = `inspect @reference.txt $sdk-reference ${role}`;
      const start = content.indexOf("@reference.txt"), skillStart = content.indexOf("$sdk-reference");
      await runtime.send(session.id, content, [text("attached.txt", "attachment contents")], [
        { kind: "file", start, end: start + "@reference.txt".length, path: "reference.txt", workspace: root },
        { kind: "skill", start: skillStart, end: skillStart + "$sdk-reference".length, id: skill.id, name: "sdk-reference" },
      ]);
      const expected = role === "main" ? 1 : 2;
      await waitFor(() => requests.length >= expected);
      const messages = JSON.stringify(requests[expected - 1]!.messages);
      expect(messages).toContain(join(root, "reference.txt"));
      expect(messages).toContain("SDK_REFERENCE_BODY");
      expect(messages).toContain("attached.txt");
      expect(messages).toContain(`inspect @reference.txt $sdk-reference ${role}`);
      await waitFor(() => store.messages(session.id).some((message) => message.role === "assistant"));
    }
  } finally { await close(); }
});

it("preloads only the delegated main files in parallel Workers' first SDK requests", async () => {
  const { requests, root, store, runtime, factory, close } = await referenceModelFixture(response => {
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.end(anthropicTextResponse(JSON.stringify({ status: "completed", summary: "Received" })));
  });
  try {
    const install = async (name: string) => {
      const skill = await factory.resources.importSkill({ files: [
        { path: `${name}/SKILL.md`, data: Buffer.from(`---\nname: ${name}\ndescription: Short description\n---\n\nBODY_${name}\n`).toString("base64") },
        { path: `${name}/references/guide.md`, data: Buffer.from("SUPPORT_FILE_SENTINEL").toString("base64") },
      ] });
      await factory.resources.setRoleSkill("worker", skill.id, true, skill.selectionVersion);
      return skill;
    };
    const first = await install("first"), second = await install("second");
    await install("lazy");
    const task = store.insertTask(taskFixture(store, { status: "running", worktree: root }));
    const session = store.createSession(task.title, task.id);
    const lead = { name: "Lead", role: "taskLead" as const, taskId: task.id, cwd: root,
      sessionId: session.id, tools: runtime["leadTools"](session.id, task.id) };
    vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
    const item = (id: string, assignment: string, skillIds: string[]) => ({
      id, name: assignment, assignment, thinkingLevel: "low", skillIds,
      ownedPaths: [`${id}.txt`], dependencies: [], acceptanceCriteria: ["Confirm receipt"], expectedArtifacts: ["Receipt"],
    });
    const receipt = await invoke(lead, "delegate_worker", {
      workItems: [
        item("both", "Review both", [second.id, first.id, second.id]),
        item("one", "Review one", [first.id]),
      ],
    });
    expect(toolData(receipt)).toMatchObject({ accepted: true, assignmentIds: ["both", "one"] });
    await runtime.scope(task.id).workerJobs.drain();
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      const messages = JSON.stringify(request.messages);
      expect(messages).toContain("worker_assignment");
      expect(messages.match(/BODY_first/g)).toHaveLength(1);
      expect(messages).toContain(join(first.id, "content", "first"));
      const input = request.messages.flatMap(m => m.content).find(part => part.text?.startsWith('{"event":"worker_assignment"'));
      expect(input).toBeDefined();
      const both = JSON.parse(input!.text!).assignment === "Review both";
      expect(messages.match(/BODY_second/g) ?? []).toHaveLength(both ? 1 : 0);
      expect(messages).not.toContain("BODY_lazy");
      expect(messages).not.toContain("SUPPORT_FILE_SENTINEL");
    }
    const workers = store.executions(task.id).filter(e => e.role === "worker");
    expect(workers).toHaveLength(2);
    for (const worker of workers) {
      const expected = worker.name === "Review both" ? [first.id, second.id] : [first.id];
      expect(worker.assignment).toContain(worker.name);
      expect(JSON.parse(worker.assignment).skills.map((s: { id: string }) => s.id).sort()).toEqual(expected.sort());
      const usage = store.skillUsage(task.id).records.filter(r => r.memberId === worker.id);
      expect(usage.every(r => r.source === "delegation")).toBe(true);
      expect(usage.map(r => r.skillId).sort()).toEqual(expected);
    }
    expect(JSON.stringify([workers, store.eventList(task.id)])).not.toContain("BODY_");
  } finally { await close(); }
});

it("keeps echoed Skill text out of the TaskLead tool result and public delegation log", async () => {
  const skillBody = "PRIVATE_DELEGATED_BODY";
  const toolUseId = "toolu_delegate";
  let skillId: string;
  const { requests, root, store, runtime, factory, close } = await referenceModelFixture((response, request) => {
    const parts = request.messages.flatMap(message => message.content);
    if (parts.some(part => part.text?.startsWith('{"event":"worker_assignment"'))) {
      response.writeHead(400, { "Content-Type": "application/json" });
      response.end(JSON.stringify({
        type: "error",
        error: { type: "invalid_request_error", message: `Rejected input includes ${skillBody}` },
      }));
      return;
    }
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    if (parts.some(part => part.tool_use_id === toolUseId)) {
      response.end(anthropicTextResponse("Observed the delegation failure"));
      return;
    }
    const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
    response.end([
      event("message_start", { message: { id: "lead-message", type: "message", role: "assistant", model: "fixture", content: [], usage: { input_tokens: 1, output_tokens: 0 } } }),
      event("content_block_start", { index: 0, content_block: { type: "tool_use", id: toolUseId, name: "delegate_worker", input: {} } }),
      event("content_block_delta", { index: 0, delta: {
        type: "input_json_delta",
        partial_json: JSON.stringify({ name: "Worker", assignment: "Review", thinkingLevel: "low", skillIds: [skillId] }),
      } }),
      event("content_block_stop", { index: 0 }),
      event("message_delta", { delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 1 } }),
      event("message_stop", {}),
    ].join(""));
  });
  try {
    const skill = await factory.resources.importSkill({ files: [{
      path: "private-skill/SKILL.md",
      data: text("SKILL.md", `---\nname: private-skill\ndescription: Instructions for review\n---\n\n${skillBody}\n`).data,
    }] });
    skillId = skill.id;
    await factory.resources.setRoleSkill("worker", skillId, true, skill.selectionVersion);
    const task = store.insertTask(taskFixture(store, { status: "running", worktree: root }));
    const session = store.createSession(task.title, task.id);
    vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
    await runtime.send(session.id, "Delegate the review");
    await waitFor(() => store.messages(session.id).some(message => message.role === "assistant"));
    await runtime.scope(task.id).workerJobs.drain();

    expect(requests).toHaveLength(3);
    const parts = requests.flatMap(request => request.messages.flatMap(message => message.content));
    const workerInput = parts.find(part => part.text?.startsWith('{"event":"worker_assignment"'));
    expect(workerInput?.text).toContain(skillBody);
    const worker = store.executions(task.id).find(execution => execution.role === "worker")!;
    expect(worker.status).toBe("failed");
    expect(store.skillUsage(task.id).records).toEqual([
      expect.objectContaining({ skillId, source: "delegation", memberId: worker.id }),
    ]);
    const toolResult = parts.find(part => part.type === "tool_result" && part.tool_use_id === toolUseId);
    expect(toolResult?.is_error).not.toBe(true);
    expect(JSON.stringify(toolResult)).toContain("assignmentIds");
    expect(JSON.stringify(toolResult)).not.toContain(skillBody);
    const lead = { name: "Lead", role: "taskLead" as const, taskId: task.id, cwd: root,
      sessionId: session.id, tools: runtime["leadTools"](session.id, task.id) };
    const scope = toolData(await invoke(lead, "read_scope", {}));
    expect(scope).toMatchObject({ workItems: [
      { workerId: worker.id, status: "failed", reason: `Worker ${worker.id} 模型调用失败` },
    ] });
    expect(JSON.stringify(scope)).not.toContain(skillBody);
    expect(JSON.stringify(store.eventList(task.id))).not.toContain(skillBody);
    expect(worker.assignment).not.toContain(skillBody);
  } finally { await close(); }
});

it("validates references before recording and delivers multiple skills with attachments", async () => {
  const f = await fixture();
  try {
    const session = f.store.sessions()[0]!;
    await writeFile(join(f.config.project, "note.txt"), "workspace file");
    await symlink(join(f.config.dataDir, "outside"), join(f.config.project, "escape"));
    const skills = await Promise.all(["first", "second"].map((name) =>
      f.runtime.factory.resources.createSkill({ name, description: `${name} skill` })));
    for (const skill of skills) await f.runtime.factory.resources.setRoleSkill("main", skill.id, true, skill.selectionVersion);
    const content = "查看 @note.txt $first $second";
    const file = { kind: "file", start: 3, end: 12, path: "note.txt", workspace: f.config.project };
    const refs = [file, ...skills.map((skill) => {
      const start = content.indexOf(`$${skill.name}`);
      return { kind: "skill", start, end: start + skill.name.length + 1, id: skill.id, name: skill.name };
    })];
    const url = `/api/projects/P-000000000001/sessions/${session.id}/messages`;
    const invalid = await f.request("POST", url, { content, references: [{ ...file, workspace: f.config.dataDir }], attachments: [text("draft.txt", "x")] });
    expect(invalid.statusCode).toBe(400);
    expect(f.store.messages(session.id)).toEqual([]);
    await expect(readdir(join(f.config.dataDir, "attachments"))).rejects.toMatchObject({ code: "ENOENT" });
    const response = await f.request("POST", url, { content, references: refs, attachments: [text("draft.txt", "x")] });
    expect(response.statusCode).toBe(202);
    await waitFor(() => f.controlled.runs.length === 1);
    expect(f.controlled.runs[0]!.text).toContain(join(f.config.project, "note.txt"));
    expect(f.controlled.runs[0]!.text).toContain("first skill");
    expect(f.controlled.runs[0]!.text).toContain("second skill");
    expect(f.controlled.runs[0]!.text).toContain("draft.txt");
    expect(f.store.messages(session.id)[0]!.content).toBe(content);
    const staleContent = "$first";
    const selection = (await f.runtime.factory.resources.list()).skills.find((item) => item.id === skills[0]!.id)!;
    await waitFor(() => f.store.executions().every((item) => item.status !== "running"));
    await f.runtime.factory.resources.setRoleSkill("main", skills[0]!.id, false, selection.selectionVersion);
    const stale = await f.request("POST", url, { content: staleContent, references: [
      { kind: "skill", start: 0, end: staleContent.length, id: skills[0]!.id, name: "first" },
    ] });
    expect(stale.statusCode).toBe(400);
    const outsideContent = "@../outside";
    const outside = await f.request("POST", url, { content: outsideContent, references: [
      { kind: "file", start: 0, end: outsideContent.length, path: "../outside", workspace: f.config.project },
    ] });
    expect(outside.statusCode).toBe(400);
    expect(f.store.messages(session.id).filter((item) => item.role === "user")).toHaveLength(1);
  } finally { await f.close(); }
});

it.each(["main", "taskLead"] as const)("delivers references during an active %s conversation", async (role) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const f = await fixture(async (_input, value) => { if (value === "hold") await gate; return "ok"; });
  try {
    const task = role === "taskLead" ? f.store.insertTask(taskFixture(f.store, { worktree: f.config.project })) : null;
    const session = task ? f.store.createSession(task.title, task.id) : f.store.sessions()[0]!;
    const skill = await f.runtime.factory.resources.createSkill({ name: "queued-skill", description: "queued skill instructions" });
    await f.runtime.factory.resources.setRoleSkill(role, skill.id, true, skill.selectionVersion);
    await writeFile(join(f.config.project, "queued.txt"), "data");
    await f.runtime.send(session.id, "hold");
    await waitFor(() => f.controlled.runs.length === 1);
    const content = "@queued.txt $queued-skill";
    const response = await f.request("POST", `/api/projects/P-000000000001/sessions/${session.id}/messages`, {
      content, attachments: [text("queued-attachment.txt", "data")], references: [
        { kind: "file", start: 0, end: 11, path: "queued.txt", workspace: f.config.project },
        { kind: "skill", start: 12, end: content.length, id: skill.id, name: skill.name },
      ],
    });
    expect(response.statusCode).toBe(202);
    release();
    await waitFor(() => f.controlled.runs.length === 2);
    expect(f.controlled.runs[1]!.input.sessionId).toBe(session.id);
    expect(f.controlled.runs[1]!.text).toContain("queued skill instructions");
    expect(f.controlled.runs[1]!.text).toContain("queued-attachment.txt");
    expect(f.controlled.runs[1]!.text).toContain(join(f.config.project, "queued.txt"));
  } finally { release(); await f.close(); }
});

it("keeps a reference-bearing confirmation as dialogue", async () => {
  const f = await fixture();
  try {
    const session = f.store.sessions()[0]!;
    f.runtime.proposal(session.id, { title: "Goal", goal: "Build it", criteria: ["Works"] });
    const proposalId = f.store.session(session.id).pendingProposal!.id;
    await writeFile(join(f.config.project, "note.txt"), "detail");
    const content = "确认并执行 @note.txt";
    const response = await f.request("POST", `/api/projects/P-000000000001/sessions/${session.id}/messages`, { content, references: [
      { kind: "file", start: 6, end: content.length, path: "note.txt", workspace: f.config.project },
    ] });
    expect(response.statusCode).toBe(202);
    expect(f.store.session(session.id).pendingProposal?.id).toBe(proposalId);
    expect(f.store.listTasks()).toHaveLength(0);
    await waitFor(() => f.controlled.runs.some((run) => run.text.includes("note.txt")));
  } finally { await f.close(); }
});

it("rejects a workspace switch while a TaskLead still uses the previous directory", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const f = await fixture(async (_input, value) => { if (value === "hold") await gate; return "ok"; });
  try {
    await exec("git", ["init", f.config.project]);
    await writeFile(join(f.config.project, "old.txt"), "old");
    const task = f.store.insertTask(taskFixture(f.store));
    const session = f.store.createSession(task.title, task.id);
    await f.runtime.send(session.id, "hold");
    await waitFor(() => f.controlled.runs.length === 1);
    const next = await tempDir();
    await exec("git", ["init", next]);
    await writeFile(join(next, "old.txt"), "new");
    f.store.patchTask(task.id, { worktree: next });
    const candidates = await f.runtime.chatCandidates(session.id, "file", "old");
    expect(candidates).toMatchObject([{ path: "old.txt", workspace: f.config.project }]);
    const content = "@old.txt";
    const rejected = await f.request("POST", `/api/projects/P-000000000001/sessions/${session.id}/messages`, { content, references: [
      { kind: "file", start: 0, end: content.length, path: "old.txt", workspace: f.config.project },
    ] });
    expect(rejected.statusCode).toBe(400);
    expect(f.store.messages(session.id).filter((item) => item.role === "user")).toHaveLength(1);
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
      `/api/projects/P-000000000001/sessions/${session.id}/messages`,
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
    const url = `/api/projects/P-000000000001/sessions/${session.id}/attachments/${files[2].id}`;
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
          `/api/projects/P-000000000001/sessions/${other.id}/attachments/${files[0].id}`,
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
      (await f.request("GET", `/api/projects/P-000000000001/sessions/${other.id}/messages`)).json(),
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
      `/api/projects/P-000000000001/sessions/${session.id}/messages`,
      { attachments: [image] },
    );
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toContain("不支持图片");
    expect(
      (
        await f.request("POST", `/api/projects/P-000000000001/sessions/${session.id}/messages`, {
          attachments: [text("bad.ts", "\0binary")],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await f.request("POST", `/api/projects/P-000000000001/sessions/${session.id}/messages`, {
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
    const settings = await f.request("GET", "/api/projects/P-000000000001/main/settings");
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
    await f.request("POST", `/api/projects/P-000000000001/sessions/${a.id}/messages`, { content: "ask" });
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
        await f.request("POST", `/api/projects/P-000000000001/sessions/${b.id}/answers`, {
          questionId: question.id,
          optionIds: ["focus"],
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await f.request("POST", `/api/projects/P-000000000001/sessions/${a.id}/answers`, {
          questionId: question.id,
          optionIds: ["missing"],
        })
      ).json().code,
    ).toBe("INVALID_OPTION");
    expect(
      (
        await f.request("POST", `/api/projects/P-000000000001/sessions/${a.id}/answers`, {
          questionId: question.id,
        })
      ).json().code,
    ).toBe("EMPTY_ANSWER");
    expect(
      (
        await f.request("POST", `/api/projects/P-000000000001/sessions/${a.id}/answers`, {
          questionId: question.id,
          optionIds: ["focus", "style"],
        })
      ).statusCode,
    ).toBe(400);
    const accepted = await f.request(
      "POST",
      `/api/projects/P-000000000001/sessions/${a.id}/answers`,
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
        await f.request("POST", `/api/projects/P-000000000001/sessions/${a.id}/answers`, {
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
    await f.request("POST", `/api/projects/P-000000000001/sessions/${a.id}/messages`, { content: "ask" });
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
      `/api/projects/P-000000000001/sessions/${a.id}/answers`,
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
      `/api/projects/P-000000000001/sessions/${session.id}/messages`,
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
      `/api/projects/P-000000000001/sessions/${session.id}/messages`,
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
      (await f.request("GET", "/api/projects/P-000000000001/main/settings")).json().thinkingLevel,
    ).toBe("low");
    expect(f.controlled.inputs).toHaveLength(0);
    await f.request("POST", `/api/projects/P-000000000001/sessions/${a.id}/messages`, {
      content: "hold",
    });
    await waitFor(() => f.controlled.runs.length === 1);
    await f.request("POST", `/api/projects/P-000000000001/sessions/${a.id}/messages`, {
      attachments: [image],
    });
    const before = await readFile(f.config.settingsFile, "utf8");
    expect(
      (await f.request("POST", "/api/projects/P-000000000001/main/settings", { thinkingLevel: "max" }))
        .statusCode,
    ).toBe(400);
    expect(await readFile(f.config.settingsFile, "utf8")).toBe(before);
    expect(
      (await f.request("POST", "/api/projects/P-000000000001/main/settings", { thinkingLevel: "high" }))
        .statusCode,
    ).toBe(200);
    await f.request("POST", `/api/projects/P-000000000001/sessions/${b.id}/messages`, {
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
    await f.request("POST", `/api/projects/P-000000000001/sessions/${a.id}/messages`, {
      content: "next",
    });
    await waitFor(() => f.controlled.runs.some((run) => run.text === "next"));
    expect(
      f.controlled.runs.find((run) => run.text === "next")?.thinkingLevel,
    ).toBe("high");
    const settings = await loadSettings(f.config);
    expect(settings.roles.main.thinkingLevel).toBe("high");
    expect(settings.roles.taskLead.thinkingLevel).toBe("high");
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
      const response = await f.request("POST", "/api/projects/P-000000000001/main/settings", {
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
  }, await gitProject());
  try {
    vi.spyOn(f.runtime.engineering, "requirePlan").mockResolvedValue();
    vi.spyOn(f.runtime.engineering, "prepareWorkspace").mockResolvedValue({
      workspace: { worktree: f.config.project, baseSha: "base", baseBranch: "main" },
    });
    vi.spyOn(f.runtime.engineering, "prepare").mockImplementation(
      async (task) =>
        f.store.patchTask(task.id, {
          changeRoot: join(f.config.project, "change"),
        }),
    );
    const a = f.store.sessions()[0]!,
      b = f.store.createSession("B");
    const sent = await f.request("POST", `/api/projects/P-000000000001/sessions/${a.id}/messages`, {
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
    await reviewedProposalFixture(f.runtime, a.id, goal);
    const proposal = f.store.session(a.id).pendingProposal!;
    expect(proposal.attachments?.[0]?.name).toBe("reference.ts");
    await f.request("POST", `/api/projects/P-000000000001/sessions/${a.id}/messages`, {
      content: "确认",
      attachments: [text("new.md", "new material")],
    });
    await waitFor(() =>
      f.controlled.runs.some((run) => run.text.includes("new.md")),
    );
    expect(f.store.listTasks()).toHaveLength(0);
    const original = join(f.config.dataDir, "attachments", file.id);
    await rename(original, original + ".moved");
    await expect(f.runtime.confirm(a.id, proposal.id)).rejects.toMatchObject({
      code: "ATTACHMENT_UNAVAILABLE", message: file.name,
    });
    expect(f.store.session(a.id).pendingProposal?.id).toBe(proposal.id);
    await rename(original + ".moved", original);
    await f.runtime.confirm(a.id, proposal.id);
    await waitFor(() => seen.length === 2);
    expect(seen).toEqual(["original reference", "original reference"]);
    expect(f.store.listTasks()[0]?.attachmentIds).toEqual([file.id]);
  } finally {
    await f.close();
  }
});

it("scopes Main previews and their questions to the originating message and session", async () => {
  const variants = [
    {
      id: "a",
      label: "侧栏",
      format: "svg" as const,
      content: '<svg xmlns="http://www.w3.org/2000/svg"><text>unique visual body A</text></svg>',
    },
    {
      id: "b",
      label: "页面",
      format: "svg" as const,
      content: '<svg xmlns="http://www.w3.org/2000/svg"><text>unique visual body B</text></svg>',
    },
  ];
  const options = variants.map(({ id, label }) => ({ id, label }));
  const input = { title: "详情", variants };
  let messageId = "",
    questionId = "",
    answerFact = "";
  let revise!: () => Promise<unknown>;
  const f = await fixture(async (actor, prompt, signal) => {
    if (prompt.includes("question_answer")) {
      answerFact = prompt;
      return "收到";
    }
    const result = await invoke(actor, "publish_preview", input, signal);
    messageId = JSON.parse(
      String((result.content[0] as { text: string }).text),
    ).messageId;
    revise = () =>
      invoke(actor, "publish_preview", {
        ...input,
        messageId,
        variants: [
          { ...variants[0]!, content: '<svg xmlns="http://www.w3.org/2000/svg"><text>revised visual body A</text></svg>' },
          variants[1]!,
        ],
      });
    await invoke(
      actor,
      "publish_preview",
      { ...input, title: "另一张" },
      signal,
    );
    await invoke(
      actor,
      "ask_user",
      {
        previewMessageId: messageId,
        kind: "single",
        question: "哪个？",
        options,
      },
      signal,
    );
    return "";
  });
  try {
    const a = f.store.createSession("A"),
      b = f.store.createSession("B");
    await f.runtime.send(a.id, "讨论");
    await waitFor(() => !!f.store.session(a.id).pendingQuestionId);
    questionId = f.store.session(a.id).pendingQuestionId!;
    const path = (session: string) =>
      `/api/projects/P-000000000001/sessions/${session}/previews/${messageId}`;
    expect((await f.request("GET", path(a.id))).json().variants).toEqual(
      variants,
    );
    expect((await f.request("GET", path(b.id))).statusCode).toBe(404);
    expect(
      (
        await f.app.inject({
          url: path(a.id),
          headers: { ...headers, origin: "https://other.invalid" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await f.app.inject({
          url: path(a.id),
          headers: { host: "other.invalid" },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await f.request("GET", path(a.id).replace(messageId, "invalid")))
        .statusCode,
    ).toBe(400);
    await expect(
      f.store.publishPreview(b.id, { ...input, messageId }),
    ).rejects.toThrow();
    expect(f.store.listTasks()).toHaveLength(0);
    expect(
      JSON.stringify(f.store.eventList()) +
        (await f.request("GET", `/api/projects/P-000000000001/sessions/${a.id}/messages`)).body,
    ).not.toContain("unique visual body");
    const renamed = { ...input, messageId, title: "任务详情" };
    await f.store.publishPreview(a.id, renamed);
    expect(f.store.session(a.id).pendingQuestionId).toBe(questionId);
    const changedDefault = { ...renamed, defaultVariantId: "b" };
    await f.store.publishPreview(a.id, changedDefault);
    expect(f.store.session(a.id).pendingQuestionId).toBe(questionId);
    await f.runtime.answer(a.id, {
      questionId,
      optionIds: ["b"],
      text: "确认目标并执行",
    });
    await waitFor(() => answerFact.includes(messageId));
    expect(f.store.listTasks()).toHaveLength(0);
    expect(f.store.answerForQuestion(questionId)?.content).toContain("页面");
    await expect(
      f.runtime.answer(a.id, { questionId, optionIds: ["a"], text: "" }),
    ).rejects.toThrow();
    const q = { previewMessageId: messageId, kind: "single" as const, options };
    expect(() =>
      f.store.askQuestion(
        a.id,
        "选择",
        { ...q, options: [options[0]!] },
        { type: "attention", taskId: null },
      ),
    ).toThrow();
    const textQuestion = f.store.askQuestion(a.id, "选择", q, {
      type: "attention",
      taskId: null,
    });
    await f.runtime.answer(a.id, {
      questionId: textQuestion.id,
      optionIds: [],
      text: "保留抽屉",
    });
    expect(f.store.answerForQuestion(textQuestion.id)?.content).toBe(
      "保留抽屉",
    );
    const stale = f.store.askQuestion(a.id, "再选", q, {
      type: "attention",
      taskId: null,
    });
    await f.store.publishPreview(a.id, changedDefault);
    expect(f.store.session(a.id).pendingQuestionId).toBe(stale.id);
    await revise();
    await expect(
      f.runtime.answer(a.id, {
        questionId: stale.id,
        optionIds: ["b"],
        text: "",
      }),
    ).rejects.toThrow();
    expect(
      f.store
        .messages(a.id)
        .filter((m) => m.preview)
        .map((m) => m.preview!.revision),
    ).toEqual([4, 1]);
  } finally {
    await f.close();
  }
});

it("prepares the exact historical HTML variant for adoption only when requested", async () => {
  const f=await fixture(async()=>"Ready");
  try {
    const session=f.store.createSession("Historical");
    const legacy=await f.store.publishPreview(session.id,{title:"Old",defaultVariantId:"a",variants:[
      {id:"a",label:"Default",format:"html",content:"<p>default</p>"},
      {id:"b",label:"Chosen",format:"html",content:"<p>legacy selection</p>"},
    ]});
    await f.runtime.send(session.id,"Discuss");
    await waitFor(()=>f.controlled.inputs.some(input=>input.sessionId===session.id));
    const actor=f.controlled.inputs.find(input=>input.sessionId===session.id)!;
    const args={slug:"historic-log",title:"Selected",legacy:{messageId:legacy.messageId,variantId:"b",revision:legacy.revision}};
    await expect(invoke(actor,"prepare_prototype",{...args,legacy:{...args.legacy,revision:99}})).rejects.toThrow();
    const result=await invoke(actor,"prepare_prototype",args);
    const receipt=(result.content[0] as {text:string}).text;
    expect(receipt).not.toContain("legacy selection");
    expect(await readFile(join(JSON.parse(receipt).writeDirectory,"index.html"),"utf8")).toBe("<p>legacy selection</p>");
    expect(f.store.listTasks()).toHaveLength(0);
  } finally {await f.close();}
});
