import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import {
  Store,
  newId,
  now,
  type ExecutionMonitorSnapshot,
} from "../src/server/store.js";
import { taskFixture, tempDir } from "./helpers.js";
import { materialPrompt } from "../src/server/attachments.js";
import type { ExecutionTeam } from "../src/shared/execution-presets.js";

it("keeps an explicit empty team distinct from legacy and rolls back a team insert failure", async () => {
  const db = join(await tempDir(), "team.sqlite");
  let store = new Store(db);
  const model = { source: "legacy" as const, provider: "fixture", modelId: "test", fingerprint: "a".repeat(64) };
  const team: ExecutionTeam = { taskLead: { model, skillIds: [] }, worker: { model, skillIds: [] } };
  try {
    const legacy = store.insertTask(taskFixture(store));
    const task = taskFixture(store);
    const sessionId = task.originMainSessionId;
    const proposal = { id: newId("P"), title: task.title, goal: task.confirmedGoal, criteria: task.criteria };
    store.patchSession(sessionId, { pendingProposal: proposal });
    const initialEvents = store.lastSeq;
    const initialMessages = store.messages(sessionId);
    store.raw.exec("CREATE TRIGGER block_team BEFORE INSERT ON task_execution_teams BEGIN SELECT RAISE(ABORT, 'team insert failed'); END");
    expect(() => store.insertConfirmedTask(task, proposal, undefined, team)).toThrow("team insert failed");
    expect(store.session(sessionId).pendingProposal).toEqual(proposal);
    expect(store.messages(sessionId)).toEqual(initialMessages);
    expect(store.listTasks()).toHaveLength(1);
    expect(store.sessions().some(session => session.taskId === task.id)).toBe(false);
    expect(store.lastSeq).toBe(initialEvents);
    store.raw.exec("DROP TRIGGER block_team");
    expect(store.insertConfirmedTask(task, proposal, undefined, team)).not.toHaveProperty("team");
    expect(store.eventList(task.id).find(event => event.data.task)?.data.task).not.toHaveProperty("team");
    store.patchTask(task.id, { title: "Revised", goalRevision: 2 });
    store.close();
    store = new Store(db);
    expect(store.taskExecutionTeam(legacy.id)).toBeUndefined();
    expect(store.taskExecutionTeam(task.id)).toEqual(team);
    expect(store.task(task.id)).toMatchObject({ title: "Revised", goalRevision: 2 });
    for (const corrupt of ["{", JSON.stringify({ ...team, worker: { ...team.worker, apiKey: "should not leak" } })]) {
      store.raw.prepare("UPDATE task_execution_teams SET team = ? WHERE taskId = ?").run(corrupt, task.id);
      expect(() => store.taskExecutionTeam(task.id)).toThrow(expect.objectContaining({ code: "TASK_EXECUTION_TEAM_CORRUPT" }));
      expect(store.task(task.id).title).toBe("Revised");
    }
    store.purgeTaskRecords(task.id);
    expect(store.taskExecutionTeam(task.id)).toBeUndefined();
  } finally { store.close(); }
});

it("preserves stored results and existing masks on replay and task reads", () => {
  const store = new Store(":memory:");
  try {
    const task = store.insertTask(taskFixture(store)), sessionId = task.originMainSessionId;
    const result = "report [REDACTED] and Main / Task / Chat";
    const stamp = now(), id = newId("W");
    const execution = { id, taskId: task.id, sessionId, role: "worker" as const, name: "worker", model: "test",
      thinkingLevel: null, status: "completed" as const, assignment: "assigned work", result, createdAt: stamp, updatedAt: stamp };
    const cursor = store.lastSeq;
    store.putExecution(execution);
    const shared = store.event({ taskId: task.id, actorId: id, kind: "agent", role: "worker", summary: "worker result", data: { result } });
    const seq = store.lastSeq;
    for (const rows of [store.eventList(undefined, cursor), store.eventList(task.id), store.taskExportEvents(task.id)]) {
      expect(rows.find(row => row.data.execution)?.data.execution).toEqual(execution);
      expect(rows.find(row => row.seq === shared.seq)).toEqual(shared);
    }
    expect(store.executions(task.id).find(row => row.id === id)).toEqual(execution);
    expect(store.raw.prepare("SELECT result FROM executions WHERE id=?").get(id)).toEqual({ result });
    expect(store.raw.prepare("SELECT json_extract(data,'$.result') AS result FROM events WHERE seq=?").get(shared.seq)).toEqual({ result });
    expect(store.lastSeq).toBe(seq);
  } finally { store.close(); }
});

it("delivers each chat chunk immediately and isolates snapshots by stream", () => {
  const store = new Store(":memory:");
  const one = store.createSession("One").id, two = store.createSession("Two").id;
  const chunk = (id: string, text: string) => store.delta({
    sessionId: id, actorId: "test-actor", segment: { id, anchorUserMessageId: "input", createdAt: now() }, text,
  });
  const live: string[] = [];
  store.onDelta(event => { if (event.sessionId === one) live.push(event.text); });
  try {
    chunk(one, "Ma");
    expect(store.currentChatText(one)?.text).toBe("Ma");
    chunk(two, "Task");
    chunk(one, "in / Chat");
    expect(live).toEqual(["Ma", "in / Chat"]);
    expect(store.currentChatText(one)?.text).toBe("Main / Chat");
    expect(store.currentChatText(two)?.text).toBe("Task");
  } finally { store.close(); }
});

it("preserves reply identity on restart, stable ties, and session ownership", async () => {
  const path = join(await tempDir(), "pidone.sqlite");
  let store = new Store(path);
  try {
    const s = store.createSession("one"), other = store.createSession("other");
    const a = store.message(s.id, "user", "A"), b = store.message(s.id, "user", "B");
    const options = { id: newId("msg"), anchorUserMessageId: a.id };
    expect(() => store.message(other.id, "assistant", "foreign", options)).toThrow();
    const reply = store.message(s.id, "assistant", "answer A", options);
    store.raw.prepare("UPDATE messages SET createdAt=? WHERE sessionId=?").run(a.createdAt, s.id);
    store.close();
    store = new Store(path);
    const rows = store.messages(s.id);
    expect(rows.map(row => row.id)).toEqual([a.id, b.id, reply.id]);
    expect(rows[2]).toMatchObject(options);
  } finally { store.close(); }
});

