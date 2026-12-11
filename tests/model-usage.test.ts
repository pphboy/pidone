import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { Store } from "../src/server/store.js";
import { ProjectUsageCollector, projectModelUsage, recordModelUsage } from "../src/server/model-usage.js";
import { extractMonitorTotals } from "../src/server/monitor.js";
import { taskFixture } from "./helpers.js";

const identity = { provider: "pidone-MC-one", modelId: "model", api: "openai-completions", baseUrl: "https://example.test" };
const usage = { input: 20, output: 4, cacheRead: 10, cacheWrite: 5, totalTokens: 39, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const entry = (id: string) => ({ id, type: "message", parentId: null, timestamp: "now", message: { role: "assistant", provider: identity.provider, model: identity.modelId, usage, content: [], api: identity.api, stopReason: "error", timestamp: 0 } }) as SessionEntry;

describe("project model usage", () => {
  it("records formal entries once across resampling and agent reconstruction, including failed calls", () => {
    const store = new Store(":memory:");
    const entries = [entry("old")];
    const session = { getEntries: () => entries, getSessionId: () => "sdk" };
    const collector = new ProjectUsageCollector(store, "exec1", null, identity, session);
    entries.push(entry("new")); collector.sample(); collector.sample();
    const rebuilt = new ProjectUsageCollector(store, "exec2", null, identity, session);
    rebuilt.sample();
    const result = projectModelUsage(store, null);
    expect(result.total).toBe(39);
    expect(result.models[0]!.main).toEqual({ total: 39, cacheRead: 10, cacheWrite: 5, hitRate: 10 * 100 / 35 });
    expect(result.models[0]!.tasks).toEqual([]);
  });
  it("retains formally appended aborted and retry attempt usage once after SQLite reopen", () => {
    const dir = mkdtempSync(join(tmpdir(), "pidone-usage-"));
    const path = join(dir, "project.sqlite");
    try {
      const store = new Store(path);
      const session = SessionManager.inMemory();
      const collector = new ProjectUsageCollector(store, "execution", null, identity, session);
      const message = (entry("template") as Extract<SessionEntry, { type: "message" }>).message;
      if (message.role !== "assistant") throw new Error("expected assistant fixture");
      // These are SDK session entries, not an exercised upstream abort or retry loop.
      const abortedId = session.appendMessage({ ...message, stopReason: "aborted" });
      collector.sample();
      session.appendMessage({ ...message, stopReason: "error" }); // failed retry attempt
      collector.sample();
      session.appendMessage({ ...message, stopReason: "stop" }); // successful retry
      collector.sample(); collector.sample();
      expect(projectModelUsage(store, null).total).toBe(117);
      const sessionId = session.getSessionId();
      store.close();

      const reopened = new Store(path);
      try {
        expect(projectModelUsage(reopened, null).models[0]!.main).toEqual({ total: 117, cacheRead: 30, cacheWrite: 15, hitRate: 30 * 100 / 105 });
        // A repeated notification after restart cannot insert the same session entry again.
        recordModelUsage(reopened, { ...identity, sessionId, entryId: abortedId, executionId: "recreated", taskId: null, input: 20, output: 4, cacheRead: 10, cacheWrite: 5 });
        expect(projectModelUsage(reopened, null).total).toBe(117);
      } finally { reopened.close(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("does not project an old snapshot even when its execution has a managed model label", () => {
    // The old monitor sums nested usage records from a different provider into
    // the same snapshot. Its execution.model therefore cannot prove attribution.
    const nested = { id: "nested", type: "usage", parentId: null, timestamp: "now", kind: "cache_warm", provider: "other", model: "other", usage } as SessionEntry;
    const snapshot = extractMonitorTotals([entry("assistant"), nested], new Set());
    expect(snapshot.input).toBe(40);
    const store = new Store(":memory:");
    const task = store.insertTask(taskFixture(store));
    store.putExecution({ id: "legacy", taskId: task.id, sessionId: task.originMainSessionId, role: "worker", name: "worker", model: `${identity.provider}/${identity.modelId}`, thinkingLevel: "low", status: "completed", assignment: "", result: null, createdAt: "2024-01-01", updatedAt: "2024-01-01" });
    store.saveMonitorSnapshot({ executionId: "legacy", taskId: task.id, sessionId: task.originMainSessionId, baselineEntryId: null, startedAt: "2024-01-01", sampledAt: "2024-01-01", finishedAt: "2024-01-01", ...snapshot, contextTokens: null, contextWindow: null, contextSampledAt: null, incomplete: false });
    expect(projectModelUsage(store, null).total).toBeNull();
  });
  it("uses the observed SDK model at each switch, and refuses an unobserved endpoint", () => {
    const store = new Store(":memory:");
    const entries: SessionEntry[] = [];
    const collector = new ProjectUsageCollector(store, "e", null, identity, { getEntries: () => entries, getSessionId: () => "s" });
    const switched = { ...identity, provider: "pidone-MC-two", modelId: "other", baseUrl: "https://other.test" };
    entries.push(entry("first"));
    entries.push({ type: "model_change", id: "change", parentId: null, timestamp: "now", provider: switched.provider, modelId: switched.modelId });
    collector.modelChanged("change", switched);
    entries.push({ ...entry("second"), message: { ...(entry("second") as any).message, provider: switched.provider, model: switched.modelId } } as SessionEntry);
    entries.push({ type: "model_change", id: "unknown", parentId: null, timestamp: "now", provider: identity.provider, modelId: identity.modelId });
    entries.push(entry("unattributed"));
    collector.sample(); collector.sample();
    expect(projectModelUsage(store, null).total).toBe(78);
    expect(projectModelUsage(store, null).models.map(m => m.modelId).sort()).toEqual(["model", "other"]);
  });
  it("aggregates SDK-normalized OpenAI and Anthropic cache fixtures with weighted hit rates", () => {
    // Raw API shapes: OpenAI prompt_tokens includes cached_tokens; Anthropic
    // input_tokens excludes cache_read_input_tokens and cache_creation_input_tokens.
    // See platform.openai.com/docs/api-reference/chat/object and
    // platform.claude.com/docs/en/api/projects/P-000000000001/messages. Fixtures below represent the
    // corresponding pi-ai normalized values, not a live SDK conversion.
    const openaiRaw = { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 80 } };
    const anthropicRaw = { input_tokens: 800, output_tokens: 30, cache_read_input_tokens: 100, cache_creation_input_tokens: 100 };
    const normalized = [
      { input: 20, output: 20, cacheRead: 80, cacheWrite: 0 },
      { input: 800, output: 30, cacheRead: 100, cacheWrite: 100 },
    ];
    expect(normalized[0]!.input + normalized[0]!.cacheRead).toBe(openaiRaw.prompt_tokens);
    expect(normalized[0]!.cacheRead).toBe(openaiRaw.prompt_tokens_details.cached_tokens);
    expect(normalized[0]!.output).toBe(openaiRaw.completion_tokens);
    expect(normalized[1]).toEqual({ input: anthropicRaw.input_tokens, output: anthropicRaw.output_tokens, cacheRead: anthropicRaw.cache_read_input_tokens, cacheWrite: anthropicRaw.cache_creation_input_tokens });
    const store = new Store(":memory:");
    try {
      normalized.forEach((values, index) => recordModelUsage(store, { ...identity, ...values, sessionId: "s", entryId: String(index), executionId: "e", taskId: null }));
      const result = projectModelUsage(store, null);
      expect(result.total).toBe(1150);
      expect(result.models[0]!.usage).toEqual({ total: 1150, cacheRead: 180, cacheWrite: 100, hitRate: 180 * 100 / 1100 });
      expect(result.models[0]!.usage.hitRate).not.toBe((80 + 10) / 2);
    } finally { store.close(); }
  });
  it("keeps Main separate from sorted tasks, retaining trash and purging deleted usage", () => {
    const store = new Store(":memory:");
    try {
      const small = store.insertTask(taskFixture(store, { title: "small" }));
      const large = store.insertTask(taskFixture(store, { title: "large" }));
      const add = (id: string, taskId: string | null, input: number, cacheRead: number) => recordModelUsage(store, { ...identity, sessionId: "s", entryId: id, executionId: "e", taskId, input, output: 0, cacheRead, cacheWrite: 0 });
      add("main", null, 900, 100);
      add("small", small.id, 10, 10);
      add("large", large.id, 90, 10);
      recordModelUsage(store, { ...identity, modelId: "less", sessionId: "s", entryId: "other", executionId: "e", taskId: null, input: 1, output: 0, cacheRead: 0, cacheWrite: 0 });
      store.setTaskDeleted(large.id, "2024-01-01");
      let result = projectModelUsage(store, null);
      expect(result.models.map(model => model.modelId)).toEqual(["model", "less"]);
      expect(result.models[0]!.main?.total).toBe(1000);
      expect(result.models[0]!.tasks.map(task => [task.title, task.usage.total])).toEqual([["large", 100], ["small", 20]]);
      store.purgeTaskRecords(large.id);
      result = projectModelUsage(store, null);
      expect(result.models[0]!.tasks.map(task => task.title)).toEqual(["small"]);
      expect(result.total).toBe(1021);
      expect(store.raw.prepare("SELECT COUNT(*) AS n FROM project_model_usage WHERE taskId = ?").get(large.id)).toEqual({ n: 0 });
    } finally { store.close(); }
  });
  it("isolates stores, distinguishes endpoint versions, and does not expose endpoint", () => {
    const first = new Store(":memory:"); const second = new Store(":memory:");
    const record = { ...identity, sessionId: "s", entryId: "a", executionId: "e", taskId: null, input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
    recordModelUsage(first, record);
    recordModelUsage(first, { ...record, entryId: "b", baseUrl: "https://private.example" });
    expect(projectModelUsage(first, null).models).toHaveLength(2);
    expect(JSON.stringify(projectModelUsage(first, null))).not.toContain("https://");
    expect(projectModelUsage(second, null)).toEqual({ total: null, models: [] });
  });
});
