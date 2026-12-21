import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { request, type IncomingMessage } from "node:http";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import type { Question, TaskEvent } from "../src/shared/contracts.js";
import { buildServer } from "../src/server/app.js";
import { loadSettings, serviceConfig } from "../src/server/config.js";
import { prepareAttachments, saveAttachmentFiles } from "../src/server/attachments.js";
import { evidenceFingerprint } from "../src/server/delivery-evidence.js";
import { recordModelUsage } from "../src/server/model-usage.js";
import type { DeliveryVersion } from "../src/shared/delivery.js";
import { prepareServiceRoot, ProjectRegistry } from "../src/server/project-registry.js";
import { ProjectRuntimeManager } from "../src/server/project-runtime.js";
import { Runtime } from "../src/server/runtime.js";
import { Store, newId, now } from "../src/server/store.js";
import { controlledFactory, type Behavior, waitFor } from "./fakes.js";
import { gitProject, taskFixture, tempDir, testConfig } from "./helpers.js";
import { attachFixtureRuntime, buildFixtureServer, fixtureApi } from "./project-server.js";

const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
const confirmed = { confirmed: true };
const sessionPath = (id: string) => `/sessions/${id}`;
function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}
async function fixture(behavior: Behavior = async () => "reply", savedConfig?: ReturnType<typeof testConfig>) {
  const config = savedConfig ?? testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const database = join(config.dataDir, "project.sqlite");
  const store = new Store(database), controlled = controlledFactory(config, store, behavior);
  const runtime = new Runtime(config, store, controlled.factory);
  const app = await buildFixtureServer(config, store, { logger: false });
  attachFixtureRuntime(app, runtime);
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await app.close();
    await runtime.close();
    store.close();
  };
  onTestFinished(close);
  const http = (method: "GET" | "POST" | "PUT", path: string, payload?: object) => app.inject({ method, url: fixtureApi + path, headers, payload });
  return { config, store, controlled, runtime, app, database, close, http,
    main: store.sessions()[0]!.id,
    remove: (id: string) => http("POST", sessionPath(id) + "/delete", confirmed) };
}

it("requires explicit confirmation and a project Main; serializes racing deletes and keeps a deterministic neighbor", async () => {
  const f = await fixture();
  const second = f.store.createSession("Same stamp second").id;
  const third = f.store.createSession("Older third").id;
  const task = f.store.insertTask(taskFixture(f.store, { status: "completed" }));
  const taskSession = f.store.createSession("Task", task.id).id;
  f.store.raw.prepare("UPDATE sessions SET createdAt = ?, updatedAt = ? WHERE target = 'main'")
    .run("2026-12-10", "2026-12-10");
  f.store.raw.prepare("UPDATE sessions SET updatedAt = ? WHERE id = ?").run("2026-12-01", third);
  const before = f.store.lastSeq;
  for (const body of [undefined, {}, { confirmed: false }, { confirmed: "true" }, { ...confirmed, extra: true }]) {
    const result = await f.http("POST", sessionPath(f.main) + "/delete", body);
    expect(result.statusCode).toBe(400);
    expect(result.json().code).toBe("INVALID_INPUT");
  }
  expect((await f.remove(taskSession)).json().code).toBe("SESSION_DELETE_NOT_MAIN");
  expect((await f.remove("S-absent")).json().code).toBe("SESSION_NOT_FOUND");
  expect((await f.app.inject({ method: "POST", url: fixtureApi + sessionPath(f.main) + "/delete", payload: confirmed,
    headers: { ...headers, origin: "https://untrusted.example" } })).json().code).toBe("INVALID_ORIGIN");
  expect(f.store.lastSeq).toBe(before);
  expect((await f.remove(f.main)).json()).toEqual({ deletedSessionId: f.main, nextMainSessionId: second });
  // First sibling either wins or loses; its neighbor is the remaining Main.
  const competing = await Promise.all([f.remove(second), f.remove(third)]);
  expect(competing.map(result => result.statusCode).sort()).toEqual([200, 409]);
  expect(competing.find(result => result.statusCode === 409)?.json().code).toBe("SESSION_DELETE_LAST_MAIN");
  const remaining = f.store.sessions().find(session => session.target === "main")!;
  const removed = remaining.id === second ? third : second;
  expect(competing.find(result => result.statusCode === 200)?.json()).toEqual({ deletedSessionId: removed, nextMainSessionId: remaining.id });
  expect((await f.remove(removed)).json().code).toBe("SESSION_NOT_FOUND");
  expect(f.store.sessions().map(session => session.id)).toEqual([remaining.id, taskSession]);
});