it("recovers only unique legacy reply anchors from the bound SDK branch, once, without events", async () => {
  const root = await tempDir(), dir = join(root, "sessions"), path = join(root, "pidone.sqlite");
  await mkdir(dir);
  const sdkFile = join(dir, "main.jsonl");
  let store = new Store(path);
  const s = store.createSession("old"), missing = store.createSession("missing");
  store.patchSession(s.id, { sdkSessionFile: sdkFile });
  store.patchSession(missing.id, { sdkSessionFile: join(dir, "missing.jsonl") });
  const a = store.message(s.id, "user", "A");
  store.message(s.id, "user", "B");
  store.message(s.id, "user", "B");
  const answer = store.message(s.id, "assistant", "answer A");
  const ambiguous = store.message(s.id, "assistant", "answer B");
  const missingAnswer = store.message(missing.id, "assistant", "old");
  const count = store.lastSeq;
  const transcript = [
    { type: "session", id: "session" },
    ...[["user","A",null], ["user","B","0"], ["assistant","answer A","0"], ["user","B","2"], ["assistant","answer B","3"]]
      .map(([role, text, parentId], i) => ({ type: "message", id: String(i), parentId, message: { role, content: [{ type: "text", text }] } })),
  ];
  await writeFile(sdkFile, transcript.map(entry => JSON.stringify(entry)).join("\n"));
  store.raw.exec("ALTER TABLE messages DROP COLUMN anchorUserMessageId");
  store.close();
  for (let i = 0; i < 2; i++) {
    store = new Store(path);
    try {
      const rows = store.messages(s.id);
      expect(rows.find(row => row.id === answer.id)?.anchorUserMessageId).toBe(a.id);
      expect(rows.find(row => row.id === ambiguous.id)?.anchorUserMessageId).toBeNull();
      expect(store.messages(missing.id)[0]).toMatchObject({ id: missingAnswer.id, anchorUserMessageId: null });
      expect(store.lastSeq).toBe(count);
    } finally { store.close(); }
  }
});

it.each([false, true])("recovers verified attachment input on upgrade (anchor column already present: %s)", async existingColumn => {
  const root = await tempDir(), path = join(root, "pidone.sqlite"), file = join(root, "sessions", "history.jsonl");
  await mkdir(join(root, "sessions"));
  let store = new Store(path);
  const s = store.createSession("attachment history");
  store.patchSession(s.id, { sdkSessionFile: file });
  const records = [];
  for (const name of ["verified", "verified-image", "wrong-session", "wrong-message", "wrong-attachment", "ambiguous-response", "literal-copy"]) {
    const image = name === "verified-image";
    const input = store.message(s.id, "user", "same text", {
      attachments: [{ id: newId("A"), name: image ? "sample.png" : "file.txt", mimeType: image ? "image/png" : "text/plain", size: 4 }],
    });
    store.message(s.id, "user", "later question");
    const reply = store.message(s.id, "assistant", "answer-" + name);
    let prompt = materialPrompt(root, input.content, input.attachments);
    if (image) prompt = `用户消息：\n${prompt}\n\n用户选择的参考资料：\nexample`;
    if (name === "wrong-session") prompt = prompt.replace(s.id, "foreign-session");
    if (name === "wrong-message") prompt = prompt.replace(input.id, "other-message");
    if (name === "wrong-attachment") prompt = prompt.replace(input.attachments[0]!.id, "other-attachment");
    if (name === "ambiguous-response") store.message(s.id, "assistant", reply.content);
    if (name === "literal-copy") store.message(s.id, "user", prompt);
    records.push({ input, reply, prompt, image });
  }
  const entries = records.flatMap(({ prompt, reply, image }) => [
    { role: "user", content: [{ type: "text", text: prompt }, ...(image ? [{ type: "image", mimeType: "image/png", data: "AAAA" }] : [])] },
    { role: "assistant", content: [{ type: "text", text: reply.content }] },
  ]).map((message, i) => ({ type: "message", id: String(i), parentId: i ? String(i - 1) : null, message }));
  await writeFile(file, [{ type: "session", id: "sdk" }, ...entries].map(x => JSON.stringify(x)).join("\n"));
  const seq = store.lastSeq;
  if (!existingColumn) store.raw.exec("ALTER TABLE messages DROP COLUMN anchorUserMessageId");
  store.raw.pragma("user_version = 0");
  store.close();
  for (let i = 0; i < 2; i++) {
    store = new Store(path);
    try {
      const rows = store.messages(s.id);
      expect(records.map(({ reply }) => rows.find(r => r.id === reply.id)?.anchorUserMessageId))
        .toEqual([records[0]!.input.id, records[1]!.input.id, null, null, null, null, null]);
      expect(store.lastSeq).toBe(seq);
    } finally { store.close(); }
  }
});

function monitorFixture(
  taskId: string,
  executionId: string,
  patch: Partial<ExecutionMonitorSnapshot> = {},
): ExecutionMonitorSnapshot {
  const stamp = now();
  return {
    executionId,
    taskId,
    sessionId: "S-sdk",
    baselineEntryId: null,
    latestEntryId: "entry-1",
    startedAt: stamp,
    sampledAt: stamp,
    finishedAt: null,
    input: 100,
    output: 40,
    cacheRead: 900,
    cacheWrite: 10,
    reasoning: 5,
    sources: 2,
    compactions: 0,
    contextTokens: 1200,
    contextWindow: 32000,
    contextSampledAt: stamp,
    incomplete: false,
    ...patch,
  };
}

