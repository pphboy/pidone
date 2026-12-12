import { link, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { prepareAttachments, saveAttachmentFiles } from "../src/server/attachments.js";
import { Runtime } from "../src/server/runtime.js";
import { registerSecret, Store } from "../src/server/store.js";
import { controlledFactory, invoke, submitReport, waitFor, type Behavior } from "./fakes.js";
import { taskFixture, tempDir, testConfig } from "./helpers.js";
import rejectedReports from "./fixtures/worker-result-replay.json";
import replay from "./fixtures/worker-review-replay.json";

function item(id: string, dependencies: string[] = [], ownedPaths = [`src/${id}.ts`]) {
  return { id, name: id, assignment: `Implement ${id}`, thinkingLevel: "medium",
    dependencies, ownedPaths, acceptanceCriteria: [`Verify ${id}`], expectedArtifacts: [`${id} output`] };
}
function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { open, wait };
}
function payload(result: Awaited<ReturnType<typeof invoke>>) {
  const first = result.content[0];
  if (first?.type !== "text") throw new Error("Expected tool text");
  return JSON.parse(first.text);
}

async function fixture(worker?: Behavior, taskLead?: Behavior,
  formatReport = (summary: string) => JSON.stringify({ status: "completed", summary })) {
  const root = await tempDir(), dataDir = await tempDir();
  const config = testConfig(root, dataDir, 4310);
  const store = new Store(join(dataDir, "test.sqlite"));
  const gates = new Map<string, ReturnType<typeof gate>>();
  const trace: string[] = [];
  const active = new Set<string>();
  let peak = 0;
  const controlled = controlledFactory(config, store, async (input, text, signal, images) => {
    if (input.role !== "worker") return taskLead ? taskLead(input, text, signal, images) : "Ready";
    const name = input.name;
    trace.push("+" + name);
    active.add(name);
    peak = Math.max(peak, active.size);
    const hold = gate();
    gates.set(name, hold);
    signal.addEventListener("abort", hold.open, { once: true });
    try {
      await hold.wait;
      signal.throwIfAborted();
      const summary = worker ? await worker(input, text, signal, images) : name + " result";
      return JSON.parse(text).workItem ? formatReport(summary) : summary;
    } finally {
      active.delete(name);
      trace.push("-" + name);
    }
  });
  const runtime = new Runtime(config, store, controlled.factory);
  const task = store.insertTask(taskFixture(store, { status: "running", worktree: root, changeRoot: join(root, "plan") }));
  const session = store.createSession(task.title, task.id);
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  await runtime.send(session.id, "Read scope");
  await waitFor(() => controlled.runs.some(run => run.input.role === "taskLead"));
  const lead = controlled.inputs.find(input => input.role === "taskLead")!;
  let closed = false;
  const close = async () => {
    if (!closed) { closed = true; await runtime.close(); }
  };
  onTestFinished(async () => { await close(); store.close(); });
  const call = async (args: unknown) => payload(await invoke(lead, "delegate_worker", args)) as {
    accepted: true; assignmentIds: string[]; goalRevision: number;
  };
  const outcomes = async ({ assignmentIds, goalRevision }: Awaited<ReturnType<typeof call>>) => {
    await waitFor(() => runtime.scope(task.id).workerJobs.size === 0);
    const rows = store.workItemOutcomes(task.id, goalRevision);
    return assignmentIds.map(id => rows.find(row => row.id === id)!);
  };
  const group = (workItems: ReturnType<typeof item>[]) => call({ workItems });
  const running = (...names: string[]) => waitFor(() => names.every(name => active.has(name)));
  function finish(...names: string[]) {
    for (const name of names) {
      const hold = gates.get(name);
      if (!hold) throw new Error("Worker has not started: " + name);
      hold.open();
    }
  }
  return { task, root, dataDir, store, runtime, controlled, lead, call, group, outcomes, trace, active, running, finish, peak: () => peak, close };
}

it("A: runs all three independent Workers before any of them returns", async () => {
  const f = await fixture();
  const job = f.group(["A", "B", "C"].map(name => item(name)));
  await f.running("A", "B", "C");
  expect(f.trace.slice().sort()).toEqual(["+A", "+B", "+C"]);
  expect(f.store.currentActiveWorkers().map(w => w.name).sort()).toEqual(["A", "B", "C"]);
  f.finish("A", "B", "C");
  expect(await f.outcomes(await job)).toHaveLength(3);
  expect(f.trace).toHaveLength(6);
  expect(f.peak()).toBe(3);
});