it("does not disclose or delete a session from another running project", async () => {
  const root = await tempDir();
  const config = prepareServiceRoot(serviceConfig(4310, join(root, "data"), join(root, "pi")));
  const registry = new ProjectRegistry(config);
  const manager = new ProjectRuntimeManager(config, registry, (cfg, store) =>
    new Runtime(cfg, store, controlledFactory(cfg, store, async () => "Response").factory));
  const app = await buildServer(config, manager, { logger: false, onClose: async () => registry.close() });
  onTestFinished(() => app.close());
  const a = await manager.add(await gitProject()), b = await manager.add(await gitProject());
  const ar = await manager.start(a.id), br = await manager.start(b.id);
  const target = ar.store.createSession("A only");
  const seqA = ar.store.lastSeq, seqB = br.store.lastSeq;
  const foreign = await app.inject({ method: "POST", url: `/api/projects/${b.id}${sessionPath(target.id)}/delete`, headers, payload: confirmed });
  expect(foreign.statusCode).toBe(404);
  expect(foreign.json().code).toBe("SESSION_NOT_FOUND");
  expect(ar.store.session(target.id)).toEqual(target);
  expect(ar.store.lastSeq).toBe(seqA);
  expect(br.store.lastSeq).toBe(seqB);
}, 20_000);

it("rechecks input preparation and a running reply, then lets an idle actor be disposed", async () => {
  const resolving = gate(), resolveModel = gate(), began = gate(), reply = gate();
  const f = await fixture(async () => { began.release(); await reply.promise; return "response"; });
  f.store.createSession("Other Main");
  const original = f.controlled.factory.resolveModel.bind(f.controlled.factory);
  vi.spyOn(f.controlled.factory, "resolveModel").mockImplementationOnce(async (...args) => {
    resolving.release(); await resolveModel.promise; return original(...args);
  });
  const sent = f.http("POST", sessionPath(f.main) + "/messages", { content: "Accepted input" });
  try {
    await resolving.promise;
    expect(f.store.messages(f.main)).toEqual([]);
    expect((await f.remove(f.main)).json().code).toBe("SESSION_DELETE_BUSY");
    resolveModel.release();
    expect((await sent).statusCode).toBe(202);
    await began.promise;
    expect(f.store.messages(f.main).at(-1)?.role).toBe("user");
    expect((await f.remove(f.main)).json().code).toBe("SESSION_DELETE_BUSY");
    const actor = f.runtime.mainLayer.agents.get(f.main)?.actor;
    expect(actor).toBeDefined();
    const dispose = vi.spyOn(actor!, "dispose");
    reply.release();
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(f.main));
    expect((await f.remove(f.main)).statusCode).toBe(200);
    expect(dispose).toHaveBeenCalledOnce();
    expect(f.runtime.mainLayer.agents.has(f.main)).toBe(false);
    expect((await f.http("POST", sessionPath(f.main) + "/messages", { content: "Cannot revive" })).json().code).toBe("SESSION_NOT_FOUND");
  } finally { resolveModel.release(); reply.release(); await sent; }
});

const choices = [{ id: "a", label: "Option A" }, { id: "b", label: "Option B" }];
const ordinaryQuestions: Question[] = [
  { kind: "text" }, { kind: "single", options: choices }, { kind: "multi", options: choices },
];