describe("execution monitor snapshots", () => {
  it("keeps old databases unknown without inventing rows", async () => {
    const path = join(await tempDir(), "legacy-monitor.sqlite"),
      legacy = new Database(path);
    legacy.exec(
      "CREATE TABLE executions (id TEXT PRIMARY KEY, taskId TEXT, sessionId TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL, assignment TEXT NOT NULL, result TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)",
    );
    legacy.close();
    const store = new Store(path);
    expect(store.monitorSnapshots("T-legacy")).toEqual([]);
    expect(store.monitorSnapshot("W-legacy")).toBeUndefined();
    store.close();
  });
  it("replaces absolute checkpoints without accumulating or touching lifecycle times", () => {
    const store = new Store(":memory:"),
      task = store.insertTask(taskFixture(store)),
      execution = {
        id: newId("W"),
        taskId: task.id,
        sessionId: task.originMainSessionId,
        role: "worker" as const,
        name: "Coder",
        model: "test/model",
        thinkingLevel: "high" as const,
        status: "completed" as const,
        assignment: "Code",
        result: "done",
        createdAt: now(),
        updatedAt: now(),
      };
    store.putExecution(execution);
    const lifecycle = store.executions(task.id)[0]!,
      events: { monitor: boolean; committed: boolean }[] = [];
    store.onEvent((event) => {
      if (event.data.monitorChanged)
        events.push({
          monitor: true,
          committed: !store.raw.inTransaction,
        });
    });
    const checkpoint = monitorFixture(task.id, execution.id);
    store.saveMonitorSnapshot(checkpoint);
    store.saveMonitorSnapshot({
      ...checkpoint,
      sampledAt: new Date(Date.now() + 1000).toISOString(),
    });
    expect(events).toEqual([{ monitor: true, committed: true }]);
    expect(store.monitorSnapshot(execution.id)).toMatchObject({
      input: 100,
      output: 40,
      cacheRead: 900,
      cacheWrite: 10,
    });
    store.saveMonitorSnapshot({
      ...checkpoint,
      sampledAt: new Date(Date.now() + 2000).toISOString(),
      output: 80,
    });
    expect(store.monitorSnapshot(execution.id)?.output).toBe(80);
    expect(store.monitorSnapshots(task.id)).toHaveLength(1);
    expect(store.executions(task.id)).toEqual([lifecycle]);
    store.close();
  });
  it("retains absolute values and source boundaries across a normal restart", async () => {
    const path = join(await tempDir(), "monitor.sqlite"),
      first = new Store(path),
      task = first.insertTask(taskFixture(first));
    first.saveMonitorSnapshot(monitorFixture(task.id, "W-kept", { output: 1234 }));
    first.close();
    const reopened = new Store(path);
    expect(reopened.monitorSnapshot("W-kept")).toMatchObject({
      taskId: task.id,
      output: 1234,
      reasoning: 5,
      sources: 2,
      contextTokens: 1200,
      incomplete: false,
    });
    expect(reopened.task(task.id).status).toBe("queued");
    reopened.close();
  });
});

describe("task tags", () => {
  it("adds the tags column once to an old database without classifying existing tasks", async () => {
    const path = join(await tempDir(), "legacy-tags.sqlite"),
      legacy = new Database(path);
    legacy.exec(`
      CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, confirmedGoal TEXT NOT NULL, criteria TEXT NOT NULL, attachmentIds TEXT NOT NULL DEFAULT '[]', originMainSessionId TEXT NOT NULL, relatedTaskId TEXT, goalRevision INTEGER NOT NULL, status TEXT NOT NULL, phase TEXT NOT NULL, pauseReason TEXT, worktree TEXT, changeName TEXT NOT NULL, changeRoot TEXT, baseSha TEXT, baseBranch TEXT, commitSha TEXT, mergeSha TEXT, artifacts TEXT NOT NULL, result TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
    `);
    legacy.prepare(`
      INSERT INTO tasks (id, title, confirmedGoal, criteria, attachmentIds, originMainSessionId, relatedTaskId, goalRevision, status, phase, pauseReason, worktree, changeName, changeRoot, baseSha, baseBranch, commitSha, mergeSha, artifacts, result, createdAt, updatedAt)
      VALUES ('T-legacy', 'Old task', 'Old goal', '["Old criterion"]', '[]', 'S-legacy', NULL, 3, 'paused', '已暂停', '等待用户', NULL, 'old-change', NULL, NULL, NULL, NULL, NULL, '{}', NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    `).run();
    legacy.close();

    const upgraded = new Store(path),
      columns = upgraded.raw
        .prepare("PRAGMA table_info(tasks)")
        .all() as { name: string }[],
      original = upgraded.task("T-legacy");
    expect(columns.filter((column) => column.name === "tags")).toHaveLength(1);
    expect(original).toMatchObject({
      title: "Old task",
      goalRevision: 3,
      status: "paused",
      tags: [],
    });
    upgraded.close();

    const reopened = new Store(path),
      again = reopened.raw
        .prepare("PRAGMA table_info(tasks)")
        .all() as { name: string }[];
    expect(again.filter((column) => column.name === "tags")).toHaveLength(1);
    expect(reopened.task("T-legacy").tags).toEqual([]);
    reopened.close();
  });

  it("persists tags across restart, skips unchanged writes and publishes hidden task facts after commit", async () => {
    const path = join(await tempDir(), "tags.sqlite"),
      store = new Store(path),
      task = store.insertTask(taskFixture(store, { status: "running" }));
    const published: { committed: boolean; hideFromLog: unknown; tags?: string[] }[] = [];
    store.onEvent((event) => {
      if (event.kind !== "task" || !event.data.task) return;
      published.push({
        committed: !store.raw.inTransaction,
        hideFromLog: event.data.hideFromLog,
        tags: (event.data.task as { tags?: string[] }).tags,
      });
    });
    const updated = store.setTaskTags(task.id, ["聊天", "UX"]);
    expect(updated).toMatchObject({
      id: task.id,
      status: "running",
      updatedAt: task.updatedAt,
      tags: ["聊天", "UX"],
    });
    expect(published).toEqual([
      { committed: true, hideFromLog: true, tags: ["聊天", "UX"] },
    ]);
    expect(store.setTaskTags(task.id, ["聊天", "UX"])).toMatchObject({
      updatedAt: task.updatedAt,
      tags: ["聊天", "UX"],
    });
    expect(published).toHaveLength(1);
    store.close();

    const reopened = new Store(path);
    expect(reopened.task(task.id)).toMatchObject({
      status: "running",
      updatedAt: task.updatedAt,
      tags: ["聊天", "UX"],
    });
    reopened.close();
  });
});

