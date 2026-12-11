import { expect, it } from "vitest";
import { Store } from "../src/server/store.js";
import { taskFixture, tempDir, testConfig } from "./helpers.js";
import { loadSettings } from "../src/server/config.js";
import { controlledFactory } from "./fakes.js";
import { Runtime } from "../src/server/runtime.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";

it("derives current original cards independently from history and validates lifecycle", () => {
  const store = new Store(":memory:");
  try {
    const a = store.createSession("A"), b = store.createSession("B");
    const old = store.askQuestion(a.id, "old", { kind: "text" }, { type: "attention", taskId: null });
    const scope = store.askQuestion(a.id, "scope", { kind: "action", purpose: "task-scope", options: [{ id: "yes", label: "yes" }] }, { type: "attention", taskId: null });
    const other = store.askQuestion(b.id, "other", { kind: "text" }, { type: "normal", taskId: null });
    expect(store.pendingMainActions().map(x => x.id).sort()).toEqual([scope.id, other.id].sort());
    expect(store.messageCenter().history.map(x => x.id)).toContain(old.id);
    store.answerQuestion(a.id, scope.id, "按此范围拟提案");
    const proposal = { id: "P-123", title: "public title", goal: "private details", criteria: ["ok"], review: { scopeId: scope.id, changeName: "task-test", files: [] } };
    store.publishProposal(a.id, "details", proposal);
    const original = store.messages(a.id).find(m => m.proposal?.id === proposal.id)!;
    expect(store.pendingMainActions().find(x => x.id === original.id)).toMatchObject({ kind: "proposal", summary: "public title" });
    store.askQuestion(a.id, "new scope", { kind: "text", purpose: "task-scope" }, { type: "attention", taskId: null });
    expect(store.pendingMainActions().some(x => x.id === original.id)).toBe(false);
    const task = store.insertTask(taskFixture(store));
    const goal = { id: "P-456", title: "goal", goal: "body", criteria: ["ok"], taskId: task.id, baseRevision: task.goalRevision };
    store.publishProposal(a.id, "goal", goal);
    const card = store.messages(a.id).find(m => m.proposal?.id === goal.id)!;
    store.message(a.id, "system", "retry", { proposal: goal });
    expect(store.pendingMainActions().some(x => x.id === card.id)).toBe(true);
    store.raw.prepare("UPDATE tasks SET goalRevision = goalRevision + 1 WHERE id = ?").run(task.id);
    expect(store.pendingMainActions().some(x => x.id === card.id)).toBe(false);
    store.answerQuestion(b.id, other.id, "done");
    expect(store.pendingMainActions().some(x => x.id === other.id)).toBe(false);
  } finally { store.close(); }
});

it("pages stable Main history without crowding out old pending cards or leaking non-public records", () => {
  const store = new Store(":memory:");
  try {
    const main = store.createSession("Main");
    const pending = store.askQuestion(main.id, "pending", { kind: "text" }, { type: "attention", taskId: null });
    const task = store.insertTask(taskFixture(store));
    const taskSession = store.createSession("Task", task.id);
    store.message(taskSession.id, "assistant", "hidden", { type: "attention", taskId: null });
    store.message(main.id, "system", "hidden", { type: "attention", taskId: null });
    store.message(main.id, "assistant", "normal", { type: "normal", taskId: null });
    for (let i = 0; i < 75; i++) store.message(main.id, "assistant", `notice ${i}`, { type: i % 2 ? "attention" : "completion" });
    store.raw.prepare("UPDATE messages SET createdAt = ? WHERE id != ?").run("2026-01-01T00:00:00.000Z", pending.id);
    const ids: string[] = []; let cursor: string | undefined;
    do {
      const page = store.messageCenter(cursor);
      expect(page.pending.map(x => x.id)).toEqual([pending.id]);
      ids.push(...page.history.map(x => x.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(ids).toHaveLength(75);
    expect(new Set(ids).size).toBe(75);
    expect(ids).toEqual([...ids].sort().reverse());
  } finally { store.close(); }
});

it("serves the project API with origin and cursor validation", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(":memory:"), controlled = controlledFactory(config, store, async () => "ok");
  const runtime = new Runtime(config, store, controlled.factory);
  const app = await buildServer(config, store, { logger: false, snapshot: () => runtime.snapshot() });
  registerRuntimeRoutes(app, runtime);
  const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
  try {
    const session = store.sessions()[0]!;
    const question = store.askQuestion(session.id, "question", { kind: "text" }, { type: "attention", taskId: null });
    expect((await app.inject({ url: "/api/projects/P-000000000001/snapshot", headers })).json()).toMatchObject({ hasPendingMainActions: true, pendingMainActionIds: [question.id] });
    const response = await app.inject({ url: "/api/projects/P-000000000001/message-center", headers });
    expect(response.statusCode).toBe(200);
    expect(response.json().pending[0]).toMatchObject({ id: question.id, sessionId: session.id });
    expect((await app.inject({ url: "/api/projects/P-000000000001/message-center?cursor=garbage", headers })).statusCode).toBe(400);
    expect((await app.inject({ url: "/api/projects/P-000000000001/message-center?other=1", headers })).statusCode).toBe(400);
    expect((await app.inject({ url: "/api/projects/P-000000000001/message-center", headers: { ...headers, origin: "https://untrusted.example" } })).statusCode).toBe(403);
  } finally { await runtime.close(); await app.close(); store.close(); }
});