it.each(ordinaryQuestions.flatMap(question => [false, true].map(reopen => ({ ...question, reopen }))))(
  "deletes an idle Main with an unanswered $kind question (reopen=$reopen) without answering or starting the model",
  async ({ reopen, ...question }) => {
    const initial = await fixture();
    const target = initial.main;
    const other = initial.store.createSession("Other Main").id;
    initial.store.askQuestion(target, "Replaced confirmation", { kind: "confirm", options: choices }, { type: "attention", taskId: null });
    const current = initial.store.askQuestion(target, "Unanswered ordinary question", question, { type: "attention", taskId: null });
    const survivor = initial.store.askQuestion(other, "Independent question", { kind: "text" }, { type: "attention", taskId: null });
    if (reopen) await initial.close();
    const f = reopen ? await fixture(undefined, initial.config) : initial;
    const resolveModel = vi.spyOn(f.controlled.factory, "resolveModel");
    const before = f.store.lastSeq;
    const centerBefore = f.store.messageCenter();
    expect(centerBefore.pending.map(item => item.id)).toEqual(expect.arrayContaining([current.id, survivor.id]));
    expect(centerBefore.history).toContainEqual(expect.objectContaining({ sessionId: target }));
    expect(f.store.session(target).pendingQuestionId).toBe(current.id);
    expect(f.store.answerForQuestion(current.id)).toBeUndefined();
    const otherMessages = f.store.messages(other);

    const deleted = await f.remove(target);
    expect(deleted.statusCode, deleted.body).toBe(200);
    expect(deleted.json()).toEqual({ deletedSessionId: target, nextMainSessionId: other });
    expect(resolveModel).not.toHaveBeenCalled();
    expect(f.controlled.runs).toHaveLength(0);
    expect(f.store.lastSeq).toBe(before + 1);
    expect(f.store.answerForQuestion(current.id)).toBeUndefined();
    expect((await f.http("GET", sessionPath(target) + "/messages")).json().code).toBe("SESSION_NOT_FOUND");
    expect((await f.http("GET", "/message-center")).json()).toEqual({
      pending: centerBefore.pending.filter(item => item.sessionId === other), history: [], nextCursor: null,
    });
    expect(f.store.session(other).pendingQuestionId).toBe(survivor.id);
    expect(f.store.messages(other)).toEqual(otherMessages);
  },
);

const protectedQuestions: Question[] = [
  { kind: "confirm", options: choices }, { kind: "action", options: choices }, { kind: "text", purpose: "task-scope" },
];
it.each(protectedQuestions)("keeps the pending $kind question (purpose=$purpose) when deletion is refused", async question => {
  const f = await fixture();
  f.store.createSession("Other Main");
  const current = f.store.askQuestion(f.main, "Decision required", question, { type: "attention", taskId: null });
  const before = f.store.lastSeq, center = f.store.messageCenter(), messages = f.store.messages(f.main);
  expect(center.pending).toContainEqual(expect.objectContaining({ id: current.id }));
  expect((await f.remove(f.main)).json().code).toBe("SESSION_DELETE_PENDING_ACTION");
  expect(f.store.lastSeq).toBe(before);
  expect(f.store.session(f.main).pendingQuestionId).toBe(current.id);
  expect(f.store.messages(f.main)).toEqual(messages);
  expect(f.store.messageCenter()).toEqual(center);
});

it("rechecks the current ordinary question's in-flight answer; older and answered cards do not block deletion", async () => {
  const f = await fixture();
  f.store.createSession("Other Main");
  const old = f.store.askQuestion(f.main, "Old question", { kind: "confirm", options: choices }, { type: "attention", taskId: null });
  const latest = f.store.askQuestion(f.main, "Current question", { kind: "text" }, { type: "attention", taskId: null });
  expect(f.store.pendingMainActions()).toEqual([expect.objectContaining({ id: latest.id })]);
  const checking = gate(), ready = gate();
  const original = f.controlled.factory.resolveModel.bind(f.controlled.factory);
  vi.spyOn(f.controlled.factory, "resolveModel").mockImplementationOnce(async (...args) => {
    checking.release(); await ready.promise; return original(...args);
  });
  const answersPath = sessionPath(f.main) + "/answers";
  const pending = f.http("POST", answersPath, { questionId: latest.id, text: "answer" });
  try {
    await checking.promise;
    expect((await f.remove(f.main)).json().code).toBe("SESSION_DELETE_BUSY");
    expect((await f.http("POST", answersPath, { questionId: old.id, text: "stale" })).json().code).toBe("QUESTION_NOT_OPEN");
    ready.release();
    expect((await pending).statusCode).toBe(202);
    await waitFor(() => !f.runtime.snapshot().busySessionIds.includes(f.main));
    expect(f.store.pendingMainActions()).toEqual([]);
    expect((await f.remove(f.main)).statusCode).toBe(200);
    expect((await f.http("POST", answersPath, { questionId: latest.id, text: "stale" })).json().code).toBe("SESSION_NOT_FOUND");
  } finally { ready.release(); await pending; }
});