describe("recycle bin", () => {
  it("upgrades an old task database to undeleted, persists either state across restart and publishes after commit", async () => {
    const path = join(await tempDir(), "legacy-trash.sqlite"),
      legacy = new Database(path);
    legacy.exec(`
      CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, confirmedGoal TEXT NOT NULL, criteria TEXT NOT NULL, attachmentIds TEXT NOT NULL DEFAULT '[]', originMainSessionId TEXT NOT NULL, relatedTaskId TEXT, goalRevision INTEGER NOT NULL, status TEXT NOT NULL, phase TEXT NOT NULL, pauseReason TEXT, worktree TEXT, changeName TEXT NOT NULL, changeRoot TEXT, baseSha TEXT, baseBranch TEXT, commitSha TEXT, mergeSha TEXT, artifacts TEXT NOT NULL, result TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
    `);
    legacy.prepare(`
      INSERT INTO tasks (id, title, confirmedGoal, criteria, attachmentIds, originMainSessionId, relatedTaskId, goalRevision, status, phase, pauseReason, worktree, changeName, changeRoot, baseSha, baseBranch, commitSha, mergeSha, artifacts, result, createdAt, updatedAt)
      VALUES ('T-legacy', 'Old task', 'Old goal', '["Old criterion"]', '[]', 'S-legacy', NULL, 1, 'paused', '已暂停', NULL, NULL, 'old-change', NULL, NULL, NULL, NULL, NULL, '{}', NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    `).run();
    legacy.close();

    const store = new Store(path),
      original = store.task("T-legacy");
    expect(original.deletedAt).toBeNull();
    const published: { committed: boolean; deletedAt?: string | null; summary: string }[] = [];
    store.onEvent((event) => {
      if (event.kind !== "task" || !event.data.task) return;
      published.push({
        committed: !store.raw.inTransaction,
        deletedAt: (event.data.task as { deletedAt?: string | null }).deletedAt,
        summary: event.summary,
      });
    });
    const deleted = store.setTaskDeleted("T-legacy", "2026-02-01T00:00:00.000Z");
    expect(deleted).toMatchObject({
      id: "T-legacy",
      status: "paused",
      updatedAt: original.updatedAt,
      deletedAt: "2026-02-01T00:00:00.000Z",
    });
    expect(store.listTasks()).toEqual([]);
    expect(store.listTrash().map((task) => task.id)).toEqual(["T-legacy"]);
    expect(published).toEqual([
      { committed: true, deletedAt: "2026-02-01T00:00:00.000Z", summary: "Task 已移入回收站" },
    ]);
    expect(
      (store.eventList("T-legacy").at(-1)?.data.task as { deletedAt?: string | null }).deletedAt,
    ).toBe("2026-02-01T00:00:00.000Z");
    store.close();

    const reopened = new Store(path),
      columns = reopened.raw
        .prepare("PRAGMA table_info(tasks)")
        .all() as { name: string }[];
    expect(columns.filter((column) => column.name === "deletedAt")).toHaveLength(1);
    expect(reopened.task("T-legacy").deletedAt).toBe("2026-02-01T00:00:00.000Z");
    expect(reopened.setTaskDeleted("T-legacy", null)).toMatchObject({
      deletedAt: null,
      updatedAt: original.updatedAt,
    });
    expect(reopened.listTasks().map((task) => task.id)).toEqual(["T-legacy"]);
    expect(reopened.listTrash()).toEqual([]);
    reopened.close();
  });

  it("hides recycled task sessions from selection while keeping their conversations readable", () => {
    const store = new Store(":memory:"),
      main = store.createSession("Main"),
      task = store.insertTask(taskFixture(store, { status: "paused" })),
      taskSession = store.createSession(task.title, task.id);
    store.message(taskSession.id, "user", "保留的历史对话");
    store.setTaskDeleted(task.id, now());
    expect(store.visibleSessions().map((session) => session.id)).toEqual([main.id]);
    expect(store.messages(taskSession.id).map((message) => message.content)).toEqual([
      "保留的历史对话",
    ]);
    store.setTaskDeleted(task.id, null);
    expect(store.visibleSessions().map((session) => session.id)).toContain(taskSession.id);
    store.purgeTaskRecords(task.id);
    expect(store.visibleSessions().map((session) => session.id)).toEqual([main.id]);
    expect(store.messages(taskSession.id)).toHaveLength(1);
    store.close();
  });

  it("permanently removes only the confirmed task management records and keeps shared history", () => {
    const store = new Store(":memory:"),
      surviving = store.insertTask(taskFixture(store, { title: "Surviving task" })),
      purged = store.insertTask(taskFixture(store, { title: "Purged task", status: "paused" })),
      shared = store.createSession(purged.title, purged.id),
      other = store.createSession(surviving.title, surviving.id),
      message = store.message(shared.id, "user", "Keep this chat", {
        attachments: [{ id: "A-keep", name: "material.txt", mimeType: "text/plain", size: 3 }],
      });
    store.putExecution({
      id: "W-purged",
      taskId: purged.id,
      sessionId: shared.id,
      role: "worker",
      name: "Coder",
      model: "test/model",
      thinkingLevel: "low",
      status: "completed",
      assignment: "Work",
      result: "done",
      createdAt: now(),
      updatedAt: now(),
    });
    store.saveMonitorSnapshot(monitorFixture(purged.id, "W-purged"));
    store.saveWorkerAssignments([purged, surviving].map(task => ({ taskId: task.id, goalRevision: 1,
      workItemId: "same-item", name: "Coder", objective: "Keep only the surviving assignment.",
      assignment: "Full public assignment", ownedPaths: [], dependencies: [], acceptanceCriteria: [], expectedArtifacts: [] })));
    store.bindWorkerAssignment(purged.id, 1, "same-item", "W-purged");
    store.saveWorkerActivity(purged.id, "W-purged", { current: null, lastActivityAt: now() });
    store.check({
      id: "check-purged",
      taskId: purged.id,
      name: "tests",
      kind: "test",
      command: "pnpm test",
      codeSha: "sha",
      goalRevision: 1,
      exitCode: 0,
      output: "ok",
      createdAt: now(),
    });
    store.setTaskDeleted(purged.id, now());
    const published: { committed: boolean; data: Record<string, unknown> }[] = [];
    store.onEvent((event) => {
      if (event.data.purged) published.push({ committed: !store.raw.inTransaction, data: event.data });
    });
    store.purgeTaskRecords(purged.id);
    expect(() => store.task(purged.id)).toThrow("找不到这个 Task");
    expect(store.executions(purged.id)).toEqual([]);
    expect(store.monitorSnapshot("W-purged")).toBeUndefined();
    expect(store.workerAssignmentSummaries(purged.id)).toEqual([]);
    expect(store.workerAssignmentSummaries(surviving.id)).toHaveLength(1);
    expect(store.raw.prepare("SELECT COUNT(*) AS count FROM worker_activity_projection WHERE taskId = ?").get(purged.id)).toEqual({ count: 0 });
    expect(store.checks(purged.id)).toEqual([]);
    expect(store.eventList(purged.id)).toMatchObject([
      { kind: "task", summary: "Task 已永久删除", data: { purged: true, taskId: purged.id } },
    ]);
    expect(published).toEqual([{ committed: true, data: { purged: true, taskId: purged.id } }]);
    expect(store.listTasks().map((task) => task.id)).toEqual([surviving.id]);
    expect(store.task(surviving.id)).toMatchObject({ title: "Surviving task" });
    expect(store.messages(shared.id).map((row) => row.id)).toEqual([message.id]);
    expect(store.messages(shared.id)[0]?.attachments[0]?.id).toBe("A-keep");
    expect(store.attachment("A-keep").name).toBe("material.txt");
    expect(store.messages(other.id)).toEqual([]);
    store.close();
  });
});

