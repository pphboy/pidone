import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { freePort } from "../src/server/preview.js";
import type { ChatSession, MessageCenterPage, Snapshot, Task, TaskView } from "../src/shared/contracts.js";
import type { DeliveryDecisionInput, DeliveryDetail, DeliveryList, DeliveryVersion } from "../src/shared/delivery.js";
import type { ProjectSummary } from "../src/shared/projects.js";
import { exec, gitProject, tempDir } from "./helpers.js";
import type { ProcessObservation } from "./fixtures/delivery-restart-process.js";

const entry = fileURLToPath(new URL("./fixtures/delivery-restart-process.ts", import.meta.url));
const git = async (cwd: string, ...args: string[]) => (await exec("git", args, { cwd })).stdout.trimEnd();
const inventory = (slug: string, count = 1) => `# ${slug} inventory\n\nItems: ${count}\n`;
const revise = "Verify and report 2 inventory items.";
const competingFeedback = "Verify and report 3 inventory items.";
const callsOf = (server: Service) => server.observations.filter(event => event.kind === "call");
const checkout = (sha: string, ref = "HEAD") => `Checkout: ${sha} ${ref}`;

function launch(data: string, port: number) {
  const origin = `http://127.0.0.1:${port}`;
  const processHandle = spawn(process.execPath, ["--import", "tsx", entry, data, String(port)], {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  let stderr = "", spawnError: unknown;
  processHandle.stderr!.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-8000); });
  processHandle.on("error", error => { spawnError = error; });
  const observations: ProcessObservation[] = [];
  processHandle.on("message", message => observations.push(message as ProcessObservation));
  let closed = false;
  const exited = new Promise<{ code: number | null; signal: string | null }>(resolve => {
    processHandle.once("close", (code, signal) => { closed = true; resolve({ code, signal }); });
  });
  const diagnostics = () => observations.filter(event => event.kind === "error").map(event => event.message).concat(stderr).join("\n");
  const assertHealthy = () => {
    if (spawnError || closed || observations.some(event => event.kind === "error"))
      throw new Error(`Delivery fixture process failed: ${String(spawnError ?? "")}\n${diagnostics()}`);
  };
  const until = async <T>(label: string, read: () => T | undefined | Promise<T | undefined>): Promise<T> => {
    const deadline = Date.now() + 30_000;
    do {
      assertHealthy();
      const value = await read();
      assertHealthy();
      if (value !== undefined) return value;
      await delay(25);
    } while (Date.now() < deadline);
    throw new Error(`Timed out waiting for ${label}\n${diagnostics()}`);
  };
  const request = (path: string, body?: unknown) => fetch(origin + path, {
    ...(body !== undefined && { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = async <T>(path: string, body?: unknown, status = 200): Promise<T> => {
    const response = await request(path, body);
    const text = await response.text();
    expect(response.status, `${path}: ${response.ok ? "unexpected success" : text}\n${diagnostics()}`).toBe(status);
    return JSON.parse(text) as T;
  };
  let stopping: Promise<void> | undefined;
  const stop = () => stopping ??= (async () => {
    if (!closed && processHandle.connected) processHandle.send("stop");
    const timeout = setTimeout(() => processHandle.kill("SIGKILL"), 12_000);
    try {
      const result = await exited;
      expect(result, diagnostics()).toEqual({ code: 0, signal: null });
    } finally { clearTimeout(timeout); }
  })();
  return { observations, until, diagnostics, request, json, stop,
    ready: () => until("HTTP listener", () => observations.some(event => event.kind === "ready") ? true : undefined) };
}
type Service = ReturnType<typeof launch>;

function scoped(service: Service, projectId: string) {
  const api = `/api/projects/${projectId}`;
  const snapshot = () => service.json<Snapshot>(`${api}/snapshot`);
  const taskPath = (id: string) => `${api}/tasks/${id}`;
  const task = (id: string) => service.json<TaskView>(taskPath(id));
  const versionPath = (id: string, revision: number) => `${taskPath(id)}/deliveries/${revision}`;
  const detail = (id: string, revision: number) => service.json<DeliveryDetail>(versionPath(id, revision));
  const versions = (id: string) => service.json<DeliveryList>(`${taskPath(id)}/deliveries`);
  const decision = (id: string, revision: number, body: DeliveryDecisionInput) => service.request(`${versionPath(id, revision)}/decision`, body);
  const messages = async (id: string) => {
    const response = await service.request(`${api}/sessions/${id}/messages`);
    expect(response.status).toBe(200);
    return response.text();
  };
  const center = () => service.json<MessageCenterPage>(`${api}/message-center`);
  const project = () => service.json<ProjectSummary>(api);
  const idle = () => service.until("idle project", async () => !(await project()).active ? true : undefined);
  const atStatus = (id: string, status: TaskView["status"]) => service.until(`${id} ${status}`, async () => {
    const value = (await snapshot()).tasks.find(item => item.id === id);
    if (value?.status === "failed" && status !== "failed") throw new Error(value.pauseReason ?? value.phase);
    return value?.status === status ? value : undefined;
  });
  const waiting = (id: string, revision: number) => service.until(`${id} delivery v${revision} ready for review`, async () => {
    const value = (await snapshot()).tasks.find(item => item.id === id);
    if (value?.status === "failed") throw new Error(value.pauseReason ?? value.phase);
    if (value?.status !== "pending_review" || (await versions(id)).currentRevision !== revision) return;
    const delivery = await detail(id, revision);
    if (delivery.review?.canApprove && delivery.review.decisionToken) return delivery;
  });
  const create = async (session: ChatSession, slug: string, approval?: "human") => {
    await service.json(`${api}/sessions/${session.id}/messages`, { content: `Review inventory ${slug}` }, 202);
    const scope = await service.until(`review scope for ${slug}`, async () =>
      (await snapshot()).sessions.find(item => item.id === session.id)?.pendingQuestionId ?? undefined);
    await service.json(`${api}/sessions/${session.id}/answers`, { questionId: scope, optionIds: ["propose"] }, 202);
    const proposal = await service.until(`reviewed proposal for ${slug}`, async () => {
      const state = await snapshot();
      return !state.busySessionIds.includes(session.id) ? state.sessions.find(item => item.id === session.id)?.pendingProposal ?? undefined : undefined;
    });
    expect(proposal).toMatchObject({ title: `Inventory ${slug}`, verification: "non_application", review: { scopeId: scope } });
    const created = await service.json<Task>(`${api}/sessions/${session.id}/confirm`, {
      proposalId: proposal.id, ...(approval && { approval }),
    }, 202);
    expect(created.id).toMatch(/^T-test-task-[a-f0-9]{6}$/);
    return created.id;
  };
  const material = async (version: DeliveryVersion) => {
    const document = version.evidence.find(item => item.kind === "document");
    expect(document?.kind === "document" && document.material.available).toBe(true);
    const path = `${versionPath(version.taskId, version.revision)}/evidence/${document!.id}`;
    const response = await service.request(`${path}?download=1`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain("attachment");
    return response.text();
  };
  return { api, snapshot, task, detail, decision, versions, material, center, project, messages, idle, atStatus, waiting, create,
    resume: (id: string) => service.json(`${taskPath(id)}/resume`, {}),
    run: (id: string, revision: number) => service.json(`${versionPath(id, revision)}/request`, { kind: "run" }, 202),
  };
}

const token = (detail: DeliveryDetail) => {
  expect(detail.review?.decisionToken).toBeTruthy();
  return detail.review!.decisionToken!;
};
const approve = (detail: DeliveryDetail): DeliveryDecisionInput => ({ decision: "approve", decisionToken: token(detail) });
const changes = (detail: DeliveryDetail, feedback: string): DeliveryDecisionInput => ({ decision: "request_changes", decisionToken: token(detail), feedback });
const rejects = async (response: Response, codes: string[]) => {
  const result = await response.json();
  expect(response.status, JSON.stringify(result)).toBe(409);
  expect(codes).toContain(result.code);
};

// Reject only the candidate's synchronization to its task ref. Keep recording
// main transactions after releasing the fault, so even a repeated attempt is visible.
async function armSyncFault(repository: string, data: string, taskRef: string, sha: string) {
  expect(taskRef).toMatch(/^refs\/heads\/pidone\/t-test-task-[a-f0-9]{6}$/);
  expect(sha).toMatch(/^[a-f0-9]{40,64}$/);
  const directory = join(data, "transaction-hooks");
  const armed = join(directory, "armed");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "reference-transaction"), [
    "#!/bin/sh",
    'test "$1" = prepared || exit 0',
    'dir=$(dirname "$0")',
    'while read -r old new ref; do',
    '  if test "$ref" = refs/heads/main; then',
    '    printf "%s %s\\n" "$old" "$new" >> "$dir/target"',
    '  fi',
    `  if test -e "$dir/armed" && test "$ref" = '${taskRef}' && test "$new" = '${sha}'; then`,
    '    printf "%s\\n" "$new" >> "$dir/rejected"',
    '    echo "Test fixture rejected only the synchronization transaction" >&2',
    '    exit 1', '  fi', 'done', '',
  ].join("\n"), { mode: 0o755 });
  await writeFile(armed, "");
  await git(repository, "config", "core.hooksPath", directory);
  return { marker: join(directory, "rejected"), targetAttempts: join(directory, "target"), clear: () => rm(armed) };
}

it("preserves isolated review across service restarts, serializes real decisions and resumes only the missing Git synchronization", async () => {
  const data = await tempDir();
  let repository: string | undefined;
  let service: Service | undefined;
  try {
    repository = await gitProject();
    const root = repository;
    const targetRef = "refs/heads/main";
    const target = () => git(root, "rev-parse", targetRef);
    const reflog = async (ref: string) => (await git(root, "reflog", "show", "--format=%H", ref)).split("\n");
    const base = await target();
    const port = await freePort();
    const start = async (projectId?: string) => {
      service = launch(data, port);
      await service.ready();
      const id = projectId ?? (await service.json<ProjectSummary>("/api/projects", { path: root }, 201)).id;
      await service.json(`/api/projects/${id}/start`, {});
      return { id, server: service, http: scoped(service, id) };
    };
    let { id, server, http } = await start();
    const originalRuntime = (await http.project()).runtimeId;
    const main = (await http.snapshot()).sessions.find(item => item.target === "main")!;
    expect(main).toBeDefined();
    const alpha = await http.create(main, "alpha", "human");
    const alphaV1 = await http.waiting(alpha, 1);
    const bravo = await http.create(main, "bravo", "human");
    const bravoV1 = await http.waiting(bravo, 1);
    await http.idle();
    expect(await target()).toBe(base);
    expect(await reflog(targetRef)).toEqual([base]);
    expect(await git(root, "status", "--porcelain")).toBe("");
    for (const record of [alphaV1, bravoV1]) {
      expect(await git(root, "rev-parse", `${record.version.candidateSha}^1`)).toBe(base);
      expect(record.version).toMatchObject({ decision: null, application: null, synchronization: null });
    }
    expect(await http.material(alphaV1.version)).toBe(inventory("alpha"));
    expect(await http.material(bravoV1.version)).toBe(inventory("bravo"));
    const worktrees = () => git(root, "worktree", "list", "--porcelain");
    const originalWorktrees = await worktrees();
    for (const { version } of [alphaV1, bravoV1]) {
      expect(originalWorktrees).toContain(`HEAD ${version.candidateSha}\ndetached`);
    }
    const before = await http.snapshot();
    expect(before.busySessionIds).toEqual([]);
    for (const task of before.tasks) {
      expect(task).toMatchObject({ status: "pending_review", implementationStarted: true, mergeSha: null, result: null,
        elapsed: { state: "recorded", runningSince: null, accumulatedMs: expect.any(Number) } });
      expect(task.elapsed?.state === "recorded" && task.elapsed.accumulatedMs).toBeGreaterThan(0);
    }
    const sessionId = (taskId: string) => before.sessions.find(session => session.taskId === taskId)!.id;
    const historyIds = [main.id, sessionId(alpha), sessionId(bravo)];
    const oldMessages = await Promise.all(historyIds.map(http.messages));
    const oldPending = (await http.center()).pending;
    expect(oldPending).toHaveLength(2);
    expect(oldPending).toEqual(expect.arrayContaining([alphaV1, bravoV1].map(({ version }) => expect.objectContaining({
      id: version.attentionMessageId, sessionId: main.id, kind: "attention", pending: true,
      reviewAttention: expect.objectContaining({ taskId: version.taskId, revision: 1, evidenceCount: 2 }),
    }))));
    expect(callsOf(server).filter(call => call.role === "worker").map(call => call.taskId)).toEqual([alpha, bravo]);
    const firstProcessCalls = callsOf(server);

    await server.stop();
    ({ server, http } = await start(id));
    const reopenedRuntime = (await http.project()).runtimeId;
    expect(reopenedRuntime).toBeTruthy();
    expect(reopenedRuntime).not.toBe(originalRuntime);
    await http.idle();
    const reopened = await http.snapshot();
    expect(reopened.sessions).toEqual(before.sessions);
    expect(reopened.tasks).toEqual(before.tasks);
    expect(await worktrees()).toBe(originalWorktrees);
    expect((await http.center()).pending).toEqual(oldPending);
    expect(await Promise.all(historyIds.map(http.messages))).toEqual(oldMessages);
    expect(await http.material((await http.detail(alpha, 1)).version)).toBe(inventory("alpha"));
    expect(await http.material((await http.detail(bravo, 1)).version)).toBe(inventory("bravo"));
    await rejects(await http.decision(alpha, 1, approve(alphaV1)), ["DELIVERY_CHANGED"]); // Old process credential.
    expect(callsOf(server)).toEqual([]);

    expect(await http.run(alpha, 1)).toEqual({ accepted: true, revision: 1 });
    const supplemented = await server.until("requested real CLI evidence", async () => {
      const value = await http.detail(alpha, 1);
      return value.version.evidenceCount === 3 && value.review?.canApprove ? value : undefined;
    });
    await http.idle();
    expect(callsOf(server)).toEqual([
      { kind: "call", role: "taskLead", event: "delivery_review_request", taskId: alpha, sessionId: sessionId(alpha) },
      { kind: "call", role: "worker", event: "delivery_review_worker", taskId: alpha, sessionId: sessionId(alpha) },
    ]);
    expect(supplemented.version).toMatchObject({ candidateSha: alphaV1.version.candidateSha, phase: "pending_review", decision: null,
      attentionMessageId: alphaV1.version.attentionMessageId });
    expect(supplemented.version.evidence.slice(0, 2)).toEqual(alphaV1.version.evidence);
    expect(supplemented.version.evidence[2]).toMatchObject({ kind: "command", phase: "candidate", check: { exitCode: 0, command: "node check-alpha.cjs" } });
    expect(supplemented.version.evidence[2]).toMatchObject({ check: { output: expect.stringContaining(
      inventory("alpha") + checkout(alphaV1.version.candidateSha),
    ) } });
    expect((await http.task(alpha)).elapsed).toMatchObject({ runningSince: null });
    expect((await http.task(bravo)).elapsed).toEqual(before.tasks.find(task => task.id === bravo)!.elapsed);
    expect((await http.center()).pending.map(item => [item.id, item.reviewAttention?.evidenceCount])).toEqual(
      oldPending.map(item => [item.id, item.reviewAttention?.taskId === alpha ? 3 : 2]));
    expect(await target()).toBe(base);

    const charlie = await http.create(main, "charlie"); // Exercise omission/default auto approval.
    const automatic = await http.atStatus(charlie, "completed");
    await http.idle();
    const autoVersion = (await http.detail(charlie, 1)).version;
    expect(automatic).toMatchObject({ deliveryPolicy: { evidenceRequired: true, approval: "auto" }, result: { kind: "materials", deliveryRevision: 1 } });
    expect(autoVersion).toMatchObject({ phase: "completed", application: { status: "applied", mergeSha: autoVersion.candidateSha },
      decision: { source: "policy" }, attentionMessageId: null });
    const forward = autoVersion.candidateSha;
    expect(await target()).toBe(forward);
    expect(await reflog(targetRef)).toEqual([forward, base]);
    expect(await readFile(join(root, "inventory-charlie.md"), "utf8")).toBe(inventory("charlie"));
    const autoChecks = (await http.task(charlie)).checks;
    const autoRef = await git(automatic.worktree!, "symbolic-ref", "HEAD");
    expect(autoChecks).toEqual([
      expect.objectContaining({ phase: "source", exitCode: 0, output: expect.stringContaining("Items: 1") }),
      expect.objectContaining({ phase: "candidate", codeSha: forward, deliveryRevision: 1, exitCode: 0,
        output: expect.stringContaining(checkout(forward)) }),
      expect.objectContaining({ phase: "integrated", codeSha: forward, deliveryRevision: 1, exitCode: 0,
        output: expect.stringContaining(checkout(forward, autoRef)) }),
    ]);
    expect((await http.center()).pending.map(item => item.reviewAttention?.taskId).sort()).toEqual([alpha, bravo].sort());
    expect(callsOf(server).filter(call => call.role === "worker").map(call => call.taskId)).toEqual([alpha, charlie]);

    await rejects(await http.decision(alpha, 1, approve(supplemented)), ["TARGET_CHANGED"]);
    expect((await http.detail(alpha, 1)).version).toMatchObject({ phase: "invalidated", decision: null, application: null });
    expect((await http.task(alpha)).status).toBe("paused");
    expect(await target()).toBe(forward);
    expect((await http.center()).pending.map(item => item.id)).toEqual([bravoV1.version.attentionMessageId]);
    await http.resume(alpha);
    const alphaV2 = await http.waiting(alpha, 2);
    expect(alphaV2.version).toMatchObject({ decision: null, application: null });
    expect(alphaV2.version.candidateSha).not.toBe(alphaV1.version.candidateSha);
    expect(await git(root, "rev-parse", `${alphaV2.version.candidateSha}^1`)).toBe(forward);
    await rejects(await http.decision(alpha, 1, approve(supplemented)), ["DELIVERY_CHANGED"]);
    await rejects(await http.decision(alpha, 2, approve(supplemented)), ["DELIVERY_CHANGED"]);
    expect(await http.material((await http.detail(alpha, 1)).version)).toBe(inventory("alpha"));

    const requested = await http.decision(alpha, 2, changes(alphaV2, revise));
    expect(requested.status).toBe(202);
    expect(await requested.json()).toEqual({ accepted: true, revision: 2 });
    const alphaV3 = await http.waiting(alpha, 3);
    expect((await http.detail(alpha, 2)).version).toMatchObject({ phase: "changes_requested", application: null,
      decision: { kind: "changes_requested", source: "workbench", feedback: revise } });
    expect(alphaV3.version).toMatchObject({ decision: null, application: null });
    expect(await http.material(alphaV3.version)).toBe(inventory("alpha", 2));
    expect(await http.material((await http.detail(alpha, 2)).version)).toBe(inventory("alpha"));
    expect((await http.snapshot()).sessions.find(item => item.taskId === alpha)?.id).toBe(sessionId(alpha));
    expect(await target()).toBe(forward);

    const sourceWorktree = (await http.task(alpha)).worktree!;
    const sourceRef = await git(sourceWorktree, "symbolic-ref", "HEAD");
    let selected = alphaV3;
    let fault = await armSyncFault(root, data, sourceRef, selected.version.candidateSha);
    const competing = [approve(alphaV3), changes(alphaV3, competingFeedback)] as const;
    const responses = await Promise.all(competing.map(action => http.decision(alpha, 3, action)));
    expect(responses.map(response => response.status).sort()).toEqual([202, 409]);
    const approvedRace = responses[0]!.status === 202;
    const winner = approvedRace ? 0 : 1;
    // Drop the winning response body. The client must reconcile through a
    // read of the selected revision; resubmission must not target a newer one.
    await responses[winner]!.body?.cancel();
    await rejects(responses[1 - winner]!, ["DELIVERY_BUSY", "DELIVERY_CHANGED"]);
    await rejects(await http.decision(alpha, 3, competing[winner]!), ["DELIVERY_CHANGED"]);
    if (!approvedRace) {
      expect((await http.detail(alpha, 3)).version).toMatchObject({ phase: "changes_requested", application: null,
        decision: { kind: "changes_requested", source: "workbench", feedback: competingFeedback } });
      selected = await http.waiting(alpha, 4);
      expect(selected.version.decision).toBeNull();
      expect(await target()).toBe(forward);
      fault = await armSyncFault(root, data, sourceRef, selected.version.candidateSha);
      const explicit = await http.decision(alpha, 4, approve(selected));
      expect(explicit.status).toBe(202);
      expect(await explicit.json()).toEqual({ accepted: true, revision: 4 });
    }
    const revision = selected.version.revision;
    const mergeSha = selected.version.candidateSha;
    await http.atStatus(alpha, "failed");
    await http.idle();
    const blocked = await http.detail(alpha, revision);
    expect(blocked.version).toMatchObject({ phase: "blocked", decision: { kind: "approved", source: "workbench" },
      application: { status: "applied", mergeSha }, synchronization: null, completedAt: null });
    expect(await readFile(fault.marker, "utf8")).toBe(`${mergeSha}\n`);
    expect(await readFile(fault.targetAttempts, "utf8")).toBe(`${forward} ${mergeSha}\n`);
    const failed = await http.task(alpha);
    expect(failed).toMatchObject({ status: "failed", result: null, elapsed: { runningSince: null } });
    expect(await target()).toBe(mergeSha);
    expect(await reflog(targetRef)).toEqual([mergeSha, forward, base]);
    const sourceSha = await git(root, "rev-parse", sourceRef);
    expect(sourceSha).not.toBe(mergeSha);
    expect(failed.checks.some(check => check.phase === "integrated")).toBe(false);
    expect((await http.center()).pending.map(item => item.id)).toEqual([bravoV1.version.attentionMessageId]);
    const secondProcessCalls = callsOf(server);

    await server.stop();
    ({ server, http } = await start(id));
    const recoveryRuntime = (await http.project()).runtimeId;
    expect(recoveryRuntime).toBeTruthy();
    expect([originalRuntime, reopenedRuntime]).not.toContain(recoveryRuntime);
    await http.idle();
    expect(callsOf(server)).toEqual([]);
    expect((await http.detail(alpha, revision)).version).toEqual(blocked.version);
    expect(await git(root, "rev-parse", sourceRef)).toBe(sourceSha);
    await fault.clear();
    await http.resume(alpha);
    await http.atStatus(alpha, "completed");
    await http.idle();
    expect(await readFile(fault.marker, "utf8")).toBe(`${mergeSha}\n`);
    expect(await readFile(fault.targetAttempts, "utf8")).toBe(`${forward} ${mergeSha}\n`);
    const finished = await http.task(alpha);
    expect(finished.result).toMatchObject({ kind: "materials", deliveryRevision: revision, mergeSha });
    expect((await http.detail(alpha, revision)).version).toMatchObject({ phase: "completed", candidateSha: mergeSha, decision: blocked.version.decision,
      application: blocked.version.application, synchronization: { syncedAt: expect.any(String) }, completedAt: expect.any(String) });
    expect(finished.checks.slice(0, -1)).toEqual(failed.checks);
    const formal = finished.checks.at(-1)!;
    expect(formal).toMatchObject({ phase: "integrated", codeSha: mergeSha, deliveryRevision: revision, exitCode: 0,
      output: expect.stringContaining(inventory("alpha", approvedRace ? 2 : 3) + checkout(mergeSha, sourceRef)) });
    const candidate = finished.checks.find(check => check.phase === "candidate" && check.deliveryRevision === revision)!;
    expect(candidate).toMatchObject({ phase: "candidate", codeSha: formal.codeSha, exitCode: 0,
      output: expect.stringContaining(inventory("alpha", approvedRace ? 2 : 3) + checkout(mergeSha)) });
    expect(candidate.id).not.toBe(formal.id);
    expect(await target()).toBe(mergeSha);
    expect(await reflog(targetRef)).toEqual([mergeSha, forward, base]);
    expect((await reflog(sourceRef)).filter(sha => sha === mergeSha)).toHaveLength(1);
    expect(await readFile(join(root, "inventory-alpha.md"), "utf8")).toBe(inventory("alpha", approvedRace ? 2 : 3));
    expect(await git(root, "status", "--porcelain")).toBe("");
    expect(await readFile(join(root, "openspec", "specs", "inventory-alpha", "spec.md"), "utf8")).toContain("Requirement: Report alpha inventory");
    expect(finished.changeRoot).toContain(join("changes", "archive"));
    expect((await http.detail(alpha, 2)).version.decision).toMatchObject({ feedback: revise });
    expect(await http.material((await http.detail(alpha, 1)).version)).toBe(inventory("alpha"));
    expect(await http.material((await http.detail(alpha, 2)).version)).toBe(inventory("alpha"));
    expect(await http.material((await http.detail(alpha, 3)).version)).toBe(inventory("alpha", 2));
    expect(await http.material((await http.detail(bravo, 1)).version)).toBe(inventory("bravo"));
    expect((await http.center()).pending.map(item => item.id)).toEqual([bravoV1.version.attentionMessageId]);
    expect((await http.task(bravo)).status).toBe("pending_review");
    expect(callsOf(server).filter(call => call.taskId === alpha)).toEqual([
      { kind: "call", role: "taskLead", event: "task_start", taskId: alpha, sessionId: sessionId(alpha) },
    ]);
    expect(callsOf(server).filter(call => call.role === "worker" || call.taskId === bravo)).toEqual([]);
    expect(server.observations.filter(event => event.kind === "error")).toEqual([]);

    if (process.env.PIDONE_TEST_DELIVERY_TRACE === "1") {
      const checks = (items: TaskView["checks"]) => items.map(({ id, codeSha, phase, deliveryRevision }) => ({ id, codeSha, phase, deliveryRevision }));
      const calls = [firstProcessCalls, secondProcessCalls, callsOf(server)].map(events => events.map(({ role, event, taskId }) => ({
        role, event, task: taskId === alpha ? "alpha" : taskId === bravo ? "bravo" : taskId === charlie ? "charlie" : null,
      })));
      console.info("Delivery restart evidence", JSON.stringify({
        runtimeIds: [originalRuntime, reopenedRuntime, recoveryRuntime],
        targetReflog: await reflog(targetRef),
        initialCandidates: { alpha: alphaV1.version.candidateSha, bravo: bravoV1.version.candidateSha },
        repreparedCandidate: alphaV2.version.candidateSha,
        competingDecisions: { statuses: responses.map(response => response.status), winner: competing[winner].decision },
        blocked: { phase: blocked.version.phase, application: blocked.version.application?.status, sourceSha, mergeSha },
        checks: { alpha: checks(finished.checks), charlie: checks(autoChecks) },
        calls,
      }));
    }
  } finally {
    try { await service?.stop(); }
    finally { await Promise.all([data, ...(repository ? [repository] : [])].map(path => rm(path, { recursive: true, force: true }))); }
  }
}, 180_000);