it("protects the live proposal, including the in-flight confirmation after invalidation, but not stale cards", async () => {
  const f = await fixture();
  f.store.createSession("Other Main");
  const scope = f.store.askQuestion(f.main, "Scope", { kind: "text", purpose: "task-scope" }, { type: "attention", taskId: null });
  f.store.answerQuestion(f.main, scope.id, "按此范围拟提案");
  const proposal = { id: newId("P"), title: "Proposal", goal: "Requested change", criteria: ["Works"],
    review: { scopeId: scope.id, changeName: "reviewed-change", files: [] } };
  f.store.publishProposal(f.main, "Review this", proposal);
  expect((await f.remove(f.main)).json().code).toBe("SESSION_DELETE_PENDING_ACTION");
  const received = gate(), ready = gate();
  const original = f.controlled.factory.resolveModel.bind(f.controlled.factory);
  vi.spyOn(f.controlled.factory, "resolveModel").mockImplementation(async (...args) => {
    received.release(); await ready.promise; return original(...args);
  });
  const confirm = (id: string) => f.http("POST", sessionPath(f.main) + "/confirm", { proposalId: id, action: "confirm" });
  const pending = confirm(proposal.id);
  try {
    await Promise.race([received.promise, pending.then(res => { throw new Error(`Did not reach model selection: ${res.body}`); })]);
    f.store.patchSession(f.main, { pendingProposal: null });
    expect(f.store.pendingMainActions()).toEqual([]);
    expect((await f.remove(f.main)).json().code).toBe("SESSION_DELETE_BUSY");
    ready.release();
    expect((await pending).statusCode).toBe(409);
    expect((await f.remove(f.main)).statusCode).toBe(200);
    expect((await confirm(proposal.id)).json().code).toBe("SESSION_NOT_FOUND");
  } finally { ready.release(); await pending; }
});

it("protects actionable memory, a valid goal change, and the origin of recoverable incomplete tasks", async () => {
  const f = await fixture();
  const other = f.store.createSession("Other Main").id;
  const entry = f.runtime.memory.create({ role: "main", scope: "project", type: "fact", title: "Selected fact", content: "Independent memory" });
  const memoryProposal = f.runtime.memory.propose(f.main, "delete", entry, null, new Date(Date.now() + 60_000).toISOString());
  expect((await f.remove(f.main)).json().code).toBe("SESSION_DELETE_PENDING_ACTION");
  const decision = `${sessionPath(f.main)}/memory-proposals/${memoryProposal.id}/decision`;
  expect((await f.http("POST", decision, { accept: false })).statusCode).toBe(200);
  f.runtime.memory.propose(f.main, "delete", entry, null, new Date(Date.now() + 60_000).toISOString());
  f.runtime.memory.update(entry.id, { expectedVersion: entry.version, title: "Edited fact", content: "Memory still independent", type: "fact" });
  const expiresSoon = f.runtime.memory.propose(f.main, "create", null,
    { role: "main", scope: "project", type: "fact", title: "Expires", content: "Expired proposal" }, new Date(Date.now() + 30_000).toISOString());
  // SQLite compares the proposal's expiry to new Date(), while HTTP I/O
  // should continue to use real timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse(expiresSoon.expiresAt) + 100);
  try {
    const task = f.store.insertTask(taskFixture(f.store, { originMainSessionId: other, status: "paused" }));
    const card = { id: newId("P"), title: "Updated goal", goal: "Revise the goal", criteria: ["Works"], taskId: task.id, baseRevision: 1 };
    f.store.publishProposal(f.main, "Fresh goal", card);
    for (const ordinary of ordinaryQuestions) {
      const question = f.store.askQuestion(f.main, "Ordinary alongside a goal change", ordinary, { type: "attention", taskId: null });
      const center = f.store.messageCenter(), messages = f.store.messages(f.main);
      expect(center.pending).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: question.id }), expect.objectContaining({ kind: "goal", sessionId: f.main }),
      ]));
      const before = f.store.lastSeq;
      expect((await f.remove(f.main)).json().code).toBe("SESSION_DELETE_PENDING_ACTION");
      expect(f.store.lastSeq).toBe(before);
      expect(f.store.session(f.main).pendingQuestionId).toBe(question.id);
      expect(f.store.messages(f.main)).toEqual(messages);
      expect(f.store.messageCenter()).toEqual(center);
    }
    f.store.patchTask(task.id, { goalRevision: 2 });
    const origins = ["queued", "running", "paused", "failed"] as const;
    for (const status of origins) {
      const dependency = f.store.insertTask(taskFixture(f.store, { originMainSessionId: f.main, status }));
      expect((await f.remove(f.main)).json().code).toBe("SESSION_DELETE_TASK_DEPENDENCY");
      f.store.setTaskDeleted(dependency.id, now());
      expect((await f.remove(f.main)).json().code).toBe("SESSION_DELETE_TASK_DEPENDENCY");
      expect((await f.http("POST", `/tasks/${dependency.id}/restore`)).statusCode).toBe(200);
      expect(f.store.task(dependency.id)).toMatchObject({ originMainSessionId: f.main, status, deletedAt: null });
      f.store.setTaskDeleted(dependency.id, now());
      f.store.purgeTaskRecords(dependency.id);
    }
    expect((await f.remove(f.main)).statusCode).toBe(200);
    expect((await f.http("POST", decision, { accept: true })).json().code).toBe("SESSION_NOT_FOUND");
    expect(f.runtime.memory.pendingProposals(f.main)).toEqual([]);
    expect(() => f.runtime.memory.proposal(expiresSoon.id)).toThrow();
    expect(f.runtime.memory.get(entry.id).title).toBe("Edited fact");
  } finally { vi.useRealTimers(); }
});