describe("questions and answers", () => {
  it("publishes after commit, replaces pending questions and accepts exactly one answer", () => {
    const store = new Store(":memory:"),
      session = store.createSession("Question session"),
      committed: { kind: string; pending: string | null; inTransaction: boolean }[] = [];
    store.onEvent((event) => {
      if (event.kind !== "message") return;
      committed.push({
        kind: (event.data.message as { question?: unknown; replyToQuestionId?: string })
          .question
          ? "question"
          : "answer",
        pending: store.session(session.id).pendingQuestionId,
        inTransaction: store.raw.inTransaction,
      });
    });
    const first = store.askQuestion(
      session.id,
      "这轮先做什么？",
      {
        kind: "single",
        options: [
          { id: "ask", label: "先打通提问" },
          { id: "style", label: "先统一样式" },
        ],
      },
      { type: "attention", taskId: null },
      { role: "main" },
    );
    expect(store.session(session.id).pendingQuestionId).toBe(first.id);
    expect(store.messages(session.id)[0]).toMatchObject({
      id: first.id,
      role: "assistant",
      type: "attention",
      question: { kind: "single" },
      replyToQuestionId: null,
    });
    const second = store.askQuestion(
      session.id,
      "改成哪个范围？",
      { kind: "text" },
      { type: "attention", taskId: null },
    );
    expect(store.session(session.id).pendingQuestionId).toBe(second.id);
    expect(() => store.answerQuestion(session.id, first.id, "旧问题")).toThrow(
      "失效",
    );
    const answer = store.answerQuestion(session.id, second.id, "先做小范围");
    expect(answer).toMatchObject({
      role: "user",
      content: "先做小范围",
      replyToQuestionId: second.id,
    });
    expect(store.session(session.id).pendingQuestionId).toBeNull();
    expect(() => store.answerQuestion(session.id, second.id, "重复")).toThrow(
      "已经回答",
    );
    expect(
      store.messages(session.id).filter((message) => message.role === "user"),
    ).toHaveLength(1);
    expect(committed).toEqual([
      { kind: "question", pending: first.id, inTransaction: false },
      { kind: "question", pending: second.id, inTransaction: false },
      { kind: "answer", pending: null, inTransaction: false },
    ]);
    store.close();
  });
  it("upgrades old databases and keeps questions, answers, old messages, attachments and tasks readable", async () => {
    const path = join(await tempDir(), "legacy-questions.sqlite"),
      stamp = now(),
      legacy = new Database(path);
    legacy.exec(`
      CREATE TABLE sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL, target TEXT NOT NULL, taskId TEXT, sdkSessionFile TEXT, pendingProposal TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
      CREATE TABLE messages (id TEXT PRIMARY KEY, sessionId TEXT NOT NULL, role TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'normal', content TEXT NOT NULL, proposal TEXT, delivery TEXT, taskId TEXT, createdAt TEXT NOT NULL);
      CREATE TABLE attachments (id TEXT PRIMARY KEY, messageId TEXT NOT NULL REFERENCES messages(id), name TEXT NOT NULL, mimeType TEXT NOT NULL, size INTEGER NOT NULL);
      CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, confirmedGoal TEXT NOT NULL, criteria TEXT NOT NULL, originMainSessionId TEXT NOT NULL, relatedTaskId TEXT, goalRevision INTEGER NOT NULL, status TEXT NOT NULL, phase TEXT NOT NULL, pauseReason TEXT, worktree TEXT, changeName TEXT NOT NULL, changeRoot TEXT, baseSha TEXT, baseBranch TEXT, commitSha TEXT, mergeSha TEXT, artifacts TEXT NOT NULL, result TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
    `);
    legacy.prepare("INSERT INTO sessions VALUES (?, ?, 'main', NULL, NULL, NULL, ?, ?)")
      .run("S-legacy", "Legacy", stamp, stamp);
    legacy.prepare("INSERT INTO messages VALUES (?, ?, 'assistant', 'normal', 'Old reply', NULL, NULL, NULL, ?)")
      .run("msg-old", "S-legacy", stamp);
    legacy.prepare("INSERT INTO attachments VALUES ('A-old', 'msg-old', 'old.txt', 'text/plain', 3)").run();
    legacy.prepare("INSERT INTO tasks VALUES ('T-old', 'Old task', 'Old goal', '[]', 'S-legacy', NULL, 1, 'paused', '已暂停', NULL, NULL, 'old-change', NULL, NULL, NULL, NULL, NULL, '{}', NULL, ?, ?)")
      .run(stamp, stamp);
    legacy.close();

    const store = new Store(path),
      question = store.askQuestion(
        "S-legacy",
        "继续吗？",
        { kind: "confirm", options: [{ id: "yes", label: "继续" }, { id: "no", label: "停止" }] },
        { type: "attention", taskId: null },
      );
    store.answerQuestion("S-legacy", question.id, "继续");
    expect(store.messages("S-legacy")[0]?.question).toBeNull();
    expect(store.messages("S-legacy")[0]?.replyToQuestionId).toBeNull();
    expect(store.sessionAttachments("S-legacy")[0]?.name).toBe("old.txt");
    expect(store.task("T-old")).toMatchObject({ title: "Old task", tags: [] });
    store.setTaskTags("T-old", ["历史", "修复"]);
    store.close();

    const reopened = new Store(path),
      history = reopened.messages("S-legacy");
    expect(history.find((message) => message.id === question.id)?.question).toMatchObject({
      kind: "confirm",
    });
    expect(reopened.answerForQuestion(question.id)?.content).toBe("继续");
    expect(reopened.session("S-legacy").pendingQuestionId).toBeNull();
    expect(history.find((message) => message.id === "msg-old")?.content).toBe("Old reply");
    expect(history.find((message) => message.id === "msg-old")?.question).toBeNull();
    expect(reopened.sessionAttachments("S-legacy")[0]?.name).toBe("old.txt");
    expect(reopened.task("T-old")).toMatchObject({
      title: "Old task", confirmedGoal: "Old goal", status: "paused", tags: ["历史", "修复"],
    });
    reopened.close();
  });
});