it("settles the three wrapped incident reports before starting their dependent once", async () => {
  const f = await fixture(async input => replay.reports[Number(input.name)] ??
    JSON.stringify({ status: "completed", summary: "verified" }), undefined, report => report);
  const sources = replay.reports.map((report, i) => {
    expect(() => JSON.parse(report)).toThrow(); // Exact parser used by the incident build.
    return item(String(i));
  });
  const ids = sources.map(input => input.id);
  const job = await f.group([...sources, item("dependent", ids)]);
  await f.running(...ids);
  f.finish(...ids.slice(1));
  await waitFor(() => f.active.size === 1);
  expect(f.trace).not.toContain("+dependent");
  f.finish(ids[0]!);
  await f.running("dependent");
  f.finish("dependent");
  expect((await f.outcomes(job)).map(row => row.status)).toEqual(Array(4).fill("completed"));
  expect(f.trace.filter(entry => entry === "+dependent")).toHaveLength(1);
});

it.each([
  ["", "failed"], ['{"status":"completed","summary":"ok","extra":1}', "failed"],
  ['{"status":"completed","summary":"ok"}\n{"status":"failed","summary":"error"}', "failed"],
  ['example: {"status":"completed","summary":"ok"}', "failed"],
  ['{"status":"failed","summary":"error"}', "failed"], ['{"status":"blocked","summary":"waiting"}', "blocked"],
])("preserves an unfinished report %j and blocks its dependent", async (report, status) => {
  const f = await fixture(async () => report, undefined, body => body);
  const job = await f.group([item("source"), item("dependent", ["source"])]);
  await f.running("source");
  f.finish("source");
  expect(await f.outcomes(job)).toMatchObject([{ status, reason: expect.any(String) }, { status: "blocked" }]);
  expect(f.trace).not.toContain("+dependent");
});

it("accepts a single plain Markdown fence and Windows line endings", async () => {
  const f = await fixture(undefined, undefined, summary =>
    "JSON final report:\r\n\r\n```\r\n" + JSON.stringify({ status: "completed", summary }) + "\r\n```");
  const job = await f.group([item("source")]);
  await f.running("source");
  f.finish("source");
  expect(await f.outcomes(job)).toMatchObject([{ status: "completed", result: "source result" }]);
});

it("keeps the dependent parked when the assigned broader check fails", async () => {
  const f = await fixture(async () => JSON.stringify({ status: "failed", summary: "Required browser suite failed" }),
    undefined, report => report);
  const upstream = { ...item("source"), acceptanceCriteria: ["Pass the browser suite required by the downstream"] };
  const job = await f.group([upstream, item("dependent", ["source"])]);
  await f.running("source");
  expect(f.active.has("dependent")).toBe(false);
  f.finish("source");
  expect(await f.outcomes(job)).toMatchObject([
    { status: "failed", reason: "Required browser suite failed" },
    { status: "blocked", reason: expect.stringContaining("source") },
  ]);
  expect(f.trace).not.toContain("+dependent");
});

it("C: refills each freed slot until five items finish once", async () => {
  const f = await fixture();
  const job = f.group(["A","B","C","D","E"].map(id => item(id)));
  await f.running("A","B","C");
  expect(f.trace.slice().sort()).toEqual(["+A","+B","+C"]);
  f.finish("B");
  await f.running("A","C","D");
  f.finish("D");
  await f.running("A","C","E");
  f.finish("A","C","E");
  const results = await f.outcomes(await job);
  expect(results.map((r: { status: string }) => r.status)).toEqual(Array(5).fill("completed"));
  expect(f.trace.slice(3, 7)).toEqual(["-B","+D","-D","+E"]);
  expect(f.trace).toHaveLength(10);
  expect(f.peak()).toBe(3);
  expect(new Set(f.store.executions(f.task.id).filter(e => e.role === "worker").map(e => e.id)).size).toBe(5);
  await expect(f.runtime.finish(f.task.id, "All workers done")).rejects.toMatchObject({ code: "DELIVERY_NOT_READY" });
});