it("emits only the deletion projection on live SSE and no removed history on reconnect or reopen", async () => {
  const f = await fixture();
  const other = f.store.createSession("Other Main");
  const secret = "private-deletion-sentinel";
  const message = f.store.message(f.main, "assistant", secret, { type: "attention" });
  const survivor = f.store.message(other.id, "assistant", "surviving-replay-sentinel", { type: "attention" });
  const preview = await f.store.publishPreview(f.main, { title: secret, variants: [{ id: "one", label: "One", format: "html", content: `<p>${secret}</p>` }] });
  const eventData = () => ({ message: { ...message, content: secret } });
  f.store.event({ kind: "message", summary: secret, data: eventData() });
  f.store.event({ kind: "message", summary: secret, data: { message: { id: message.id, content: secret } } });
  const before = f.store.lastSeq;
  expect((await f.http("GET", "/message-center")).json().history.map((item: { id: string }) => item.id)).toContain(message.id);
  const address = await f.app.listen({ port: 0, host: "127.0.0.1" });
  async function capture(after: number, during?: () => Promise<unknown>) {
    const req = request(address + fixtureApi + `/events?after=${after}`, { headers, signal: AbortSignal.timeout(3_000) });
    const data: string[] = [], changes: TaskEvent[] = [];
    let stream: IncomingMessage | undefined;
    try {
      const connected = once(req, "response");
      req.end();
      [stream] = await connected as [IncomingMessage];
      expect(stream.statusCode).toBe(200);
      await during?.();
      for await (const line of createInterface({ input: stream })) {
        if (!line.startsWith("data: ")) continue;
        data.push(line);
        const event = JSON.parse(line.slice(6)) as TaskEvent;
        if (event.seq) changes.push(event);
        if (event.data?.sessionDeleted) break;
      }
      return { data: data.join("\n"), changes };
    } finally { stream?.destroy(); req.destroy(); }
  }
  const live = await capture(before, async () => expect((await f.remove(f.main)).statusCode).toBe(200));
  expect(live.changes).toEqual([expect.objectContaining({ seq: before + 1, sessionId: null, taskId: null,
    data: { sessionDeleted: { deletedSessionId: f.main, nextMainSessionId: other.id } } })]);
  const reconnect = await capture(0);
  expect(reconnect.data).not.toContain(secret);
  expect(reconnect.data).toContain(survivor.content);
  expect(reconnect.data).toContain(JSON.stringify(live.changes[0]));
  expect((await f.http("GET", "/message-center")).json().history.map((item: { id: string }) => item.id)).toEqual([survivor.id]);
  expect(() => f.store.message(f.main, "assistant", "late assistant")).toThrow(expect.objectContaining({ code: "SESSION_NOT_FOUND" }));
  expect(() => f.store.event({ kind: "message", summary: "late replay", data: eventData() })).toThrow(expect.objectContaining({ code: "SESSION_NOT_FOUND" }));
  expect(() => f.store.event({ kind: "message", summary: "late replay", data: { message: { id: message.id, content: secret } } })).toThrow(expect.objectContaining({ code: "SESSION_NOT_FOUND" }));
  f.store.replyActivity({ id: "late", sessionId: f.main, status: "running", thinkingLevel: null, events: [], message });
  f.store.delta({ sessionId: f.main, actorId: "late", text: "late stream" });
  expect(f.store.currentReplyActivities()).toEqual([]);
  expect(f.store.currentChatText(f.main)).toBeUndefined();
  expect(f.store.lastSeq).toBe(before + 1);
  for (const path of ["/messages", `/previews/${preview.messageId}`, "/memory", "/memory-proposals", "/candidates?kind=file&q=x", "/proposals/P-abc/change", "/proposals/P-abc/file?path=proposal.md"]) {
    const missing = await f.http("GET", sessionPath(f.main) + path);
    expect(missing.statusCode).toBe(404);
    expect(missing.json().code).toBe("SESSION_NOT_FOUND");
  }
  expect((await f.http("PUT", sessionPath(f.main) + "/name", { name: "Old link" })).json().code).toBe("SESSION_NOT_FOUND");
  expect((await f.http("POST", sessionPath(f.main) + "/name/suggestion")).json().code).toBe("SESSION_NOT_FOUND");
  expect((await f.http("POST", sessionPath(f.main) + "/stop")).json().code).toBe("SESSION_NOT_FOUND");
  await f.close();
  const store = new Store(f.database), runtime = new Runtime(f.config, store);
  try {
    expect(runtime.snapshot().sessions.map(session => session.id)).toEqual([other.id]);
    expect(store.messageCenter().history.map(item => item.id)).toEqual([survivor.id]);
    expect(JSON.stringify(store.eventList())).not.toContain(secret);
    expect(store.raw.prepare("SELECT 1 FROM visual_previews WHERE messageId = ?").get(preview.messageId)).toBeUndefined();
    expect(store.raw.prepare("SELECT 1 FROM messages WHERE sessionId = ?").get(f.main)).toBeUndefined();
    await expect(runtime.send(f.main, "stale input")).rejects.toMatchObject({ code: "SESSION_NOT_FOUND" });
  } finally { await runtime.close(); store.close(); }
});