describe("durable task facts", () => {
  it("persists tasks and marks missing executions interrupted after restart", async () => {
    const path = join(await tempDir(), "state.sqlite");
    const store = new Store(path);
    const task = store.insertTask(taskFixture(store, { status: "running" }));
    store.putExecution({
      id: newId("W"),
      taskId: task.id,
      sessionId: task.originMainSessionId,
      role: "worker",
      name: "Coder",
      model: "test/model",
      thinkingLevel: "high",
      status: "running",
      assignment: "Code",
      result: null,
      createdAt: now(),
      updatedAt: now(),
    });
    store.close();
    const restored = new Store(path);
    restored.markInterrupted();
    expect(restored.task(task.id).status).toBe("paused");
    expect(restored.task(task.id).originMainSessionId).toBe(
      task.originMainSessionId,
    );
    expect(restored.executions(task.id)[0]?.status).toBe("paused");
    expect(restored.executions(task.id)[0]?.thinkingLevel).toBe("high");
    expect(
      restored.eventList(task.id).find((event) => event.data.execution)?.data
        .execution,
    ).toMatchObject({ thinkingLevel: "high" });
    expect(restored.eventList(task.id).length).toBeGreaterThan(0);
    restored.close();
  });
  it("adds the thinking column to existing executions without inventing historical levels", async () => {
    const path = join(await tempDir(), "legacy.sqlite"),
      legacy = new Database(path);
    legacy.exec(`
      CREATE TABLE executions (id TEXT PRIMARY KEY, taskId TEXT, sessionId TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL, assignment TEXT NOT NULL, result TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
    `);
    legacy.prepare("INSERT INTO executions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      "W-legacy", "T-legacy", "S-legacy", "worker", "Original worker",
      "test/legacy", "completed", "Original assignment", "Original result", now(), now(),
    );
    legacy.close();

    const upgraded = new Store(path),
      original = upgraded.executions()[0]!;
    expect(original).toMatchObject({
      id: "W-legacy", name: "Original worker", result: "Original result",
      thinkingLevel: null,
    });
    upgraded.putExecution({ ...original, id: "W-new", thinkingLevel: "high" });
    upgraded.close();

    const reopened = new Store(path);
    expect(reopened.executions().map((execution) => [execution.id, execution.thinkingLevel])).toEqual([
      ["W-legacy", null], ["W-new", "high"],
    ]);
    reopened.close();
  });
  it("publishes changes after commit and keeps conversations separate", () => {
    const store = new Store(":memory:");
    const a = store.createSession("A"),
      b = store.createSession("B");
    const committed: boolean[] = [];
    store.onEvent(() => committed.push(!store.raw.inTransaction));
    store.message(a.id, "assistant", "Only A");
    expect(store.messages(a.id)).toHaveLength(1);
    expect(store.messages(b.id)).toHaveLength(0);
    expect(committed.every(Boolean)).toBe(true);
    expect(
      store.eventList().find((event) => event.kind === "message")?.data
        .sessionName,
    ).toBe("A");
    const task = store.insertTask(taskFixture(store));
    expect(store.createSession("Task view", task.id).id).toBe(
      store.createSession("Another entry", task.id).id,
    );
    expect(() => store.insertTask(task)).toThrow();
    expect(store.listTasks()).toHaveLength(1);
    store.close();
  });
  it("persists message types, upgrades old tables once and normalizes old events", async () => {
    const path = join(await tempDir(), "state.sqlite"),
      stamp = now(),
      legacy = new Database(path);
    legacy.exec(`
      CREATE TABLE sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL, target TEXT NOT NULL, taskId TEXT, sdkSessionFile TEXT, pendingProposal TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
      CREATE TABLE messages (id TEXT PRIMARY KEY, sessionId TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, proposal TEXT, delivery TEXT, taskId TEXT, createdAt TEXT NOT NULL);
    `);
    legacy
      .prepare(
        "INSERT INTO sessions VALUES (?, ?, 'main', NULL, NULL, NULL, ?, ?)",
      )
      .run("S-legacy", "Legacy", stamp, stamp);
    legacy
      .prepare("INSERT INTO messages VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?)")
      .run("msg-legacy", "S-legacy", "assistant", "Existing reply", stamp);
    legacy.close();
    const store = new Store(path),
      columns = store.raw
        .prepare("PRAGMA table_info(messages)")
        .all() as { name: string }[];
    expect(columns.filter((column) => column.name === "type")).toHaveLength(1);
    expect(store.messages("S-legacy")[0]).toMatchObject({
      content: "Existing reply",
      type: "normal",
    });
    store.raw
      .prepare(
        "INSERT INTO events (taskId, sessionId, actorId, role, kind, summary, model, data, createdAt) VALUES (NULL, ?, NULL, NULL, 'message', 'old', NULL, ?, ?)",
      )
      .run(
        "S-legacy",
        JSON.stringify({
          message: {
            id: "msg-legacy",
            sessionId: "S-legacy",
            role: "assistant",
            content: "Existing reply",
            proposal: null,
            delivery: null,
            taskId: null,
            createdAt: stamp,
          },
        }),
        stamp,
      );
    expect(
      (store.eventList()[0]!.data.message as { type: string }).type,
    ).toBe("normal");
    const delivered: boolean[] = [];
    store.onEvent((event) => {
      if (event.kind === "message") delivered.push(!store.raw.inTransaction);
    });
    store.message("S-legacy", "assistant", "Important", { type: "attention" });
    expect(delivered).toEqual([true]);
    store.close();
    const restored = new Store(path);
    const reopened = restored.raw
      .prepare("PRAGMA table_info(messages)")
      .all() as { name: string }[];
    expect(reopened.filter((column) => column.name === "type")).toHaveLength(1);
    expect(
      restored.messages("S-legacy").map((message) => message.type),
    ).toEqual(["normal", "attention"]);
    restored.close();
  });
});