it("B: one TaskLead delegation carries shared materials and unblocks C while B is running", async () => {
  let dispatch: ReturnType<typeof invoke> | undefined;
  const f = await fixture(async (input, text) => {
    const { scope, workItem, prerequisites } = JSON.parse(text);
    expect(input.cwd).toBe(f.root);
    expect(workItem).not.toHaveProperty("assignment");
    expect({ ...workItem, assignment: JSON.parse(text).assignment }).toEqual(item(input.name, input.name === "C" ? ["A"] : []));
    expect(await readFile(scope.attachments[0].path, "utf8")).toBe("PDD");
    expect(await readFile(scope.attachments[1].path, "utf8")).toBe("SDD");
    expect(await readFile(join(scope.prototypes[0].path, "index.html"), "utf8")).toBe("<main>form</main>");
    expect(await readFile(scope.task.artifacts.tasks[0], "utf8")).toContain("Build form");
    if (input.name === "C") expect(prerequisites).toMatchObject([{ id: "A", result: "A result" }]);
    return input.name + " result";
  }, async (input, text, signal) => {
    if (!text.includes("Dispatch work")) return "Ready";
    const scope = payload(await invoke(input, "read_scope", {}, signal));
    expect(scope.todos).toMatchObject([{ done: false }]);
    for (const file of scope.attachments)
      expect(await readFile(file.path, "utf8")).toBe(file.name.split(".")[0]);
    expect(await readFile(join(scope.prototypes[0].path, "index.html"), "utf8")).toContain("form");
    dispatch = invoke(input, "delegate_worker", { workItems: [item("C", ["A"]), item("A"), item("B")] }, signal);
    return JSON.stringify(payload(await dispatch));
  });
  const files = await prepareAttachments(["PDD","SDD"].map(name => ({
    name: name + ".md", mimeType: "text/plain", data: Buffer.from(name).toString("base64"),
  })));
  await saveAttachmentFiles(f.dataDir, files);
  f.store.message(f.task.originMainSessionId, "user", "Supporting material", { attachments: files });
  const prototype = { type: "prototype" as const, path: `tasks/${f.task.id}/attachments/form-v1/`, title: "Form" };
  await mkdir(join(f.dataDir, prototype.path), { recursive: true });
  await writeFile(join(f.dataDir, prototype.path, "index.html"), "<main>form</main>");
  await mkdir(f.task.changeRoot!);
  const plan = join(f.task.changeRoot!, "tasks.md");
  await writeFile(plan, "- [ ] Build form\n");
  f.store.patchTask(f.task.id, { prototypes: [prototype], attachmentIds: files.map(file => file.id), artifacts: { tasks: [plan] } });
  await f.runtime.send(f.lead.sessionId, "Dispatch work");
  await f.running("A","B");
  expect(f.trace).not.toContain("+C");
  f.finish("A");
  await f.running("B","C");
  f.finish("C","B");
  const results = await f.outcomes(payload(await dispatch!));
  expect(results.every((r: {status: string}) => r.status === "completed")).toBe(true);
  expect(f.trace.slice(2,4)).toEqual(["-A","+C"]);
});

it.each(["src/form", "src/form/view.ts"])("D: serializes %s against the same file while a sibling path runs", async path => {
  const f = await fixture();
  await mkdir(join(f.root, "src", "form"), { recursive: true });
  await mkdir(join(f.root, "src", "format"));
  await writeFile(join(f.root, "src", "form", "view.ts"), "");
  await writeFile(join(f.root, "src", "format", "view.ts"), "");
  const job = f.group([item("A", [], [path]), item("B", [], ["src/./form/view.ts"]), item("C", [], ["src/format"])]);
  await f.running("A","C");
  expect(f.trace).not.toContain("+B");
  f.finish("A");
  await f.running("B","C");
  f.finish("B","C");
  await f.outcomes(await job);
  expect(f.peak()).toBe(2);
});

it("shares slots across calls and grants a legacy assignment exclusive access", async () => {
  const f = await fixture();
  const first = f.group([item("A"), item("B")]);
  await f.running("A","B");
  const second = f.group([item("C"),item("D")]);
  await f.running("C");
  const old = f.call({ name: "legacy", assignment: "review", thinkingLevel: "low" });
  f.finish("C");
  await f.running("A","B","D");
  expect(f.trace).not.toContain("+legacy");
  f.finish("A","B","D");
  await f.running("legacy");
  expect([...f.active]).toEqual(["legacy"]);
  f.finish("legacy");
  expect(await f.outcomes(await old)).toMatchObject([{workerId: expect.any(String), result: "legacy result"}]);
  await Promise.all([first,second]);
  expect(f.peak()).toBe(3);
});