it("blocks a currently submitted delivery review and keeps the task dependency if the review is moved to the bin", async () => {
  const f = await fixture();
  f.store.createSession("Other Main");
  const mergeSha = "a".repeat(40);
  const task = f.store.insertTask(taskFixture(f.store, {
    status: "running", verification: "non_application", deliveryPolicy: { evidenceRequired: true, approval: "human" },
    worktree: f.config.project, baseBranch: "main",
  }));
  const control = f.store.deliveryControlRevision(task.id);
  const prepared = f.store.savePreparedDelivery({
    taskId: task.id, sourceWorktree: f.config.project, sourceFingerprint: "test", baseBranch: "main", locator: "fixture",
    repository: { root: f.config.project, gitDir: "/tmp/fixture/.git", commonDir: "/tmp/fixture/.git", fingerprint: "test" },
    integration: { goalRevision: task.goalRevision, verifiedSha: "b".repeat(40), sourceSha: "c".repeat(40),
      candidate: { targetSha: "d".repeat(40), mergeSha } },
  }, control);
  const scope = { taskId: task.id, goalRevision: task.goalRevision, codeSha: mergeSha, phase: "candidate" as const,
    candidateId: prepared.candidateId, deliveryRevision: prepared.revision };
  const check = f.store.check({ ...scope, id: newId("check"), kind: "test", command: "test", name: "Verification",
    exitCode: 0, output: "Passed", createdAt: now() }, control);
  const evidenceId = newId("evidence");
  const review = f.store.submitDelivery(task.id, prepared.revision, control, { summary: "Awaiting review", usage: "Read evidence",
    limitations: [], unverified: [], evidence: [{ id: evidenceId, kind: "test", title: "Verification", description: "Passed",
      createdAt: check.createdAt, phase: scope.phase, check: { checkRef: check.id, command: check.command, exitCode: 0, output: check.output, truncated: false } }],
    provenance: { [evidenceId]: { scope, checkRef: check.id } },
  });
  expect(f.store.pendingMainActions()).toEqual([expect.objectContaining({ id: review.attentionMessageId })]);
  expect((await f.remove(f.main)).json().code).toBe("SESSION_DELETE_PENDING_ACTION");
  f.store.setTaskDeleted(task.id, now());
  expect(f.store.pendingMainActions()).toEqual([]);
  expect((await f.remove(f.main)).json().code).toBe("SESSION_DELETE_TASK_DEPENDENCY");
  expect(f.store.deliveryVersion(task.id, prepared.revision)).toEqual(review);
});

