import { describe, it, expect } from "vitest";
import {
  buildMonitorView,
  ExecutionMonitorCollector,
  extractMonitorTotals,
  type MonitorSession,
} from "../src/server/monitor.js";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Usage } from "@earendil-works/pi-ai";
import {
  Store,
  newId,
  now,
  type ExecutionMonitorSnapshot,
} from "../src/server/store.js";
import type {
  Execution,
  MonitorDelivery,
  Task,
} from "../src/shared/contracts.js";
import { taskFixture } from "./helpers.js";

const delivery = (patch: Partial<MonitorDelivery> = {}): MonitorDelivery => ({
  files: [],
  filesComplete: true,
  filesNote: null,
  checks: [],
  currentSha: null,
  goalRevision: 1,
  result: null,
  status: "running",
  ...patch,
});

function execution(
  store: Store,
  task: Task,
  patch: Partial<Execution> = {},
): Execution {
  const value: Execution = {
    id: newId("W"),
    taskId: task.id,
    sessionId: task.originMainSessionId,
    role: "worker",
    name: "Coder",
    model: "test/model",
    thinkingLevel: "high",
    status: "completed",
    assignment: "Code",
    result: "done",
    createdAt: new Date(Date.now() - 10_000).toISOString(),
    updatedAt: now(),
    ...patch,
  };
  store.putExecution(value);
  return value;
}
function usage(
  store: Store,
  task: Task,
  execution: Execution,
  values: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite?: number;
    reasoning?: number | null;
  },
  patch: Partial<ExecutionMonitorSnapshot> = {},
) {
  store.saveMonitorSnapshot({
    executionId: execution.id,
    taskId: task.id,
    sessionId: execution.sessionId,
    baselineEntryId: null,
    latestEntryId: "entry",
    startedAt: execution.createdAt,
    sampledAt: now(),
    finishedAt: execution.updatedAt,
    input: values.input,
    output: values.output,
    cacheRead: values.cacheRead,
    cacheWrite: values.cacheWrite ?? 0,
    reasoning: values.reasoning === undefined ? 10 : values.reasoning,
    sources: 1,
    compactions: 0,
    contextTokens: 1000,
    contextWindow: 32000,
    contextSampledAt: now(),
    incomplete: false,
    ...patch,
  });
  return execution;
}

const usageValue = (
  patch: Partial<Usage> = {},
): Usage => ({
  input: 100,
  output: 20,
  cacheRead: 300,
  cacheWrite: 10,
  reasoning: 0,
  totalTokens: 430,
  cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, total: 4 },
  ...patch,
});
const entry = (
  id: string,
  type: string,
  patch: Record<string, unknown> = {},
): SessionEntry =>
  ({ id, parentId: null, timestamp: now(), type, ...patch }) as SessionEntry;
const assistant = (id: string, usage: Usage, stopReason = "stop") =>
  entry(id, "message", {
    message: {
      role: "assistant",
      content: [{ type: "text", text: "private body" }],
      usage,
      stopReason,
    },
  });
const toolResult = (id: string, usage: Usage) =>
  entry(id, "message", {
    message: {
      role: "toolResult",
      toolCallId: "call",
      toolName: "bash",
      content: [{ type: "text", text: "private output" }],
      usage,
      isError: false,
    },
  });