it("resolves path aliases conservatively, refuses workspace escapes and serializes unknown paths", async () => {
  const f = await fixture();
  await symlink(f.dataDir, join(f.root, "outside"), "dir");
  await expect(f.group([item("X", [], ["outside/new.ts"])])).rejects.toMatchObject({code: "PATH_OUTSIDE_SCOPE"});
  await mkdir(join(f.root, "src"));
  await symlink(join(f.root, "src"), join(f.root, "alias"), "dir");
  const job = f.group([item("A", [], ["alias/a"]), item("B"), item("C", [], [])]);
  await f.running("A");
  f.finish("A");
  await f.running("B");
  f.finish("B");
  await f.running("C");
  f.finish("C");
  await f.outcomes(await job);
  expect(f.peak()).toBe(1);
});

it("checks a queued path again when the preceding Worker creates a directory alias", async () => {
  const f = await fixture(async input => {
    if (input.name === "A") await symlink(join(f.root, "target"), join(f.root, "alias"), "dir");
    return "done";
  });
  await mkdir(join(f.root, "target"));
  const job = f.group([item("A", [], ["alias"]), item("B", [], ["alias/x"]), item("C", [], ["target/x"])]);
  await f.running("A", "C");
  f.finish("A");
  await waitFor(() => f.store.eventList(f.task.id).some(e => e.data.workItemId === "A" && e.data.workItemStatus === "completed"));
  f.finish("C");
  await f.running("B");
  f.finish("B");
  await f.outcomes(await job);
  expect(f.trace.indexOf("+B")).toBeGreaterThan(f.trace.indexOf("-C"));
});

it.each(["hard link", "symbolic link"])("serializes declared directories joined by a nested %s", async kind => {
  const f = await fixture();
  const source = join(f.root, "right", "example.ts");
  const alias = join(f.root, "left", "nested", "example.ts");
  await mkdir(join(f.root, "left", "nested"), { recursive: true });
  await mkdir(join(f.root, "right"));
  await writeFile(source, "fixture");
  if (kind === "hard link") await link(source, alias);
  else await symlink(source, alias, "file");

  const job = f.group([item("A", [], ["left"]), item("B", [], ["right"])]);
  await waitFor(() => f.active.size > 0);
  const [first] = f.active;
  const second = first === "A" ? "B" : "A";
  f.finish(first!);
  await f.running(second);
  f.finish(second);
  expect((await f.outcomes(await job)).map(result => result.status)).toEqual(["completed", "completed"]);
  expect(f.trace).toEqual([`+${first}`, `-${first}`, `+${second}`, `-${second}`]);
});

it("E: records failure and transitive blockers while independent work continues", async () => {
  const f = await fixture(async input => {
    if (input.name === "A") throw new Error("A failed");
    return input.name;
  });
  const job = f.group([item("A"), item("B"), item("C", ["A"]), item("D", ["C"]), item("E"), item("F")]);
  await f.running("A","B","E");
  f.finish("A");
  await f.running("B","E","F");
  f.finish("B","E","F");
  const results = await f.outcomes(await job);
  expect(results).toMatchObject([{ status:"failed", reason:"A failed", workerId:expect.any(String) }, {status:"completed"},
    {status:"blocked",reason:expect.stringContaining("A")}, {status:"blocked",reason:expect.stringContaining("C")},
    {status:"completed"},{status:"completed"}]);
  expect(f.peak()).toBe(3);
  expect(f.trace).toHaveLength(8);
  expect(f.trace).not.toContain("+C");
  expect(f.trace).not.toContain("+D");
  expect(f.store.eventList(f.task.id).filter(e => e.data.workItemStatus === "failed")).toMatchObject([
    { actorId: results[0]?.workerId, data: { workItemId: "A", reason: "A failed" } },
  ]);
  expect(f.store.currentActiveWorkers()).toEqual([]);
});