it("keeps completed work, accepted prototype and correctly owned shared bytes through deletion, reopen and task recycle operations", async () => {
  const f = await fixture();
  const other = f.store.createSession("Other Main");
  const files = await prepareAttachments(["shared-now.txt", "shared-before.txt", "unshared.txt"].map(name => ({
    name, mimeType: "text/plain", data: Buffer.from(name).toString("base64"),
  })));
  await saveAttachmentFiles(f.config.dataDir, files);
  const marker = "PRIVATE_ORIGIN_CHAT_SNAPSHOT";
  const message = f.store.message(f.main, "user", marker, { attachments: files });
  const [current, historical, unshared] = message.attachments;
  const task = taskFixture(f.store, { originMainSessionId: f.main, status: "completed", attachmentIds: [historical!.id] });
  const prototype = { type: "prototype" as const, title: "Accepted concept", path: `tasks/${task.id}/attachments/concept-v1/` };
  task.prototypes = [prototype];
  f.store.insertTask(task);
  f.store.patchTask(task.id, { attachmentIds: [current!.id] });
  const trashTask = f.store.insertTask(taskFixture(f.store, { originMainSessionId: f.main, status: "completed", deletedAt: now() }));
  const leaf = f.store.createSession("Task conversation", task.id);
  const taskMessage = f.store.message(leaf.id, "assistant", "Independent Task conversation", { taskId: task.id });
  f.store.message(f.main, "user", marker, { proposal: {
    id: newId("P"), title: marker, goal: marker, criteria: [marker], prototypes: [prototype],
    review: { scopeId: "msg-123", changeName: task.changeName, files: [] },
  } });
  // Seed a persisted completed delivery with actual frozen evidence bytes.
  const evidence = Buffer.from("Independent delivery evidence\n"), evidenceId = newId("evidence");
  const evidencePath = join(f.config.dataDir, "delivery-evidence", task.id, "1");
  const prototypeDir = join(f.config.dataDir, prototype.path);
  await mkdir(prototypeDir, { recursive: true });
  await mkdir(evidencePath, { recursive: true });
  await writeFile(join(prototypeDir, "index.html"), "<!DOCTYPE html><h1>Accepted concept</h1>");
  await writeFile(join(prototypeDir, "style.css"), "h1 { color: navy; }");
  await writeFile(join(evidencePath, evidenceId), evidence);
  const revision: DeliveryVersion = {
    taskId: task.id, goalRevision: task.goalRevision, revision: 1, candidateSha: "a".repeat(40),
    phase: "completed", summary: "Independent delivery", verification: "non_application", usage: "Read the evidence",
    limitations: [], unverified: [], submittedAt: now(), evidenceCount: 1,
    evidence: [{ id: evidenceId, phase: "integrated", kind: "document", title: "Evidence", description: "Frozen Task document", createdAt: now(),
      material: { name: "evidence.txt", view: "document", mimeType: "text/plain", ...evidenceFingerprint(evidence), available: true } }],
    decision: { kind: "approved", source: "policy", decidedAt: now() },
    application: { status: "applied", mergeSha: "a".repeat(40), appliedAt: now() },
    synchronization: null, blockedReason: null, invalidation: null, attentionMessageId: null, completedAt: now(),
  };
  const prepared = { sourceWorktree: task.worktree, baseBranch: task.baseBranch, integration: {
    goalRevision: task.goalRevision, candidate: { mergeSha: revision.candidateSha, targetSha: "b".repeat(40) },
  } };
  f.store.raw.prepare(`INSERT INTO task_deliveries(taskId, revision, candidateId, isCurrent, prepared, version)
    VALUES (?, 1, ?, 1, ?, ?)`).run(task.id, newId("candidate"), JSON.stringify(prepared), JSON.stringify(revision));
  const result = { summary: "Task result", checks: [], kind: "materials" as const, commitSha: revision.candidateSha,
    mergeSha: revision.candidateSha, deliveryRevision: 1, deliveredAt: now() };
  // A mixed legacy replay row can contain both a chat copy and a Task fact.
  const mixed = f.store.event({ taskId: task.id, sessionId: f.main, kind: "delivery", summary: marker,
    data: { message, result, deliveryRevision: 1 } });
  const usage = { provider: "fixture", modelId: "test", api: "anthropic-messages", baseUrl: "http://127.0.0.1" };
  recordModelUsage(f.store, { ...usage, sessionId: f.main, entryId: "entry", taskId: null, executionId: null, input: 43, output: 12, cacheRead: 0, cacheWrite: 0 });
  const projectFile = join(f.config.project, "keep.txt");
  await writeFile(projectFile, "Independent project file");
  const detailPath = `/tasks/${task.id}`;
  const deliveryPath = `${detailPath}/deliveries/1`;
  const proofPath = `${deliveryPath}/evidence/${evidenceId}`;
  const prototypePath = `/prototypes/${prototype.path.replace("/attachments/", "/")}source/index.html`;
  const getAttachment = (sessionId: string, id: string) => f.http("GET", `${sessionPath(sessionId)}/attachments/${id}`);
  expect((await f.http("GET", proofPath)).body).toBe(evidence.toString());
  expect((await f.http("GET", prototypePath)).json().text).toContain("Accepted concept");
  expect((await f.http("GET", "/tasks/trash")).json().some((item: { id: string }) => item.id === trashTask.id)).toBe(true);
  const exporting = gate(), continueExport = gate();
  const readChecklist = f.runtime.engineering.readChecklist.bind(f.runtime.engineering);
  vi.spyOn(f.runtime.engineering, "readChecklist").mockImplementationOnce(async task => {
    exporting.release(); await continueExport.promise; return readChecklist(task);
  });
  const archived = f.http("POST", "/tasks/export", { taskIds: [task.id] });
  try {
    await exporting.promise;
    expect((await f.remove(f.main)).statusCode).toBe(200);
  } finally { continueExport.release(); await archived; }
  const detail = await f.http("GET", detailPath);
  expect(detail.statusCode, detail.body).toBe(200);
  expect(detail.json()).toMatchObject({ id: task.id, originMainSessionId: f.main, status: "completed", prototypes: [prototype] });
  const retained = f.store.eventList(task.id).find(event => event.seq === mixed.seq);
  expect(retained).toMatchObject({ sessionId: null, data: { result, deliveryRevision: 1 } });
  expect(JSON.stringify(retained)).not.toContain(marker);
  expect((await f.http("GET", `${sessionPath(leaf.id)}/messages`)).json()).toContainEqual(expect.objectContaining({ id: taskMessage.id }));
  expect((await f.http("GET", proofPath)).body).toBe(evidence.toString());
  expect((await f.http("GET", `${deliveryPath}/evidence/evidence-invented`)).statusCode).toBe(404);
  expect((await f.http("GET", prototypePath)).json().text).toContain("Accepted concept");
  expect((await getAttachment(f.main, current!.id)).body).toBe(current!.name);
  expect((await getAttachment(f.main, historical!.id)).body).toBe(historical!.name);
  expect((await getAttachment(f.main, unshared!.id)).statusCode).toBe(404);
  expect((await getAttachment(other.id, current!.id)).statusCode).toBe(404);
  expect((await getAttachment(leaf.id, current!.id)).statusCode).toBe(404);
  const archive = await archived;
  expect(archive.statusCode).toBe(200);
  const entries = unzipSync(archive.rawPayload);
  expect(Buffer.from(entries[`${task.id}/attachments/${historical!.id}/${historical!.name}`]!).toString()).toBe(historical!.name);
  expect(Buffer.from(entries[`${task.id}/messages.json`]!).toString()).not.toContain(marker);
  expect(Buffer.from(entries[`${task.id}/task.json`]!).toString()).not.toContain(marker);
  expect(await readFile(projectFile, "utf8")).toBe("Independent project file");
  expect((await f.http("POST", `/tasks/${trashTask.id}/restore`)).statusCode).toBe(200);
  expect(f.store.task(trashTask.id)).toMatchObject({ status: "completed", deletedAt: null, originMainSessionId: f.main });
  await f.close();
  const store = new Store(f.database);
  try {
    expect(store.raw.pragma("foreign_key_check")).toEqual([]);
    expect(store.sessionAttachment(f.main, historical!.id)).toEqual(historical);
    expect(store.taskPrototype(prototype.path)).toEqual(prototype);
    expect(store.task(task.id).status).toBe("completed");
    expect(store.deliveryVersion(task.id, 1)).toEqual(revision);
    expect(store.raw.prepare("SELECT input, output FROM project_model_usage WHERE entryId = 'entry'").get()).toEqual({ input: 43, output: 12 });
    expect(store.raw.prepare("SELECT content, question, preview, proposal, replyActivity, createdAt FROM messages WHERE sessionId = ?").all(f.main))
      .toEqual([{ content: "", question: null, preview: null, proposal: null, replyActivity: null, createdAt: "" }]);
    store.setTaskDeleted(task.id, now());
    store.purgeTaskRecords(task.id);
    expect(store.taskPrototype(prototype.path)).toEqual(prototype);
    expect(store.reviewedChangeWasCreated(task.changeName)).toBe(true);
    expect(() => store.sessionAttachment(f.main, current!.id)).toThrow(expect.objectContaining({ code: "ATTACHMENT_NOT_FOUND" }));
  } finally { store.close(); }
});