describe("monitor usage extraction", () => {
  it("counts formal assistant, tool-result, usage, compaction and branch-summary records once", () => {
    const entries = [
      assistant("e1", usageValue({ reasoning: 5 })),
      toolResult("e2", usageValue({ input: 1, output: 2, cacheRead: 0 })),
      entry("e3", "usage", {
        kind: "cache_warm",
        provider: "p",
        model: "m",
        usage: usageValue({ input: 3, output: 4, cacheRead: 0 }),
      }),
      entry("e4", "compaction", {
        summary: "private summary",
        firstKeptEntryId: "e1",
        tokensBefore: 10,
        usage: usageValue({ input: 5, output: 6, cacheRead: 0 }),
      }),
      entry("e5", "branch_summary", {
        fromId: "e1",
        summary: "private branch summary",
        usage: usageValue({ input: 7, output: 8, cacheRead: 0 }),
      }),
      assistant("e1", usageValue({ reasoning: 5 }), "error"),
    ];
    const totals = extractMonitorTotals(entries, new Set());
    expect(totals.sources).toBe(5);
    expect(totals.compactions).toBe(1);
    expect(totals.input).toBe(116);
    expect(totals.output).toBe(40);
    expect(totals.cacheRead).toBe(300);
    expect(totals.cacheWrite).toBe(50);
    expect(totals.reasoning).toBe(5);
    expect(totals.latestEntryId).toBe("e5");
    expect(Object.keys(totals).sort()).toEqual([
      "cacheRead",
      "cacheWrite",
      "compactions",
      "input",
      "latestEntryId",
      "output",
      "reasoning",
      "sources",
    ]);
    expect(JSON.stringify(totals)).not.toContain("private");
    expect(JSON.stringify(totals)).not.toContain("cost");
  });

  it("keeps valid usage from failed or aborted calls and skips all-zero placeholders", () => {
    const totals = extractMonitorTotals(
      [
        assistant("failed", usageValue({ input: 50, output: 5 }), "error"),
        assistant("aborted", usageValue({ input: 10, output: 1 }), "aborted"),
        assistant(
          "placeholder",
          usageValue({
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
          }),
        ),
      ],
      new Set(),
    );
    expect(totals.sources).toBe(2);
    expect(totals.input).toBe(60);
    expect(totals.output).toBe(6);
  });

  it("keeps missing reasoning unknown and real zero cache as zero", () => {
    const totals = extractMonitorTotals(
      [
        assistant("known", usageValue({ reasoning: 0, cacheRead: 0 })),
        toolResult("unknown", usageValue({ reasoning: undefined, cacheRead: 5 })),
      ],
      new Set(),
    );
    expect(totals.reasoning).toBeNull();
    expect(totals.cacheRead).toBe(5);
  });

  it("uses the loaded-session baseline so old entries never join a new execution", () => {
    const old = assistant("old", usageValue({ input: 9000, output: 9000 }));
    const totals = extractMonitorTotals(
      [old, assistant("new", usageValue({ input: 1, output: 2, cacheRead: 0 }))],
      new Set(["old"]),
    );
    expect(totals.sources).toBe(1);
    expect(totals.input).toBe(1);
    expect(totals.output).toBe(2);
  });
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
class FakeSession implements MonitorSession {
  entries: SessionEntry[] = [];
  context:
    | { tokens: number | null; contextWindow: number; percent: number | null }
    | undefined = {
    tokens: 1200,
    contextWindow: 32000,
    percent: 3.75,
  };
  constructor(initial: SessionEntry[] = []) {
    this.entries = initial;
  }
  getEntries() {
    return this.entries;
  }
  getSessionId() {
    return "S-sdk";
  }
  getContextUsage() {
    return this.context;
  }
}

describe("execution monitor collector", () => {
  const setup = (initial: SessionEntry[] = []) => {
    const store = new Store(":memory:"),
      task = store.insertTask(taskFixture(store, { status: "running" })),
      run = execution(store, task, { status: "running" }),
      session = new FakeSession(initial),
      collector = new ExecutionMonitorCollector(store, run, session);
    return { store, task, run, session, collector };
  };
  it("records an initial collection boundary and samples entries appended after public notifications", async () => {
    const { store, task, run, session, collector } = setup();
    expect(store.monitorSnapshot(run.id)?.sources).toBe(0);
    expect(
      store
        .eventList(task.id)
        .filter((event) => event.data.monitorChanged),
    ).toEqual([]);
    collector.schedule();
    session.entries.push(assistant("e1", usageValue()));
    await flush();
    expect(store.monitorSnapshot(run.id)).toMatchObject({
      input: 100,
      output: 20,
      cacheRead: 300,
      sources: 1,
      sessionId: "S-sdk",
    });
    expect(buildMonitorView(store, task, delivery()).state).toBe("recorded");
    store.close();
  });
  it("sums multiple rounds without duplicating observed entries", async () => {
    const { store, run, session, collector } = setup();
    session.entries.push(assistant("e1", usageValue({ input: 10, output: 1 })));
    collector.schedule();
    await flush();
    collector.startRun();
    session.entries.push(assistant("e2", usageValue({ input: 20, output: 2 })));
    collector.schedule();
    collector.schedule();
    await flush();
    expect(store.monitorSnapshot(run.id)).toMatchObject({
      input: 30,
      output: 3,
      sources: 2,
    });
    store.close();
  });
  it("keeps loaded-session history out of a new execution", async () => {
    const old = assistant("old", usageValue({ input: 9000, output: 9000 }));
    const { store, run, session, collector } = setup([old]);
    session.entries.push(assistant("new", usageValue({ input: 4, output: 2 })));
    collector.schedule();
    await flush();
    expect(store.monitorSnapshot(run.id)).toMatchObject({
      input: 4,
      output: 2,
      sources: 1,
    });
    store.close();
  });
  it("counts successful compactions and clears occupied context until a new sample", async () => {
    const { store, run, session, collector } = setup();
    session.entries.push(
      entry("c1", "compaction", {
        summary: "private",
        firstKeptEntryId: "old",
        tokensBefore: 1000,
      }),
    );
    session.context = { tokens: null, contextWindow: 32000, percent: null };
    collector.schedule();
    await flush();
    expect(store.monitorSnapshot(run.id)).toMatchObject({
      compactions: 1,
      contextTokens: null,
      contextWindow: 32000,
    });
    expect(store.monitorSnapshot(run.id)?.contextSampledAt).not.toBeNull();
    session.context = { tokens: 800, contextWindow: 32000, percent: 2.5 };
    collector.schedule();
    await flush();
    expect(store.monitorSnapshot(run.id)).toMatchObject({
      compactions: 1,
      contextTokens: 800,
    });
    store.close();
  });
  it("does not count cancelled compression attempts that never append a compaction", async () => {
    const { store, run, session, collector } = setup();
    session.entries.push(assistant("e1", usageValue()));
    collector.schedule();
    await flush();
    expect(store.monitorSnapshot(run.id)?.compactions).toBe(0);
    // A cancelled/failed compaction leaves no formal compaction entry.
    session.entries.push(assistant("e2", usageValue({ input: 1, output: 1 })));
    collector.schedule();
    await flush();
    expect(store.monitorSnapshot(run.id)?.compactions).toBe(0);
    store.close();
  });
  it("freezes the real call end and stops all pending samples after disposal", async () => {
    const { store, run, session, collector } = setup();
    session.entries.push(assistant("e1", usageValue()));
    collector.schedule();
    await flush();
    collector.finishRun();
    const frozen = store.monitorSnapshot(run.id)!;
    expect(frozen.finishedAt).not.toBeNull();
    collector.stop();
    session.entries.push(assistant("late", usageValue({ input: 999 })));
    collector.schedule();
    await flush();
    expect(store.monitorSnapshot(run.id)).toEqual(frozen);
    store.close();
  });
  it("keeps saved values when sampling cannot read the session and marks them incomplete", async () => {
    const { store, run, session, collector } = setup();
    session.entries.push(assistant("e1", usageValue()));
    collector.schedule();
    await flush();
    session.getEntries = () => {
      throw new Error("session unavailable");
    };
    collector.schedule();
    await flush();
    expect(store.monitorSnapshot(run.id)).toMatchObject({
      input: 100,
      sources: 1,
      incomplete: true,
    });
    store.close();
  });
});

describe("task monitor projection", () => {
  it("reconciles the agreed totals and weighted cache rate without double counting reasoning", () => {
    const store = new Store(":memory:"),
      task = store.insertTask(taskFixture(store, { status: "running" })),
      rows = [
        usage(store, task, execution(store, task, { name: "Coder" }), {
          input: 100_000,
          output: 100_000,
          cacheRead: 300_000,
        }),
        usage(store, task, execution(store, task, { name: "Coder" }), {
          input: 100_000,
          output: 240_000,
          cacheRead: 900_000,
        }),
        usage(store, task, execution(store, task, { name: "Reviewer" }), {
          input: 172_000,
          output: 28_000,
          cacheRead: 300_000,
        }),
        usage(
          store,
          task,
          execution(store, task, { name: "Replaced", status: "paused" }),
          { input: 0, output: 2_000, cacheRead: 240_000 },
        ),
      ];
    const view = buildMonitorView(store, task, delivery());
    expect(view.state).toBe("recorded");
    expect(view.coverage).toEqual({ recorded: 4, total: 4, complete: true });
    expect(view.usage).toMatchObject({
      inputTotal: 2_112_000,
      cacheRead: 1_740_000,
      output: 370_000,
      total: 2_482_000,
    });
    expect(view.usage?.reasoning).toBe(40);
    expect(view.usage?.total).toBe(2_482_000);
    expect(view.usage?.hitRate?.toFixed(1)).toBe("82.4");
    expect(view.executions).toHaveLength(4);
    expect(
      view.executions.filter((row) => row.name === "Coder").map((row) => row.id),
    ).toEqual([rows[0]!.id, rows[1]!.id]);
    expect(view.executions.map((row) => row.status)).toEqual([
      "completed",
      "completed",
      "completed",
      "paused",
    ]);
    store.close();
  });

  it("isolates another task and Main while retaining failed members", () => {
    const store = new Store(":memory:"),
      task = store.insertTask(taskFixture(store)),
      other = store.insertTask(taskFixture(store)),
      failed = execution(store, task, { status: "failed", name: "Failed" });
    usage(store, task, failed, { input: 10, output: 5, cacheRead: 3 });
    const main = execution(store, task, {
      taskId: null,
      role: "main",
      name: "Main",
    });
    usage(store, task, main, { input: 9999, output: 9999, cacheRead: 9999 });
    const foreign = execution(store, other, { name: "Foreign" });
    usage(store, other, foreign, {
      input: 50_000,
      output: 50_000,
      cacheRead: 50_000,
    });
    const view = buildMonitorView(store, task, delivery());
    expect(view.executions.map((row) => row.id)).toEqual([failed.id]);
    expect(view.executions[0]?.status).toBe("failed");
    expect(view.usage?.total).toBe(18);
    store.close();
  });

  it("expresses pending, unrecorded and partial coverage without zero filling", () => {
    const store = new Store(":memory:"),
      queued = store.insertTask(taskFixture(store, { status: "queued" }));
    expect(buildMonitorView(store, queued, delivery()).state).toBe(
      "not_started",
    );

    const running = store.insertTask(
      taskFixture(store, { status: "running" }),
    );
    const pending = execution(store, running, { status: "running" });
    store.saveMonitorSnapshot({
      executionId: pending.id,
      taskId: running.id,
      sessionId: pending.sessionId,
      baselineEntryId: null,
      latestEntryId: null,
      startedAt: pending.createdAt,
      sampledAt: now(),
      finishedAt: null,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: null,
      sources: 0,
      compactions: 0,
      contextTokens: null,
      contextWindow: null,
      contextSampledAt: null,
      incomplete: false,
    });
    expect(buildMonitorView(store, running, delivery()).state).toBe("waiting");

    const historical = store.insertTask(
      taskFixture(store, { status: "paused" }),
    );
    execution(store, historical, { status: "paused", name: "Historical" });
    expect(buildMonitorView(store, historical, delivery()).state).toBe(
      "unrecorded",
    );

    const partial = store.insertTask(
      taskFixture(store, { status: "running" }),
    );
    const recorded = execution(store, partial, { name: "Recorded" });
    usage(store, partial, recorded, {
      input: 100,
      output: 50,
      cacheRead: 0,
    });
    execution(store, partial, { name: "Missing", status: "running" });
    const view = buildMonitorView(store, partial, delivery());
    expect(view.state).toBe("partial");
    expect(view.coverage).toEqual({ recorded: 1, total: 2, complete: false });
    expect(view.usage?.total).toBe(150);
    expect(view.usage?.hitRate).toBe(0);
    expect(view.executions.find((row) => row.name === "Missing")).toMatchObject(
      { usage: null, usageStatus: "waiting" },
    );
    expect(view.executions.find((row) => row.name === "Recorded")?.usage)
      .toMatchObject({ cacheRead: 0, hitRate: 0 });
    store.close();
  });

  it("reports incomplete sampling as partial without claiming a complete total", () => {
    const store = new Store(":memory:"),
      task = store.insertTask(taskFixture(store)),
      row = execution(store, task);
    usage(
      store,
      task,
      row,
      { input: 10, output: 5, cacheRead: 0 },
      { incomplete: true },
    );
    const view = buildMonitorView(store, task, delivery());
    expect(view.state).toBe("partial");
    expect(view.coverage).toEqual({ recorded: 1, total: 1, complete: false });
    expect(view.executions[0]?.incomplete).toBe(true);
    expect(view.usage?.total).toBe(15);
    store.close();
  });

  it("keeps a zero denominator uncomputable instead of claiming a hit rate", () => {
    const store = new Store(":memory:"),
      task = store.insertTask(taskFixture(store)),
      row = execution(store, task);
    usage(
      store,
      task,
      row,
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
      { sources: 1 },
    );
    const view = buildMonitorView(store, task, delivery());
    expect(view.usage?.total).toBe(0);
    expect(view.usage?.hitRate).toBeNull();
    expect(view.executions[0]?.usage?.hitRate).toBeNull();
    store.close();
  });

  it("keeps optional reasoning and context unknown when not reported", () => {
    const store = new Store(":memory:"),
      task = store.insertTask(taskFixture(store)),
      row = execution(store, task);
    usage(
      store,
      task,
      row,
      { input: 10, output: 5, cacheRead: 0, reasoning: null },
      { contextTokens: null, contextWindow: null, contextSampledAt: null },
    );
    const view = buildMonitorView(store, task, delivery());
    expect(view.usage?.reasoning).toBeNull();
    expect(view.executions[0]?.usage?.reasoning).toBeNull();
    expect(view.executions[0]?.context).toBeNull();
    expect(view.executions[0]?.compactions).toBe(0);
    store.close();
  });
});