it("rejects malformed input and bad graphs before consuming IDs, and rejects duplicate claims during and after execution", async () => {
  const f = await fixture();
  const A = item("A");
  await expect(f.call({ workItems:[A], assignment:"mixed" })).rejects.toThrow();
  await expect(f.call({ workItems:[{ ...A, ownedPaths:undefined }] })).rejects.toThrow();
  for (const [items, reason] of [
    [[A, A], /重复.*A/], [[item("A", ["absent"])], /A.*absent/],
    [[item("A", ["A"])], /成环.*A/], [[item("A", ["B"]),item("B", ["A"])], /成环.*A.*B/],
  ] as const) await expect(f.group([...items])).rejects.toThrow(reason);
  expect(f.trace).toEqual([]);
  const job = f.group([A]);
  await f.running("A");
  await expect(f.group([A])).rejects.toThrow(/已受理.*A/);
  f.finish("A");
  await f.outcomes(await job);
  for (let i = 0; i < 501; ++i) f.store.event({taskId:f.task.id, kind:"task", summary:"later event"});
  await expect(f.group([A])).rejects.toThrow(/已受理.*A/);
  const reopened = new Store(join(f.dataDir, "test.sqlite"));
  try { expect(reopened.workItemOutcomes(f.task.id, 1)).toMatchObject([{ id: "A", status: "completed" }]); }
  finally { reopened.close(); }
  expect(f.trace).toEqual(["+A","-A"]);
});

it("returns initialization errors without leaving a Worker or a reserved slot", async () => {
  const f = await fixture();
  const create = f.controlled.factory.createActor.bind(f.controlled.factory);
  vi.spyOn(f.controlled.factory, "createActor").mockImplementation(async input => {
    if (input.name === "A") throw new Error("initialization failed");
    return create(input);
  });
  const job = f.group([item("A",[],[]),item("B",["A"]),item("C")]);
  await f.running("C");
  f.finish("C");
  expect(await f.outcomes(await job)).toMatchObject([{status:"failed",reason:"initialization failed"}, {status:"blocked"}, {status:"completed"}]);
  expect(f.trace).toEqual(["+C","-C"]);
});

it("reads current goal outcomes from durable events when TaskLead returns after a pause", async () => {
  let savedOutcomes: unknown;
  const f = await fixture(async input => {
    if (input.name === "A") throw new Error("A failed");
    return `${input.name} result`;
  }, async (input, text, signal) => {
    if (text.includes("Read saved WorkItems"))
      savedOutcomes = payload(await invoke(input, "read_scope", {}, signal)).workItems;
    return "Ready";
  });
  const goalRevision = f.task.goalRevision + 1;
  f.store.patchTask(f.task.id, { goalRevision });
  f.store.event({
    taskId: f.task.id, kind: "task", summary: "Prior goal outcome",
    data: { workItemId: "Old", goalRevision: f.task.goalRevision, workItemStatus: "completed" },
  });
  f.store.event({
    taskId: f.task.id, kind: "task", summary: "Interrupted before a terminal outcome",
    data: { workItemId: "Interrupted", goalRevision, workItemStatus: "claimed" },
  });
  const job = f.group([item("A"), item("B", ["A"]), item("C"), item("D")]);
  await f.running("A", "C", "D");
  f.finish("A", "D");
  await waitFor(() => {
    const events = f.store.eventList(f.task.id);
    return events.some(e => e.data.workItemId === "B" && e.data.workItemStatus === "blocked") &&
      events.some(e => e.data.workItemId === "D" && e.data.workItemStatus === "completed");
  });
  await f.runtime.pause(f.task.id);
  expect(await job).toMatchObject({ accepted: true, goalRevision });
  expect(f.trace).not.toContain("+B");
  await f.runtime.send(f.lead.sessionId, "Read saved WorkItems");
  await waitFor(() => savedOutcomes !== undefined);
  expect(savedOutcomes).toMatchObject([
    { id: "A", status: "failed", workerId: expect.any(String), reason: "A failed" },
    { id: "B", status: "blocked", workerId: null, reason: expect.stringContaining("A") },
    { id: "C", status: "cancelled", workerId: expect.any(String) },
    { id: "D", status: "completed", workerId: expect.any(String) },
    { id: "Interrupted", status: "interrupted", workerId: null, reason: null },
  ]);
  const reopened = new Store(join(f.dataDir, "test.sqlite"));
  try { expect(reopened.workItemOutcomes(f.task.id, goalRevision)).toMatchObject([
    { id: "A", status: "failed" }, { id: "B", status: "blocked" }, { id: "C", status: "cancelled" },
    { id: "D", status: "completed" }, { id: "Interrupted", status: "claimed" },
  ]); }
  finally { reopened.close(); }
});