it("persists first implementation once, independently of initialization and scheduling status", async () => {
  const file = join(await tempDir(), "start.sqlite");
  const store = new Store(file);
  const task = store.insertTask(taskFixture(store, {status: "running"}));
  const worker = {
    id: newId("W"), taskId: task.id, sessionId: task.originMainSessionId,
    role: "worker" as const, name: "Coder", model: "fixture", thinkingLevel: null,
    status: "running" as const, assignment: "", result: null, createdAt: now(), updatedAt: now(),
  };
  store.putExecution(worker);
  expect(store.task(task.id).implementationStarted).toBe(false);
  store.putExecution({...worker, assignment: "Implement the plan"}, true);
  store.putExecution({...worker, id: newId("W"), assignment: "Test the plan"}, true);
  expect(store.eventList(task.id).filter(e => e.kind === "task" && e.summary === "正在实施")).toHaveLength(1);
  store.patchTask(task.id, {status:"paused"});
  store.close();
  const reopened = new Store(file);
  try { expect(reopened.task(task.id).implementationStarted).toBe(true); }
  finally { reopened.close(); }
});

it("migrates existing tasks without mistaking historical planning Workers for implementation", async () => {
  const file = join(await tempDir(), "old-tasks.sqlite");
  const original = new Store(file);
  const historic = original.insertTask(taskFixture(original, {status:"paused"}));
  const integrated = original.insertTask(taskFixture(original, {mergeSha:"integrated",status:"paused"}));
  original.raw.exec("ALTER TABLE tasks DROP COLUMN implementationStarted");
  original.close();
  for (let i=0; i<2; i++) {
    const upgraded = new Store(file);
    try {
      expect(upgraded.task(historic.id).implementationStarted).toBeNull();
      expect(upgraded.task(integrated.id).implementationStarted).toBe(true);
      expect(upgraded.insertTask(taskFixture(upgraded)).implementationStarted).toBe(false);
    } finally { upgraded.close(); }
  }
});

it("validates visual preview replacements atomically and reopens only the latest body", async () => {
  const file = join(await tempDir(), "previews.sqlite");
  let store = new Store(file);
  try {
    const session = store.createSession("Design");
    store.message(session.id, "user", "讨论界面");
    const variant = {
      id: "a",
      label: "抽屉",
      format: "html" as const,
      content: "<p>original</p>",
    };
    const published = await store.publishPreview(session.id, {
      title: "比较",
      variants: [variant],
    });
    const messageId = published.messageId;
    await expect(
      store.publishPreview(session.id, {
        title: "bad",
        messageId,
        variants: [variant, variant],
      }),
    ).rejects.toThrow();
    await expect(
      store.publishPreview(session.id, {
        title: "bad",
        messageId,
        variants: [{ ...variant, content: "https://example.com/foo" }],
      }),
    ).rejects.toThrow();
    expect(store.visualPreview(session.id, messageId).variants[0]).toEqual(
      variant,
    );
    await expect(
      store.publishPreview(session.id, {
        title: "bad xml",
        messageId,
        variants: [
          {
            ...variant,
            format: "svg",
            content: '<svg xmlns="http://www.w3.org/2000/svg"><g></svg>',
          },
        ],
      }),
    ).rejects.toThrow(/SVG/);
    await expect(
      store.publishPreview(session.id, {
        title: "bad bitmap",
        messageId,
        variants: [{ ...variant, format: "png", content: "cG5n" }],
      }),
    ).rejects.toThrow();
    expect(store.visualPreview(session.id, messageId).revision).toBe(1);
    const revised = { ...variant, content: "<p>revised</p>" };
    await store.publishPreview(session.id, {
      messageId,
      title: "更新",
      variants: [revised],
    });
    store.close();
    store = new Store(file);
    expect(store.visualPreview(session.id, messageId)).toMatchObject({
      revision: 2,
      variants: [revised],
    });
    expect(store.messages(session.id)).toHaveLength(2);
    expect(store.messages(session.id)[0]?.preview).toBeFalsy();
    expect(
      JSON.stringify(store.messages(session.id)) +
        JSON.stringify(store.eventList()),
    ).not.toContain(revised.content);
  } finally {
    store.close();
  }
});

it("keeps the current preview and question when an invalid revision is rejected", async () => {
  const store = new Store(":memory:");
  try {
    const session = store.createSession("Design");
    const variant = { id: "a", label: "Task", format: "html" as const, content: "<p>Main / Task / Chat</p>" };
    const input = { title: "Usage", variants: [variant] };
    const { messageId } = await store.publishPreview(session.id, input);
    const question = store.askQuestion(session.id, "采用哪种方案？", {
      kind: "single", previewMessageId: messageId, options: [{ id: variant.id, label: variant.label }],
    }, { type: "attention", taskId: null });
    const lastSeq = store.lastSeq;
    await expect(store.publishPreview(session.id, { ...input, messageId, variants: [variant, variant] }))
      .rejects.toThrow("方案标识须唯一");
    expect(store.visualPreview(session.id, messageId)).toMatchObject({ revision: 1, variants: [variant] });
    expect(store.session(session.id).pendingQuestionId).toBe(question.id);
    expect(store.lastSeq).toBe(lastSeq);
  } finally {
    store.close();
  }
});

