import { expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { mkdir, readFile, stat, writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { Runtime } from "../src/server/runtime.js";
import { ModelActivityCollector } from "../src/server/model-activity.js";
import { Store, hasRegisteredSecret } from "../src/server/store.js";
import { ModelSettingsStore } from "../src/server/model-settings.js";
import { prepareAttachments, saveAttachmentFiles } from "../src/server/attachments.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { controlledFactory } from "./fakes.js";
import { tempDir, taskFixture, testConfig } from "./helpers.js";
import type { TaskView, Message, TaskMonitorView } from "../src/shared/contracts.js";

it("downloads independent task directories with attributed history and offline materials", async () => {
  const project = await tempDir();
  const cfg = testConfig(project, await tempDir(), 4310);
  const store = new Store(join(cfg.dataDir, "export.sqlite"));
  const runtime = new Runtime(cfg, store, controlledFactory(cfg, store, async () => "").factory);
  const app = await buildServer(cfg, store, { logger: false, snapshot: () => runtime.snapshot() });
  registerRuntimeRoutes(app, runtime);
  const headers = { host: "localhost:4310", origin: "http://localhost:4310" };
  const request = (taskIds: string[]) => app.inject({ method: "POST", url: "/api/projects/P-000000000001/tasks/export", headers, payload: { taskIds } });
  try {
    const root = join(project, "plan");
    await mkdir(root);
    await writeFile(join(root, "tasks.md"), "- [ ] verify export");
    await writeFile(join(project, "outside"), "outside-private");
    await symlink(join(project, "outside"), join(root, "external.md"));
    const prototype = { type: "prototype" as const, path: "tasks/T-ab12/attachments/todo-v1/", title: "TODO" };
    const missingPrototype = { type: "prototype" as const, path: "tasks/T-ab12/attachments/missing-v1/", title: "Missing" };
    const html = '<!doctype html><link rel="stylesheet" href="style.css"><img src="assets/check.svg" alt="Done">';
    const style = "img { width: 16px; }";
    const icon = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L1 1"/></svg>';
    const prototypeDir = join(cfg.dataDir, prototype.path);
    await mkdir(join(prototypeDir, "assets"), { recursive: true });
    await writeFile(join(prototypeDir, "index.html"), html);
    await writeFile(join(prototypeDir, "style.css"), style);
    await writeFile(join(prototypeDir, "assets", "check.svg"), icon);
    const task = store.insertTask(taskFixture(store, { id: "T-ab12", status: "running", worktree: project, changeRoot: root,
      prototypes: [prototype, missingPrototype],
      artifacts: { tasks: [join(root, "tasks.md")], specs: [join(root, "external.md")] } }));
    const other = store.insertTask(taskFixture(store));
    expect((await request([other.id])).statusCode).toBe(200);
    await expect(stat(cfg.globalModelSettingsFile)).rejects.toMatchObject({ code: "ENOENT" });

    const settings = new ModelSettingsStore(cfg.globalModelSettingsFile);
    settings.save({ protocol: "anthropic", baseUrl: "https://example.test", modelId: "fixture",
      apiKey: "setup-key", expectedRevision: 0 });
    settings.close();
    // Write the saved key without populating this process's redaction registry.
    const secret = "fixture-model-export-key";
    const modelDb = new Database(cfg.globalModelSettingsFile);
    try {
      modelDb.prepare("UPDATE settings SET value = json_set(value, '$.models[0].apiKey', ?)").run(secret);
    } finally { modelDb.close(); }
    expect(hasRegisteredSecret(secret)).toBe(false);

    const main = store.session(task.originMainSessionId);
    const session = store.createSession("Task", task.id);
    const proposal = { id: "P-ab12", title: "original", goal: "study", criteria: ["works"] };
    store.message(main.id, "assistant", "proposal", { proposal });
    store.message(main.id, "user", "confirmation", { proposal });
    store.message(main.id, "assistant", "other-secret", { taskId: other.id });
    store.message(main.id, "user", "unattributed-secret");
    store.patchSession(session.id, { sdkSessionFile: "private-session-file" });
    const preview = await store.publishPreview(main.id, { title: "example", variants: [{ id: "a", label: "A", format: "html", content: "<h1>Prototype</h1>" }] });
    const question = store.message(main.id, "assistant", "clarify", { taskId: task.id, question: { kind: "text", previewMessageId: preview.messageId } });
    store.message(main.id, "user", "answer", { replyToQuestionId: question.id });
    const bytes = Buffer.from([1, 2, 255]);
    await mkdir(join(cfg.dataDir, "attachments"));
    for (const id of ["A-aa", "A-bb"]) {
      store.message(session.id, "user", "file", { attachments: [{ id, name: "image.png", mimeType: "image/png", size: 3 }] });
      await writeFile(join(cfg.dataDir, "attachments", id), bytes);
    }
    for (const [id, name, content] of [["A-cc", secret + ".txt", "safe"], ["A-dd", "private.txt", secret]] as const) {
      store.message(session.id, "user", "file", { attachments: [{ id, name, mimeType: "text/plain", size: content.length }] });
      await writeFile(join(cfg.dataDir, "attachments", id), content);
    }
    const originalName = "notes:2026.txt";
    const prepared = await prepareAttachments([{ name: originalName, mimeType: "text/plain", data: Buffer.from("offline notes").toString("base64") }]);
    await saveAttachmentFiles(cfg.dataDir, prepared);
    const attachmentId = prepared[0]!.id;
    const attachedMessage = store.message(session.id, "user", "offline notes", { taskId: task.id, attachments: prepared });
    const proposalMessage = store.message(main.id, "assistant", "proposal with notes", {
      proposal: { ...proposal, attachmentIds: [attachmentId], attachments: [store.attachment(attachmentId)] },
    });
    store.message(main.id, "assistant", "delivery", { taskId: task.id, type: "completion" });
    for (const id of ["worker-a", "worker-b"]) {
      store.putExecution({ id, role: "worker", sessionId: session.id, taskId: task.id, model: "test",
        thinkingLevel: null, name: id, result: "done", status: "completed", assignment: id,
        createdAt: task.createdAt, updatedAt: task.updatedAt });
    }
    const activity = new ModelActivityCollector(store.modelActivity, { taskId: task.id, executionId: "worker-a" });
    const attempt = activity.startAttempt("delegation", true);
    attempt.transport("request");
    attempt.transport("response_headers");
    attempt.progress("reasoning");
    attempt.finish("disconnect");
    const reports = join(cfg.dataDir, "reports", task.id);
    await mkdir(reports, { recursive: true });
    for (const id of ["browser-1", "browser-2"]) {
      store.check({ id, taskId: task.id, kind: "browser", name: id, command: "open", codeSha: "test",
        exitCode: 0, goalRevision: 1, createdAt: task.createdAt,
        output: JSON.stringify({ results: ["page ready"], screenshot: join(reports, id + ".png"), url: "http://localhost" }) });
    }
    store.check({ id: "check-private", taskId: task.id, kind: "test", name: "build", command: "build", codeSha: "test",
      exitCode: 0, goalRevision: 1, createdAt: task.createdAt, output: secret });
    await writeFile(join(reports, "browser-1.png"), bytes);
    for (let i = store.taskExportEvents(task.id).length; i < 800; i++) {
      store.event({ taskId: task.id, actorId: store.lastSeq % 2 ? "worker-a" : "worker-b", kind: "tool", summary: "action" });
    }
    const seq = store.lastSeq;
    const taskBeforeExport = store.task(task.id);
    const response = await request([task.id, other.id]);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/zip");
    expect(response.headers["content-disposition"]).toMatch(/^attachment; filename="pidone-tasks-\d{8}T\d{6}Z\.zip"$/);
    const files = unzipSync(response.rawPayload);
    const read = (name: string) => strFromU8(files[task.id + "/" + name]!);
    expect(Object.keys(files).join("\n")).not.toContain(secret);
    for (const content of Object.values(files)) {
      expect(Buffer.from(content).includes(secret)).toBe(false);
    }
    const data: TaskView = JSON.parse(read("task.json"));
    expect(data.prototypes).toEqual([prototype, missingPrototype]);
    const prototypePath = data.prototypes![0]!.path;
    expect(read(prototypePath + "index.html")).toBe(html);
    expect(read(prototypePath + "style.css")).toBe(style);
    expect(read(prototypePath + "assets/check.svg")).toBe(icon);
    expect(read("missing-files.txt")).toContain(missingPrototype.path + ": PROTOTYPE_UNAVAILABLE");
    expect(data.events.map(e => e.seq)).toEqual(store.taskExportEvents(task.id).map(e => e.seq));
    expect(data.events).toHaveLength(800);
    expect(store.eventList(task.id)).toHaveLength(500);
    expect(data.executions.map(e => e.assignment).sort()).toEqual(["worker-a", "worker-b"]);
    expect(data.events.slice(-2).map(e => e.actorId).sort()).toEqual(["worker-a", "worker-b"]);
    expect(data.executions[0]?.thinkingLevel).toBeNull();
    const msgs: Message[] = JSON.parse(read("messages.json"));
    expect(msgs.map(m => m.content)).toEqual(expect.arrayContaining(["proposal", "confirmation", "clarify", "answer", "delivery"]));
    expect(read("messages.json")).not.toMatch(/other-secret|unattributed-secret|private-session-file/);
    expect(JSON.parse(read("previews/" + preview.messageId + ".json")).variants[0].content).toContain("Prototype");
    expect(data.artifacts.tasks).toEqual(["artifacts/tasks.md"]);
    expect(read("artifacts/tasks.md")).toContain("verify export");
    for (const path of ["attachments/A-aa/image.png", "attachments/A-bb/image.png", "reports/browser-1.png"]) {
      expect(Buffer.from(files[task.id + "/" + path]!)).toEqual(bytes);
    }
    expect(read("missing-files.txt")).toMatch(/external.md/);
    expect(read("missing-files.txt")).toContain("browser-2");
    expect(read("missing-files.txt")).toContain("A-dd: PROTECTED_MATERIAL");
    expect(files[task.id + "/artifacts/external.md"]).toBeUndefined();
    const protectedName = msgs.flatMap(m => m.attachments).find(a => a.id === "A-cc")?.name;
    expect(read("attachments/A-cc/" + protectedName)).toBe("safe");
    const offlineAttachment = msgs.find(m => m.id === attachedMessage.id)?.attachments[0];
    expect(offlineAttachment?.id).toBe(attachmentId);
    expect(read("attachments/" + attachmentId + "/" + offlineAttachment?.name)).toBe("offline notes");
    expect(msgs.find(m => m.id === proposalMessage.id)?.proposal?.attachments?.[0]?.name).toBe(offlineAttachment?.name);
    expect(data.events.find(e => (e.data.message as Message | undefined)?.id === attachedMessage.id)?.data.message)
      .toMatchObject({ attachments: [offlineAttachment] });
    expect(store.attachment(attachmentId).name).toBe(originalName);
    const monitor: TaskMonitorView = JSON.parse(read("monitor.json"));
    expect(monitor.taskId).toBe(task.id);
    const queried = await app.inject({ method: "GET", url: `/api/projects/P-000000000001/tasks/${task.id}/monitor`, headers });
    expect(queried.statusCode).toBe(200);
    const query = queried.json<TaskMonitorView>();
    expect(monitor.usage).toEqual(query.usage);
    expect(monitor.executions.map(row => row.modelActivity)).toEqual(query.executions.map(row => row.modelActivity));
    expect(monitor.executions.find(row => row.id === "worker-a")?.modelActivity?.attempts).toMatchObject([
      { outcome: "disconnect", lastProgressKind: "reasoning", state: "ended" },
    ]);
    expect(monitor.executions.find(row => row.id === "worker-b")?.modelActivity?.collection).toBe("unrecorded");
    const check = data.checks.find(c => c.id === "browser-1")!;
    const report = JSON.parse(check.output);
    expect(report).toEqual({ results: ["page ready"], screenshot: "reports/browser-1.png", url: "http://localhost" });
    expect(Buffer.from(files[task.id + "/" + report.screenshot]!)).toEqual(bytes);
    expect(data.events.find(e => (e.data.check as typeof check | undefined)?.id === check.id)?.data.check).toEqual(check);
    expect(monitor.delivery.checks.find(c => c.id === check.id)).toEqual(check);
    expect(store.checks(task.id).find(c => c.id === check.id)?.output).toContain(reports);
    expect(Object.keys(files).filter(k => k.startsWith(other.id + "/")).sort()).toEqual(
      ["messages.json", "monitor.json", "task.json"].map(k => other.id + "/" + k));
    expect(store.lastSeq).toBe(seq);
    expect(store.task(task.id)).toEqual(taskBeforeExport);
    store.setTaskDeleted(other.id, new Date().toISOString());
    expect((await request([task.id, other.id])).statusCode).toBe(409);
    expect((await request(["T-unknown"])).statusCode).toBe(404);
    expect((await request([])).statusCode).toBe(400);
    await writeFile(cfg.globalModelSettingsFile, "unreadable model settings");
    const unavailable = await request([task.id]);
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json().code).toBe("MODEL_SETTINGS_UNAVAILABLE");
    expect(await readFile(cfg.globalModelSettingsFile, "utf8")).toBe("unreadable model settings");
  } finally {
    await runtime.close();
    await app.close();
    store.close();
  }
});

it("names task exports with the request's UTC second", async () => {
  const project = await tempDir();
  const cfg = testConfig(project, await tempDir(), 4310);
  const store = new Store(join(cfg.dataDir, "export-name.sqlite"));
  const runtime = new Runtime(cfg, store, controlledFactory(cfg, store, async () => "").factory);
  const app = await buildServer(cfg, store, { logger: false, snapshot: () => runtime.snapshot() });
  registerRuntimeRoutes(app, runtime);
  const headers = { host: "localhost:4310", origin: "http://localhost:4310" };
  const task = store.insertTask(taskFixture(store));
  const request = (taskIds: string[]) => app.inject({ method: "POST", url: "/api/projects/P-000000000001/tasks/export", headers, payload: { taskIds } });
  const disposition = (response: { headers: Record<string, unknown> }) => String(response.headers["content-disposition"]);
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-08-09T14:23:05Z") });
  try {
    const first = await request([task.id]);
    expect(first.statusCode).toBe(200);
    expect(disposition(first)).toBe('attachment; filename="pidone-tasks-20260809T142305Z.zip"');
    expect(Object.keys(unzipSync(first.rawPayload)).some(name => name.startsWith(task.id + "/"))).toBe(true);

    // Exports within the same second keep one name; browsers resolve duplicates.
    const sameSecond = await request([task.id]);
    expect(sameSecond.statusCode).toBe(200);
    expect(disposition(sameSecond)).toBe(disposition(first));

    vi.setSystemTime(new Date("2026-08-09T14:23:06Z"));
    const later = await request([task.id]);
    expect(later.statusCode).toBe(200);
    expect(disposition(later)).toBe('attachment; filename="pidone-tasks-20260809T142306Z.zip"');
    expect([disposition(later), disposition(first)].sort()).toEqual([disposition(first), disposition(later)]);

    vi.setSystemTime(new Date("2026-08-09T14:23:04Z"));
    const earlier = await request([task.id]);
    expect([disposition(later), disposition(first), disposition(earlier)].sort()).toEqual(
      [disposition(earlier), disposition(first), disposition(later)]);

    // Failed exports keep the existing error contract without a suggested name.
    const rejected = await request(["T-unknown"]);
    expect(rejected.statusCode).toBe(404);
    expect(rejected.headers["content-disposition"]).toBeUndefined();
  } finally {
    vi.useRealTimers();
    await runtime.close();
    await app.close();
    store.close();
  }
});