it("attributes reviews to the owning Worker, matching path components and current direct waiters", async () => {
  const f = await fixture();
  await mkdir(join(f.root, "src"));
  await mkdir(join(f.root, "src-other"));
  await writeFile(join(f.root, "src", "a"), "A");
  await writeFile(join(f.root, "src-other", "a"), "B");
  const job = await f.group([item("A", [], ["src"]), item("B", [], ["another"]), item("wait", ["A"])]);
  await f.running("A", "B");
  const observe = (name: string) => f.controlled.inputs.find(input => input.name === name)!.onWorkerWrite!;
  const pool = f.runtime.scope(f.task.id).workerJobs;
  observe("B")(join(f.root, "src", "a"));
  await symlink(join(f.root, "src"), join(f.root, "alias"), "dir");
  observe("A")(join(f.root, "alias", "a"));
  expect(pool.pendingWriteReviews()).toEqual([]);
  observe("A")(join(f.root, "src-other", "a"));
  observe("A")(join(f.root, "src", "a"));
  expect(pool.pendingWriteReviews()).toMatchObject([
    { workItemId: "A", path: "src-other/a", range: "outside", waitingForThisItem: ["wait"] },
    { workItemId: "A", path: "src/a", range: "inside", waitingForThisItem: ["wait"] },
  ]);
  await invoke(f.lead, "cancel_work_item", { assignmentId: "wait", goalRevision: 1 });
  expect(pool.pendingWriteReviews()).toEqual([]);
  f.finish("A", "B");
  await f.outcomes(job);

  const unknown = await f.group([item("unknown", [], []), item("later", ["unknown"])]);
  await f.running("unknown");
  observe("unknown")(join(f.root, "src", "a"));
  expect(pool.pendingWriteReviews()).toEqual([]);
  f.finish("unknown");
  await f.running("later");
  f.finish("later");
  await f.outcomes(unknown);
});