it("opens legacy preview bodies and ordinary tasks without creating prototype directories", async () => {
  const root = await tempDir();
  const file = join(root, "old.sqlite");
  let db = new Store(file);
  try {
    const task = db.insertTask(taskFixture(db));
    const session = db.createSession("Old prototypes");
    const variants = [
      { id: "old", label: "Old", format: "html" as const, content: "<p>old</p>" },
      { id: "image", label: "Image", format: "svg" as const, content: '<svg xmlns="http://www.w3.org/2000/svg"/>' },
    ];
    const card = await db.publishPreview(session.id, { title: "Legacy", variants });
    db.raw.exec("ALTER TABLE tasks DROP COLUMN prototypes");
    db.close();
    db = new Store(file);
    expect(db.task(task.id).prototypes).toEqual([]);
    expect(db.visualPreview(session.id, card.messageId).variants).toEqual(variants);
    expect((await import("node:fs")).existsSync(join(root, "tasks"))).toBe(false);
  } finally { db.close(); }
});

it("migrates and persists manual session names without changing activity", async () => {
  const path = join(await tempDir(), "legacy.sqlite");
  let store = new Store(path);
  const main = store.createSession("legacy"), task = store.insertTask(taskFixture(store));
  const taskSession = store.createSession(task.title, task.id);
  store.raw.exec("ALTER TABLE sessions DROP COLUMN nameIsManual");
  store.close();
  store = new Store(path);
  try {
    expect(store.session(main.id)).toMatchObject({ name: main.name, updatedAt: main.updatedAt });
    expect(store.session(taskSession.id)).toMatchObject({ name: taskSession.name, updatedAt: taskSession.updatedAt });
    expect(store.sessionNameIsManual(main.id)).toBe(false);
    expect(store.setAutomaticSessionName(taskSession.id, "ignored")).toBe(false);
    expect(store.setAutomaticSessionName(main.id, "temporary")).toBe(true);
    expect(store.session(main.id).updatedAt).toBe(main.updatedAt);
    const seq = store.lastSeq;
    expect(store.renameSession(main.id, "temporary").name).toBe("temporary");
    expect(store.lastSeq).toBeGreaterThan(seq);
    expect(store.setAutomaticSessionName(main.id, "late")).toBe(false);
    store.renameSession(taskSession.id, "task renamed");
    store.close();
    store = new Store(path);
    expect(store.sessionNameIsManual(main.id)).toBe(true);
    expect(store.session(main.id)).toMatchObject({ name: "temporary", updatedAt: main.updatedAt });
    expect(store.createSession("unused", task.id)).toMatchObject({ name: "task renamed", updatedAt: taskSession.updatedAt });
    expect(store.setAutomaticSessionName(main.id, "late")).toBe(false);
  } finally { store.close(); }
});

it("keeps role memory evidence per execution and purges it with the task", async () => {
  const dir = await tempDir(),
    file = join(dir, "pidone.sqlite");
  const { MemoryService } = await import("../src/server/memory.js");
  const memory = new MemoryService(join(dir, "p.sqlite"), join(dir, "g.sqlite"));
  let store = new Store(file);
  try {
    const taskId = store.insertTask(taskFixture(store)).id;
    const sessionId = store.createSession("Task", taskId).id;
    const actor = { sessionId, taskId, id: "W-1", name: "Worker", role: "worker" as const };
    const entry = memory.create({ role: "worker", scope: "global", type: "preference", title: "test", content: "old" });
    const load = () =>
      store.memoryHistory.record(actor, { status: "loaded", selection: memory.selectForRequest(actor.role) });
    load();
    load();
    store.memoryHistory.record(
      { ...actor, id: "W-2" },
      { status: "loaded", selection: memory.selectForRequest(actor.role) },
    );
    memory.update(entry.id, { title: "changed", content: "new", type: "preference", expectedVersion: 1 });
    load();
    for (const sdkEntryId of ["a", "b", "b"]) {
      store.memoryHistory.record(actor, { status: "read", sdkEntryId, callId: "reused", entry });
    }
    store.setTaskDeleted(taskId, now());
    store.close();
    store = new Store(file);
    store.setTaskDeleted(taskId, null);
    const { records, collections } = store.memoryHistory.query({ taskId }, memory);
    expect(records).toHaveLength(5);
    expect(records.filter(r => r.source === "read")).toMatchObject([{ callId: "reused" }, { callId: "reused" }]);
    expect(collections).toHaveLength(3);
    expect(records.filter((r) => r.executionId === "W-2")).toHaveLength(1);
    expect(records.filter((r) => r.entry.version === 2)).toHaveLength(1);
    store.setTaskDeleted(taskId, now());
    store.purgeTaskRecords(taskId);
    load();
    expect(store.memoryHistory.query({ taskId }, memory)).toEqual({ records: [], collections: [] });
  } finally {
    memory.close();
    store.close();
  }
});

it("binds a durable strategy to one goal without starting a Task on declaration", async () => {
  const path = join(await tempDir(), "strategy.sqlite");
  const store = new Store(path);
  const task = store.insertTask(taskFixture(store, { status: "running" }));
  const lead = { id: newId("L"), role: "taskLead" as const, taskId: task.id, sessionId: store.createSession("lead", task.id).id,
    name: "TaskLead", model: "fixture", thinkingLevel: null, status: "running" as const, assignment: "", result: null, createdAt: now(), updatedAt: now() };
  const decision = { goalRevision: 1, executionStrategy: "single" as const, strategyReason: "One repair" };
  try {
    store.putExecution(lead);
    expect(store.strategy(task.id, 1)).toBeUndefined();
    store.recordStrategy(task.id, lead, decision);
    const cursor = store.lastSeq;
    store.recordStrategy(task.id, lead, decision);
    expect(store.lastSeq).toBe(cursor);
    expect(() => store.recordStrategy(task.id, lead, { ...decision, executionStrategy: "multi" })).toThrow();
    expect(store.task(task.id).implementationStarted).toBe(false);
    store.beginStrategyAction(task.id, lead, decision, "edit", true);
    store.beginStrategyAction(task.id, lead, decision, "write", false);
    expect(store.task(task.id).implementationStarted).toBe(true);
    store.patchTask(task.id, { goalRevision: 2 });
    expect(() => store.recordStrategy(task.id, lead, decision)).toThrow();
    expect(store.strategy(task.id, 2)).toBeUndefined();
  } finally { store.close(); }
  const reopened = new Store(path);
  try {
    expect(reopened.strategy(task.id, 1)).toEqual(decision);
    expect(reopened.strategyAction(task.id, 1)).toEqual({ action: "edit", paired: 1 });
    expect(reopened.task(task.id).implementationStarted).toBe(true);
  } finally { reopened.close(); }
});
