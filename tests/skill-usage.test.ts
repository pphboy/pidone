import { expect, it, vi } from "vitest";
import { join } from "node:path";
import { createAgentSession, ModelRuntime, type AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { AgentFactory } from "../src/server/agents.js";
import { loadSettings } from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import { taskFixture, tempDir, testConfig } from "./helpers.js";
import { waitFor } from "./fakes.js";

it("records only accepted task SDK prompt and successful managed main-file reads, persisting without backfill", async () => {
  const root = await tempDir(), config = testConfig(root, await tempDir(), 4310), store = new Store(":memory:");
  await loadSettings(config);
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  models.registerProvider("offline", { baseUrl: "http://127.0.0.1:9", apiKey: "offline", api: "anthropic-messages", models: [{ id: "offline", name: "offline", reasoning: false, input: ["text"], contextWindow: 32000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  let listener!: (event: AgentSessionEvent) => void;
  const create: typeof createAgentSession = async options => {
    const result = await createAgentSession(options);
    vi.spyOn(result.session, "subscribe").mockImplementation(fn => { listener = fn; return () => {}; });
    return result;
  };
  const factory = new AgentFactory(config, store, create, { models, provider: "offline", model: "offline" });
  const skill = await factory.resources.createSkill({ name: "evidence-skill", description: "Evidence skill." });
  await factory.resources.setRoleSkill("worker", skill.id, true, skill.selectionVersion);
  const task = store.insertTask(taskFixture(store)), other = store.insertTask(taskFixture(store));
  const session = store.createSession("Task", task.id);
  const actor = await factory.createActor({ role: "worker", taskId: task.id, sessionId: session.id, name: "Worker A", cwd: root, tools: [] });
  const emit = (event: unknown) => listener(event as AgentSessionEvent);
  const main = join(actor.resources!.skillDirs[0]!, "SKILL.md");
  const read = (id: string, path: string, error = false, accepted = true, text = "result") => {
    emit({ type: "tool_execution_start", toolName: "read", toolCallId: id, args: { path } });
    const message = { role: "toolResult" as const, toolName: "read", toolCallId: id, content: [{ type: "text" as const, text }], isError: error, timestamp: Date.now() };
    emit({ type: "message_end", message });
    if (accepted) actor.sdk.sessionManager.appendMessage(message);
  };
  read("fail", main, true);
  read("unaccepted", main, false, false);
  read("other", join(root, "other.md"));
  read("diagnostic", main, false, true, "[Line 1 is 60KB, exceeds 50KB limit. Use bash: sed -n '1p' SKILL.md | head -c 51200]");
  read("empty", main, false, true, "");
  actor.trackSkillPrompt("prompt text", [{ id: skill.id, name: skill.name }]);
  const unaccepted = { role: "user" as const, content: "prompt text", timestamp: Date.now() };
  emit({ type: "message_end", message: unaccepted });
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(store.skillUsage(task.id).records).toEqual([]);
  // An unaccepted message must not leave a reference for a later identical message.
  const stale = { role: "user" as const, content: "prompt text", timestamp: Date.now() };
  emit({ type: "message_end", message: stale });
  actor.sdk.sessionManager.appendMessage(stale);
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(store.skillUsage(task.id).records).toEqual([]);
  store.raw.prepare("DELETE FROM skill_usage_collection WHERE taskId=?").run(task.id);
  actor.trackSkillPrompt("prompt text", [{ id: skill.id, name: skill.name }]);
  const accepted = { role: "user" as const, content: "prompt text", timestamp: Date.now() };
  emit({ type: "message_end", message: accepted });
  actor.sdk.sessionManager.appendMessage(accepted);
  read("ok", main);
  await waitFor(() => store.skillUsage(task.id).records.length === 2);
  expect(store.skillUsage(task.id).records).toEqual(expect.arrayContaining([
    expect.objectContaining({ skillId: skill.id, skillName: skill.name, source: "prompt", memberId: actor.record.id, role: "worker" }),
    expect.objectContaining({ skillId: skill.id, source: "read", memberName: "Worker A" }),
  ]));
  const delegated = { role: "user" as const, content: "delegated input", timestamp: Date.now() };
  actor.trackSkillPrompt(delegated.content, [skill], "delegation");
  await actor.abort();
  emit({ type: "message_end", message: delegated });
  await Promise.resolve();
  expect(store.skillUsage(task.id).records.filter(r => r.source === "delegation")).toEqual([]);

  const second = await factory.createActor({ role: "worker", taskId: task.id, sessionId: session.id, name: "Worker B", cwd: root, tools: [] });
  second.trackSkillPrompt(delegated.content, [skill, skill], "delegation");
  emit({ type: "message_end", message: delegated });
  second.sdk.sessionManager.appendMessage(delegated);
  emit({ type: "message_end", message: delegated });
  emit({ type: "message_end", message: { role: "assistant", content: [], stopReason: "error", errorMessage: "Upstream failed" } });
  await waitFor(() => store.skillUsage(task.id).records.length === 3);
  expect(store.skillUsage(task.id).records.filter(r => r.source === "delegation")).toEqual([
    expect.objectContaining({ skillId: skill.id, memberId: second.record.id, memberName: "Worker B" }),
  ]);
  second.dispose();
  expect(store.skillUsage(task.id).collected).toBe(true);
  expect(store.skillUsage(other.id)).toEqual({ collected: true, records: [] });
  store.raw.prepare("DELETE FROM skill_usage_collection WHERE taskId=?").run(other.id);
  expect(store.skillUsage(other.id)).toEqual({ collected: false, records: [] });
  store.purgeTaskRecords(task.id);
  store.recordSkillUsage(task.id, "late", skill, "read", actor.record);
  expect(store.raw.prepare("SELECT * FROM skill_usage WHERE taskId=?").all(task.id)).toEqual([]);
  expect(store.raw.prepare("SELECT * FROM skill_usage_collection WHERE taskId=?").all(task.id)).toEqual([]);
  actor.dispose(); store.close();
});