it("gives distinct case-sensitive paths their own write review categories", async ({ skip }) => {
  const f = await fixture();
  await mkdir(join(f.root, "src"));
  try {
    await mkdir(join(f.root, "SRC"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      skip();
      return;
    }
    throw error;
  }
  const inside = join(f.root, "src", "view.ts"), outside = join(f.root, "SRC", "view.ts");
  await writeFile(inside, "inside");
  await writeFile(outside, "outside");
  const job = await f.group([item("A", [], ["src"]), item("B", ["A"])]);
  await f.running("A");
  const observe = f.controlled.inputs.find(input => input.name === "A")!.onWorkerWrite!;
  const pool = f.runtime.scope(f.task.id).workerJobs;
  observe(outside);
  expect(pool.pendingWriteReviews(true)).toMatchObject([{ path: "SRC/view.ts", range: "outside" }]);
  observe(inside);
  expect(pool.pendingWriteReviews(true)).toMatchObject([{ path: "src/view.ts", range: "inside" }]);
  f.finish("A");
  await f.running("B");
  f.finish("B");
  await f.outcomes(job);
});

it.each(["pause", "goal update", "close"])("drains initializing and running Workers during %s without starting queued work", async operation => {
  const f = await fixture();
  const init = gate(), entered = gate();
  const create = f.controlled.factory.createActor.bind(f.controlled.factory);
  vi.spyOn(f.controlled.factory, "createActor").mockImplementation(async input => {
    if (input.name === "A") { entered.open(); await init.wait; }
    return create(input);
  });
  const job = f.group(["A","B","C","D"].map(name => item(name)));
  await entered.wait;
  await f.running("B","C");
  await expect(f.runtime.finish(f.task.id, "early")).rejects.toMatchObject({code:"WORKERS_ACTIVE"});
  const stopping = operation === "close" ? f.close() : operation === "pause" ? f.runtime.pause(f.task.id) :
    f.runtime.changeGoal(f.task.originMainSessionId, f.task.id, 1, {title:"New", goal:"New scope", criteria:["New evidence"]}).catch(() => {});
  await waitFor(() => f.runtime.scope(f.task.id).controller.signal.aborted);
  init.open();
  expect(await job).toMatchObject({ accepted: true });
  await stopping;
  expect(f.trace.filter(entry => entry.startsWith("+")).sort()).toEqual(["+B","+C"]);
  expect(f.runtime.scope(f.task.id).workerJobs.size).toBe(0);
  expect(f.store.currentActiveWorkers()).toEqual([]);
});

it("binds the result tool to a single active structured Worker and rejects selectors and coercion", async () => {
  const f = await fixture();
  const name = "submit_work_item_result";
  const hasTool = (input: typeof f.lead) => input.tools.some(t => t.name === name);
  expect(hasTool(f.lead)).toBe(false);
  await f.runtime.send(f.task.originMainSessionId, "hello");
  await waitFor(() => f.controlled.inputs.some(input => input.role === "main"));
  expect(hasTool(f.controlled.inputs.find(input => input.role === "main")!)).toBe(false);
  const single = await f.call({ name: "solo", assignment: "test", thinkingLevel: "low" });
  await f.running("solo");
  expect(hasTool(f.controlled.inputs.find(input => input.name === "solo")!)).toBe(false);
  f.finish("solo");
  await f.outcomes(single);
  const batch = await f.group([item("source")]);
  await f.running("source");
  const worker = f.controlled.inputs.find(input => input.name === "source")!;
  expect(hasTool(worker)).toBe(true);
  const valid = { status: "completed", summary: "verified" };
  for (const key of ["taskId", "workItemId", "workerId", "projectId", "goalRevision", "extra"])
    await expect(submitReport(worker, { ...valid, [key]: "foreign" })).rejects.toThrow("额外字段");
  await expect(submitReport(worker, { ...valid, summary: 12 })).rejects.toThrow("summary");
  await expect(submitReport(worker, { ...valid, status: "ok" })).rejects.toThrow("status");
  expect(payload(await submitReport(worker, valid))).toEqual({ accepted: true });
  expect(payload(await invoke(worker, name, valid))).toEqual({ accepted: true });
  await expect(invoke(worker, name, { ...valid, summary: "overwrite" })).rejects.toThrow();
  f.finish("source");
  expect(await f.outcomes(batch)).toMatchObject([{ status: "completed", result: "verified" }]);
  await expect(invoke(worker, name, valid)).rejects.toThrow("失效");
});

it("settles a report and its redacted public projections in one transaction after cleanup", async () => {
  const secret = "WORKER_TEST_SECRET_1982";
  registerSecret(secret);
  const f = await fixture(async input => {
    await submitReport(input, { status: "completed", summary: secret + " " + "x".repeat(18_000) });
    return "unrelated narration";
  });
  const receipt = await f.group([item("first"), item("next", ["first"])]);
  await f.running("first");
  const worker = [...f.runtime.scope(f.task.id).workers.values()][0]!;
  const dispose = vi.spyOn(worker, "dispose").mockImplementation(() => {
    expect(f.runtime.readScope(f.task.id).results).toHaveLength(0);
    expect(f.trace).not.toContain("+next");
  });
  f.finish("first");
  await f.running("next");
  expect(dispose).toHaveBeenCalledTimes(1);
  const execution = f.store.executions(f.task.id).find(e => e.id === worker.record.id)!;
  expect(execution.result).toHaveLength(16_000);
  expect(execution.result).toMatch(/^\[REDACTED\]/);
  expect(f.runtime.readScope(f.task.id).results[0]?.result).toEqual(execution.result!.slice(0, 10_000));
  const events = f.store.eventList(f.task.id);
  expect(events.filter(e => e.actorId === execution.id && e.kind === "agent" && e.data.result))
    .toMatchObject([{ data: { result: execution.result } }]);
  expect(events.find(e => e.data.workItemId === "first" && e.data.workItemStatus === "completed")!.seq)
    .toBeLessThan(events.find(e => e.data.workItemId === "next" && e.data.workItemStatus === "claimed")!.seq);
  f.finish("next");
  expect((await f.outcomes(receipt))[0]?.result).toEqual(execution.result);
});

it("rolls back the terminal record and execution result when publishing the shared summary fails", async () => {
  const f = await fixture();
  f.store.raw.exec(`CREATE TRIGGER reject_result BEFORE INSERT ON events
    WHEN NEW.kind='agent' AND json_extract(NEW.data,'$.result') IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'injected failure'); END`);
  const receipt = await f.group([item("source"), item("next", ["source"])]);
  await f.running("source");
  f.finish("source");
  expect(await f.outcomes(receipt)).toMatchObject([{ status: "failed", reason: "injected failure" }, { status: "blocked" }]);
  expect(f.runtime.readScope(f.task.id).results).toEqual([]);
  expect(f.store.eventList(f.task.id).some(e => e.data.workItemStatus === "completed")).toBe(false);
  expect(f.trace).not.toContain("+next");
});

it.each(["cancel", "revision", "failure"] as const)("discards an accepted report on %s while settling", async mode => {
  const accepted = gate(), cleanup = gate();
  const f = await fixture(async input => {
    await submitReport(input, { status: "completed", summary: "candidate" });
    accepted.open();
    await cleanup.wait;
    if (mode === "failure") throw new Error("after receipt");
    return "ignore";
  });
  const receipt = await f.group([item("first"), item("next", ["first"])]);
  await f.running("first");
  f.finish("first");
  await accepted.wait;
  expect(f.runtime.readScope(f.task.id).results).toHaveLength(0);
  if (mode === "cancel") await invoke(f.lead, "cancel_work_item", { assignmentId: "first", goalRevision: 1 });
  if (mode === "revision") f.store.patchTask(f.task.id, { goalRevision: 2 });
  cleanup.open();
  const rows = await f.outcomes(receipt);
  expect(rows[0]!.status).toBe(mode === "cancel" ? "cancelled" : "failed");
  expect(f.trace).not.toContain("+next");
  expect(f.runtime.readScope(f.task.id).results).toHaveLength(0);
});

it.each(rejectedReports)("rejects the shortened $worker text but accepts a corrected report", async sample => {
  const f = await fixture(async input => {
    if (input.name === "tool") {
      await expect(submitReport(input, { status: "completed", summary: "" })).rejects.toThrow("summary");
      await submitReport(input, { status: "completed", summary: sample.summary });
    }
    return sample.text;
  }, undefined, text => text);
  const receipt = await f.group([item("legacy"), item("tool"), item("blocked", ["legacy"])]);
  await f.running("legacy", "tool");
  f.finish("legacy", "tool");
  expect(await f.outcomes(receipt)).toMatchObject([
    { status: "failed", result: null }, { status: "completed", result: sample.summary }, { status: "blocked" },
  ]);
  expect(f.runtime.readScope(f.task.id).results).toMatchObject([{ result: sample.summary }]);
});

it("retains a write reservation through asynchronous disposal and rejects a late cancellation as success", async () => {
  const cleaning = gate(), disposed = gate();
  const f = await fixture(async input => {
    await submitReport(input, { status: "completed", summary: "candidate " + input.name });
    return "ignored";
  });
  const job = await f.group([item("first"), item("next", ["first"]), item("other")]);
  await f.running("first", "other");
  const actor = [...f.runtime.scope(f.task.id).workers.values()].find(actor => actor.record.name === "first")!;
  actor.dispose = async () => { cleaning.open(); await disposed.wait; };
  f.finish("first", "other");
  await cleaning.wait;
  try {
    await waitFor(() => f.store.workItemOutcomes(f.task.id, 1).some(i => i.id === "other" && i.status === "completed"));
    expect(f.trace).not.toContain("+next");
    expect(f.runtime.readScope(f.task.id).results.map(e => e.result)).toEqual(["candidate other"]);
    await invoke(f.lead, "cancel_work_item", { assignmentId: "first", goalRevision: 1 });
    await f.group([item("overlap", [], ["src/first.ts"])]);
    expect(f.trace).not.toContain("+overlap");
  } finally { disposed.open(); }
  await f.running("overlap");
  f.finish("overlap");
  expect(await f.outcomes(job)).toMatchObject([{ status: "cancelled" }, { status: "blocked" }, { status: "completed" }]);
  expect(f.trace).not.toContain("+next");
  expect(f.runtime.readScope(f.task.id).results.find(e => e.name === "first")).toBeUndefined();
});
