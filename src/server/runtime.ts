import { PrototypeFiles, FileMoves, fingerprint } from "./prototype-files.js";
import { prototypeSlug, type PrototypeReference } from "../shared/prototype.js";
import { publishPreviewSchema } from "../shared/visual-preview.js";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import { MemoryService } from "./memory.js";
import { memoryCreateSchema, memoryScopeSchema, memoryTypeSchema } from "../shared/memory.js";
import { roleSchema } from "../shared/contracts.js";
import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { aborted } from "node:util";
import { realpath, rename } from "node:fs/promises";
import { z } from "zod";
import type { ImageContent } from "@earendil-works/pi-ai";
import type { Actor, ModelResolution } from "./agents.js";
import { delegation, delegationInput, WorkerPool, WorkersActive, type Delegation, type WorkItem } from "./worker-dispatch.js";
import { evidence, scopeSelector, type ScopeSelector } from "./scope-evidence.js";
import { WorkItemSubmission, workItemResultJsonSchema } from "./work-item-result.js";
import { AgentFactory, tool } from "./agents.js";
import type { RoleResources, RoleResourcesLease } from "./agent-resources.js";
import { fileCandidates, readSkillMaterial, referencePrompt, roleSkillCatalog, skillCandidates } from "./chat-candidates.js";
import {
  CommandRunner,
  Engineering,
  IntegrationBlocked,
  exists,
  existingWithin,
  mergeCommitMessageProblem,
  within,
} from "./engineering.js";
import { Previews } from "./preview.js";
import { buildMonitorView, deliveryEvidence } from "./monitor.js";
import { AppError, errorText, hasRegisteredSecret, newId, now, redactText, Store } from "./store.js";
import { changeFileDigest, changePathSegments, listTaskChangeDirectory, readChangeEntry, readTaskChangeFile } from "./change-reader.js";
import type { ChangeDirectory, ChangeFile } from "../shared/change-reader.js";
import { projectProtectedPaths } from "./project-files.js";
import {
  loadSettings,
  saveMainThinkingLevel,
  saveTaskLeadThinkingLevel,
  type ServerConfig,
} from "./config.js";
import {
  requireReadableAttachments,
  prepareAttachments,
  saveAttachmentFiles,
  removeAttachmentFiles,
  materialReferences,
  materialPrompt,
  attachmentPrompt,
} from "./attachments.js";
import {
  goalSchema,
  imageMimeTypes,
  normalizeTagList,
  tagListSchema,
  questionInputSchema,
  mainQuestionInputSchema,
  type AnswerInput,
  type AttachmentInput,
  type Attachment,
  type ChatReference,
  type Check,
  type BrowserStep,
  type Goal,
  type Message,
  type Proposal,
  type ProposalReview,
  type QuestionInput,
  type Snapshot,
  type Task,
  type TaskView,
  type ThinkingLevel,
} from "../shared/contracts.js";

const scopeIdSchema = z.string().regex(/^msg-[a-f0-9]+$/);
const draftNameSchema = z.string().regex(/^task-[a-f0-9]+$/);

function planDigest(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function deliveryBlock(error: unknown, step: string): IntegrationBlocked {
  if (error instanceof IntegrationBlocked) return error;
  if (error instanceof AppError) {
    if (error.code === "CHECK_REQUIRED")
      return new IntegrationBlocked(error.code, errorText(error), "验证当前任务提交，再继续整合");
    if (error.code === "PROJECT_ROOT")
      return new IntegrationBlocked(error.code, errorText(error), "核对项目登记的 Git 仓库根目录后继续");
    if (error.code === "TODOS_UNFINISHED" || error.code === "PLAN_NOT_READY")
      return new IntegrationBlocked(error.code, errorText(error), "核对任务计划和检查项，完成后验证当前提交");
  }
  const diagnostic = error instanceof AppError ? `${error.code} · ${errorText(error)}` : errorText(error);
  return new IntegrationBlocked("INTEGRATION_UNCONFIRMED", `${step}时发生错误，交付结果待核对`,
    "保留已有成果，核对失败原因、项目版本和已记录的候选提交，再续办剩余步骤", diagnostic.slice(0, 3000));
}

interface GoalControl {
  signal: AbortSignal;
  goal: Goal;
  attachments: ReturnType<typeof materialReferences>;
}
const mainDecisionPhase = "等待 Main 决定";
const mainDecisionReceivedPhase = "Main 决定已交回，等待任务推进";
const integrationBlockedPhase = "交付受阻";
interface MainWait {
  requests: Set<string>;
  goalRevision: number;
  notified: boolean;
  rechecking?: "continued" | "answered";
  advanced?: boolean;
  decision?: string;
}
interface Scope {
  taskId: string;
  controller: AbortController;
  lead?: Actor;
  workers: Map<string, Actor>;
  workerJobs: WorkerPool;
  workerContinuation: number;
  wake?: () => void;
  leadTurn?: { ready: Promise<void>; done: Promise<string> };
  job?: Promise<void>;
  stopping: boolean;
  mainWait?: MainWait;
  integrationBlock?: {
    error: IntegrationBlocked;
    sourceSha: string | null;
    goalRevision: number;
    retry?: "once" | "after-repair";
    verifiedRepairSha?: string;
    notified?: boolean;
    questionId?: string;
    plan?: string;
  };
  control?: GoalControl;
  leadPromise?: Promise<Actor>;
  leadSlot?: ActorSlot;
  leadPrepared?: ModelResolution;
  leadResources?: RoleResources;
  leadCwd?: string;
}
interface ActorSlot {
  prepared: ModelResolution;
  resources: RoleResources;
  cwd?: string;
  users: number;
  actor?: Actor;
  promise?: Promise<Actor>;
  failed?: boolean;
  control?: GoalControl;
}
interface ActorLease { slot: ActorSlot; release(): void }
interface ConversationCall {
  cancelled: boolean;
  actor?: Actor;
  done?: Promise<void>;
}
interface QuestionWaiter {
  questionId: string;
  sessionId: string;
  taskId: string;
  owner: "task-run" | "control";
  control?: GoalControl;
  promise: Promise<Message | null>;
  resolve(value: Message | null): void;
}
export class MainLayer {
  readonly agents = new Map<string, ActorSlot>();
}
export class TaskLayer {
  readonly scopes = new Map<string, Scope>();
}
const taskRef = z.object({ taskId: z.string().min(1) });
const messageSendInput = z.object({
  type: z.enum(["normal", "attention"]).default("normal"),
  content: z.string().trim().min(1).max(50_000),
});
const commandInput = z.object({
  name: z.string().min(1).max(120),
  command: z.string().min(1).max(12_000),
});
const browserInput = z.object({
  name: z.string().min(1),
  steps: z
    .array(
      z.object({
        action: z.enum([
          "fill",
          "click",
          "check",
          "uncheck",
          "text",
          "count",
          "visible",
        ]),
        selector: z.string().min(1),
        value: z.string().optional(),
        count: z.number().int().nonnegative().optional(),
      }),
    )
    .min(1)
    .max(60),
});

// One process-wide checkpoint keeps crash loss bounded without per-task timers,
// request traffic or event noise.
const ELAPSED_CHECKPOINT_INTERVAL_MS = 15_000;

export class Runtime {
  readonly prototypeFiles: PrototypeFiles;
  readonly memory: MemoryService;
  readonly mainLayer = new MainLayer();
  readonly taskLayer = new TaskLayer();
  readonly runner: CommandRunner;
  readonly engineering: Engineering;
  readonly previews: Previews;
  private closed = false;
  private closing?: Promise<void>;
  private detachedOperations = new Set<Promise<unknown>>();
  private taskConfirmations = new Map<string, { controller: AbortController; done: Promise<Task> }>();
  private mutations = new Map<string, { controller: AbortController; done: Promise<Task> }>();
  private conversations = new Map<string, Set<ConversationCall>>();
  // A foreground submission can replace the conversation reservation while
  // the scheduled SDK call is still handling its tools.
  private scheduledLead = new AsyncLocalStorage<{ taskId: string; waitingForWorkers: boolean }>();
  private actorPreparations = new Map<string, Promise<void>>();
  private questionWaiters = new Map<string, QuestionWaiter>();
  private sessionQuestionWaiters = new Map<string, string>();
  // One in-memory guard per task covers the delete/purge stop boundary. It is
  // not a durable operation queue: a normal restart leaves no pending removal.
  private removals = new Map<string, { kind: "delete" | "purge"; job: Promise<unknown> }>();
  private readonly elapsedCheckpoint: NodeJS.Timeout;
  constructor(
    readonly config: ServerConfig,
    readonly store: Store,
    readonly factory = new AgentFactory(config, store),
  ) {
    this.memory = new MemoryService(join(config.dataDir, "memory.sqlite"), config.globalMemoryFile ?? join(homedir(), ".pidone", "memory.sqlite"));
    this.factory.memory = this.memory;
    this.prototypeFiles = new PrototypeFiles(config.dataDir);
    try {
      store.recoverPrototypeMoves(this.prototypeFiles);
      this.runner = new CommandRunner(store);
      this.engineering = new Engineering(config, store, this.runner);
      this.previews = new Previews(store, config.dataDir);
      if (!store.sessions().some((s) => s.target === "main"))
        store.createSession("Main · 新的讨论");
      this.elapsedCheckpoint = setInterval(() => {
        try {
          this.store.checkpointElapsed();
        } catch {
          // Timing persistence is independent from execution, logs and clients.
        }
      }, ELAPSED_CHECKPOINT_INTERVAL_MS);
      this.elapsedCheckpoint.unref?.();
    } catch (error) { this.memory.close(); throw error; }
  }
  snapshot(): Snapshot {
    const pendingMainActionIds = this.store.pendingMainActions().map(item => item.id);
    return {
      hasPendingMainActions: pendingMainActionIds.length > 0,
      pendingMainActionIds,
      project: basename(this.config.project),
      sessions: this.store.visibleSessions(),
      tasks: this.store.listTasks(),
      busySessionIds: [
        ...new Set([
          ...this.conversations.keys(),
          ...this.store
            .executions()
            .filter((e) => e.status === "running" && e.role !== "worker")
            .map((e) => e.sessionId),
        ]),
      ],
      lastSeq: this.store.lastSeq,
    };
  }
  get hasActivity() {
    return this.taskConfirmations.size > 0 || this.mutations.size > 0 ||
      this.conversations.size > 0 || this.actorPreparations.size > 0 ||
      this.removals.size > 0 || this.detachedOperations.size > 0 ||
      this.runner.hasActivity || this.previews.hasActivity ||
      [...this.taskLayer.scopes.values()].some(scope => !!scope.job || !!scope.leadPromise || scope.workerJobs.size > 0) ||
      this.store.listTasks().some(task => ["queued", "running", "pausing"].includes(task.status));
  }
  /** HTTP controls which acknowledge acceptance before their operation has ended. */
  trackOperation<T>(operation: Promise<T>): Promise<T> {
    this.detachedOperations.add(operation);
    const remove = () => this.detachedOperations.delete(operation);
    void operation.then(remove, remove);
    return operation;
  }
  scope(taskId: string): Scope {
    this.store.task(taskId);
    let scope = this.taskLayer.scopes.get(taskId);
    if (!scope) {
      scope = {
        taskId,
        controller: new AbortController(),
        workers: new Map(),
        workerJobs: new WorkerPool(),
        workerContinuation: 0,
        stopping: false,
      };
      this.taskLayer.scopes.set(taskId, scope);
    }
    return scope;
  }
  async view(taskId: string): Promise<TaskView> {
    const initial = this.store.task(taskId);
    const checklist = await this.engineering.readChecklist(initial);
    // The async checklist may span a lifecycle change. Publish task timing and
    // events from one later synchronous read so the detail cannot pair a new
    // event with an older timer anchor.
    const task = this.store.task(taskId);
    return {
      ...task,
      ...checklist,
      executions: this.store.executions(taskId),
      events: this.store.eventList(taskId),
      checks: this.store.checks(taskId),
    };
  }
  private async changeReaderOptions() {
    const worktrees = [...this.store.listTasks(), ...this.store.listTrash()]
      .flatMap(task => task.worktree ? [task.worktree] : []);
    return { protectedPaths: await projectProtectedPaths(this.config, worktrees) };
  }
  // Read-only projections: no model request, Task mutation or command execution.
  async changeDirectory(taskId: string) {
    return listTaskChangeDirectory(this.store.task(taskId), await this.changeReaderOptions());
  }
  async changeFile(taskId: string, path: string, version: string) {
    return readTaskChangeFile(this.store.task(taskId), path, version,
      await this.changeReaderOptions());
  }
  trash(): Task[] {
    return this.store.listTrash();
  }
  // Read-only projection: no model request, task/session mutation or git write.
  async monitor(taskId: string) {
    const task = this.store.task(taskId);
    const delivery = await deliveryEvidence(
      this.store,
      this.runner,
      this.config,
      task,
    );
    return buildMonitorView(this.store, task, delivery);
  }
  private scopeFacts(taskId: string) {
    const {prototypes, ...task} = this.store.task(taskId);
    const scope = this.taskLayer.scopes.get(taskId);
    const control = scope?.control;
    const block = scope?.integrationBlock;
    return {
      task: prototypes?.length ? { ...task, prototypes } : task,
      ...(prototypes?.length ? { prototypes: this.prototypePaths(prototypes) } : {}),
      control: control ? {
        kind: "goal_update", goal: control.goal, attachments: control.attachments,
      } : undefined,
      integrationBlock: block ? {
        code: block.error.code, reason: block.error.message, nextStep: block.plan ?? block.error.nextStep,
        ...(block.retry ? { canRecheck: true } : {}),
      } : undefined,
      attachments: materialReferences(
        this.config.dataDir,
        task.attachmentIds.map((id) => this.store.attachment(id)),
      ),
    };
  }
  readScope(taskId: string) {
    return {
      ...this.scopeFacts(taskId),
      results: this.store
        .executions(taskId)
        .filter((e) => e.role === "worker" && e.result)
        .slice(-12)
        .map((e) => ({
          id: e.id,
          name: e.name,
          model: e.model,
          result: e.result?.slice(0, 10_000),
        })),
      checks: this.store
        .checks(taskId)
        .slice(-12)
        .map((c) => ({ ...c, output: c.output.slice(-5000) })),
    };
  }
  private compactScope(taskId: string, lead: boolean) {
    const facts = this.scopeFacts(taskId);
    const { task } = facts;
    const workItems = lead ? this.scope(taskId).workerJobs.outcomes(task, this.store)
      .map(({ result, reason, ...item }) => ({
        ...item, reason: reason?.slice(0, 240), reasonTruncated: !!reason && reason.length > 240,
      })) : undefined;
    return { ...facts, ...evidence(this.store, task).summary, workItems };
  }
  private scopeTool(taskId: string, role: "worker" | "taskLead", checkCurrent?: () => void) {
    const read = async (args: ScopeSelector, signal?: AbortSignal) => {
      checkCurrent?.();
      const task = this.store.task(taskId);
      if (args.view === "result" || args.view === "check")
        return evidence(this.store, task).detail(args);
      if (role === "worker") return args.view ? this.compactScope(taskId, false) : this.readScope(taskId);
      const { artifacts, todos } = await this.engineering.readChecklist(task, signal);
      const workerSkills = roleSkillCatalog(await this.factory.resources.snapshot("worker"));
      const current = this.store.task(taskId);
      if (current.goalRevision !== task.goalRevision || current.changeRoot !== task.changeRoot)
        throw new AppError(409, "STALE_GOAL", "任务目标已变化，请重新读取");
      const scope = args.view ? this.compactScope(taskId, true) : {
        ...this.readScope(taskId), workItems: this.scope(taskId).workerJobs.outcomes(current, this.store),
      };
      return { ...scope, task: { ...scope.task, artifacts }, todos, workerSkills };
    };
    return tool("read_scope",
      "读取此 Task 的目标、工件及共享证据。view=summary 取概览，result 配 workerId、check 配 checkId 取详情。无参数取完整公开范围",
      scopeSelector, read);
  }
  private async scopeWithTodos(taskId: string, signal?: AbortSignal) {
    const scope = this.readScope(taskId);
    const { artifacts, todos } = await this.engineering.readChecklist(scope.task, signal);
    return { ...scope, task: { ...scope.task, artifacts }, todos };
  }
  private makeProposal(
    sessionId: string,
    goal: Goal,
    change?: { taskId: string; baseRevision: number },
  ) {
    if (this.store.session(sessionId).target !== "main")
      throw new AppError(403, "MAIN_REQUIRED", "目标需要 Main 明确");
    if (change && this.store.task(change.taskId).status === "completed")
      throw new AppError(
        409,
        "NEW_TASK_REQUIRED",
        "已交付的修改应创建关联的新 Task",
      );
    if (goal.relatedTaskId) this.store.task(goal.relatedTaskId);
    const materials = this.goalMaterials(sessionId, goal, change?.taskId);
    const prototypes = this.goalPrototypes(sessionId, goal, change?.taskId);
    const proposal: Proposal = {
      ...goal,
      ...change,
      ...(prototypes.length
        ? { prototypes, prototypeDigests: this.prototypeDigests(prototypes) }
        : {}),
      ...(goal.tags === undefined ? {} : { tags: normalizeTagList(goal.tags) }),
      id: newId("P"),
      attachmentIds: materials.map((file) => file.id),
      attachments: materials,
    };
    return proposal;
  }
  private publishProposal(sessionId: string, proposal: Proposal) {
    this.store.publishProposal(
      sessionId,
      proposal.review ? "OpenSpec 提案已就绪。" : "请确认这个交付目标，确认后我会自动推进。",
      proposal,
    );
    return { proposalId: proposal.id, awaitingUserConfirmation: true };
  }
  proposal(sessionId: string, goal: Goal, change?: { taskId: string; baseRevision: number }) {
    return this.publishProposal(sessionId, this.makeProposal(sessionId, goal, change));
  }
  reviewTaskScope(sessionId: string, scope: string) {
    if (this.store.session(sessionId).target !== "main")
      throw new AppError(403, "MAIN_REQUIRED", "范围评审仅在 Main 会话中发起");
    const message = this.store.askQuestion(sessionId, redactText(scope), {
      kind: "action",
      purpose: "task-scope",
      options: [{ id: "propose", label: "按此范围拟提案" }],
    }, { type: "attention", taskId: null }, { role: "main" });
    return { questionId: message.id, awaitingAnswer: true };
  }
  private requireReviewedScope(sessionId: string, scopeId: string) {
    if (this.store.session(sessionId).target !== "main")
      throw new AppError(403, "MAIN_REQUIRED", "范围评审仅在 Main 会话中发起");
    const scope = this.store.currentScopeQuestion(sessionId);
    if (scope?.id !== scopeId || !scope.confirmed)
      throw new AppError(409, "SCOPE_REVIEW_REQUIRED", "请先在当前 Main 会话确认 Explore 范围");
  }
  private taskDraft(sessionId: string, scopeId: string, changeName: string) {
    return join(this.config.dataDir, "sessions", sessionId, "planning", scopeId, changeName);
  }
  private proposalSnapshot(sessionId: string, proposalId: string) {
    return join(this.config.dataDir, "sessions", sessionId, "proposal-reviews", proposalId);
  }
  async prepareTaskPlan(sessionId: string, scopeId: string, signal = new AbortController().signal) {
    this.requireReviewedScope(sessionId, scopeId);
    const changeName = newId("task");
    const cwd = this.taskDraft(sessionId, scopeId, changeName);
    const writeDirectory = await this.engineering.prepareDraft(cwd, changeName, signal);
    this.requireReviewedScope(sessionId, scopeId);
    return { changeName, cwd, writeDirectory };
  }
  async publishTaskProposal(sessionId: string, goal: Goal, scopeId: string, changeName: string, signal = new AbortController().signal) {
    draftNameSchema.parse(changeName);
    this.requireReviewedScope(sessionId, scopeId);
    const proposal = this.makeProposal(sessionId, goal);
    const snapshot = this.proposalSnapshot(sessionId, proposal.id);
    if (this.store.reviewedChangeWasCreated(changeName))
      throw new AppError(409, "PROPOSAL_ALREADY_CREATED", "这个 change 已交接给 Task，请为新任务准备独立 change");
    const captured = await this.engineering.snapshotPlanWithPreview(
      this.taskDraft(sessionId, scopeId, changeName), snapshot, changeName, proposal.id, signal,
      await this.changeReaderOptions());
    this.requireReviewedScope(sessionId, scopeId);
    signal.throwIfAborted();
    if (this.store.reviewedChangeWasCreated(changeName))
      throw new AppError(409, "PROPOSAL_ALREADY_CREATED", "这个 change 已交接给 Task，请为新任务准备独立 change");
    return this.publishProposal(sessionId, {
      ...proposal,
      review: { scopeId, changeName, files: captured.files, preview: captured.preview },
    });
  }
  async readProposalChange(sessionId: string, proposalId: string): Promise<ChangeDirectory> {
    const proposal = this.store.reviewProposal(sessionId, proposalId);
    if (!proposal?.review)
      throw new AppError(404, "PROPOSAL_NOT_FOUND", "找不到这份提案");
    const { review } = proposal;
    const safePath = (value: string) => {
      if (hasRegisteredSecret(value)) return null;
      try { return changePathSegments(value).join("/"); } catch { return null; }
    };
    const files = new Map<string, { path: string }>();
    if (review.preview) {
      for (const file of review.preview.files) {
        const path = safePath(file.path);
        if (path) files.set(path, { path });
      }
      const trackedPath = review.preview.trackedPath
        ? safePath(review.preview.trackedPath) : null;
      return {
        source: "proposal",
        version: review.preview.version || proposal.id,
        files: [...files.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
        trackedPath,
        limited: review.preview.limited === true,
      };
    }
    // Older records only ever exposed the saved install list; never rescan the
    // snapshot or the live draft to fill in missing files, and keep its
    // .openspec.yaml hidden as before.
    for (const file of review.files) {
      if (file.path === ".openspec.yaml") continue;
      const path = safePath(file.path);
      if (path) files.set(path, { path });
    }
    const tracked = review.files.find(file =>
      file.tracked && file.path !== ".openspec.yaml" && safePath(file.path));
    return {
      source: "proposal",
      version: proposal.id,
      files: [...files.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
      trackedPath: tracked ? safePath(tracked.path) : null,
      limited: false,
      legacy: true,
    };
  }
  async readProposalFile(sessionId: string, proposalId: string, path: string): Promise<ChangeFile> {
    const notFound = () => new AppError(404, "PROPOSAL_FILE_NOT_FOUND", "找不到这份提案的工件");
    const proposal = this.store.reviewProposal(sessionId, proposalId);
    if (!proposal?.review) throw notFound();
    const { review } = proposal;
    let normalized: string;
    try { normalized = changePathSegments(path).join("/"); }
    catch { throw notFound(); }
    if (normalized !== path || hasRegisteredSecret(path)) throw notFound();
    const preview = review.preview;
    const file = preview
      ? preview.files.find(entry => entry.path === path)
      : path === ".openspec.yaml" ? undefined : review.files.find(entry => entry.path === path);
    if (!file) throw notFound();
    if ("unavailable" in file && file.unavailable)
      return { path, kind: "unavailable", reason: file.unavailable };
    if (!("digest" in file) || typeof file.digest !== "string" || !file.digest)
      throw new AppError(409, "PROPOSAL_CHANGED", `评审工件记录不完整：${path}`);
    const version = preview?.version || proposal.id;
    const snapshot = this.proposalSnapshot(sessionId, proposalId);
    // Keep the reviewed snapshot inside this data directory; a replaced parent
    // link must not turn this proposal into a reader for another location.
    try { await existingWithin(this.config.dataDir, snapshot); }
    catch { throw notFound(); }
    const read = await readChangeEntry({
      source: "proposal",
      root: snapshot,
      version,
    }, path, undefined, {
      ...await this.changeReaderOptions(),
      sourceParent: this.config.dataDir,
    });
    if (read.file.kind === "unavailable") return read.file;
    if (!read.bytes || changeFileDigest(read.bytes) !== file.digest)
      throw new AppError(409, "PROPOSAL_CHANGED", `评审工件已变化：${path}`);
    return read.file;
  }
  private prototypePaths(refs: PrototypeReference[]) {
    return refs.map((ref) => ({
      title: ref.title,
      path: this.prototypeFiles.absolute(ref),
    }));
  }

  private prototypeDigests(refs: PrototypeReference[]) {
    return Object.fromEntries(
      refs.map((ref) => [ref.path, fingerprint(this.prototypeFiles.readAttachment(ref))]),
    );
  }

  private goalPrototypes(sessionId: string, goal: Goal, taskId?: string) {
    const current = taskId ? (this.store.task(taskId).prototypes ?? []) : [];
    const selected = goal.prototypes ?? current;
    if (!selected.length) return [];
    const related = goal.relatedTaskId ? this.store.task(goal.relatedTaskId).prototypes ?? [] : [];
    const inherited = [...current, ...related];
    const unique = new Map(selected.map(ref => [ref.path, ref]));
    return Array.from(unique.values(), ref => {
      // The named directory under this Main session is the attachment.
      // Its presence on a particular revision of a chat preview is irrelevant.
      if (hasRegisteredSecret(ref.title) || hasRegisteredSecret(ref.path))
        throw new AppError(400, "INVALID_MATERIAL", "附件引用含受保护的数据");
      if (ref.path.startsWith(`sessions/${sessionId}/attachments/`))
        return ref;
      if (ref.path.startsWith("tasks/")) {
        const known = inherited.find(item => item.path === ref.path) ??
          this.store.sessionTaskPrototype(sessionId, ref.path);
        if (known) return known;
      }
      throw new AppError(400, "INVALID_MATERIAL", "目标附件不属于此会话或任务");
    });
  }

  private commitTaskMaterials<T>(
    sessionId: string,
    taskId: string,
    files: Attachment[],
    refs: PrototypeReference[],
    digests: Record<string, string> | undefined,
    save: (refs: PrototypeReference[], beforeWrite?: () => void) => T,
    requireReviewedVersion = false,
  ) {
    const checkFiles = files.length ? () => requireReadableAttachments(this.config.dataDir, files) : undefined;
    if (!refs.length) return save([], checkFiles);
    const moves = new FileMoves();
    let result: T;
    try {
      const handoffs = refs.map((ref) =>
        this.prototypeFiles.attach(ref, taskId, digests?.[ref.path], moves, requireReviewedVersion),
      );
      const attached = handoffs.map(({ target }) => target);
      result = save(attached, () => {
        for (const [i, ref] of refs.entries()) {
          const target = attached[i]!;
          if (ref.path !== target.path) {
            const digest = fingerprint(this.prototypeFiles.read(target));
            this.store.relocatePrototype(sessionId, ref.path, target, handoffs[i]!.sourceDigest, digest);
          }
        }
        checkFiles?.();
      });
    } catch (error) {
      moves.rollback();
      throw error;
    }
    moves.finish();
    this.store.event({
      sessionId,
      kind: "message",
      summary: "原型附件已关联",
      data: { previewUpdated: true },
    });
    return result;
  }

  private goalMaterials(sessionId: string, goal: Goal, taskId?: string) {
    const task = taskId ? this.store.task(taskId) : undefined;
    const related = goal.relatedTaskId
      ? this.store.task(goal.relatedTaskId)
      : undefined;
    const selected = goal.attachmentIds ?? task?.attachmentIds ?? [];
    if (!selected.length) return [];
    const inherited = new Set([...(task?.attachmentIds ?? []), ...(related?.attachmentIds ?? [])]);
    return [...new Set(selected)].map(id => {
      const file = this.store.attachment(id);
      if (file.sessionId !== sessionId && !inherited.has(id))
        throw new AppError(400, "INVALID_MATERIAL", "目标包含不存在或未关联的附件");
      return file;
    });
  }
  private readableCardMaterials(sessionId: string, proposal: Proposal) {
    const materials = this.goalMaterials(sessionId, proposal, proposal.taskId);
    requireReadableAttachments(this.config.dataDir, materials);
    // This server-owned card was authorized when Main proposed it. Opening a
    // task does not select another attachment from the conversation.
    for (const ref of proposal.prototypes ?? []) this.prototypeFiles.readAttachment(ref);
    return materials;
  }

  private diagnosePlanningFailure(sessionId: string, card: Proposal, cause: unknown) {
    if ((!card.attachmentIds?.length && !card.prototypes?.length) ||
        (cause instanceof AppError && cause.code === "ATTACHMENT_UNAVAILABLE")) return cause;
    // The lead can stop planning after an unsuccessful native read. Diagnose
    // that from the card's files rather than interpreting the agent's reply.
    try {
      this.readableCardMaterials(sessionId, card);
    } catch (error) {
      if (error instanceof AppError && error.code === "ATTACHMENT_UNAVAILABLE") return error;
    }
    return cause;
  }

  async confirm(
    sessionId: string,
    proposalId: string,
    action: "confirm" | "reject" = "confirm",
  ) {
    const session = this.store.session(sessionId),
      proposal = session.pendingProposal;
    if (session.target !== "main" || !proposal || proposal.id !== proposalId)
      throw new AppError(
        409,
        "PROPOSAL_CHANGED",
        "当前目标摘要已变化，请刷新后确认",
      );
    if (this.closed)
      throw new AppError(409, "TASK_CONFIRMATION_CANCELLED", "工作台正在关闭，请稍后重试");
    // A rejection only records the user's decision and hands the discussion
    // back to Main; it creates no Task and leaves the confirmed goal intact.
    if (action === "reject") {
      // Do not attach the proposal reference: apply_confirmed_change treats a
      // user message carrying the proposal id as execution approval.
      this.store.message(
        sessionId,
        "user",
        `暂不${proposal.taskId ? "修改目标" : "创建任务"}：${proposal.title}`,
      );
      this.store.patchSession(sessionId, { pendingProposal: null });
      this.tellMain(
        sessionId,
        JSON.stringify({
          event: "proposal_rejected",
          proposal,
          ...(proposal.taskId ? { scope: this.readScope(proposal.taskId) } : {}),
        }),
      );
      return { rejected: true, accepted: true };
    }
    const materials = this.readableCardMaterials(sessionId, proposal);
    const checkModels = () => Promise.all([
      this.factory.resolveModel("taskLead"), this.factory.resolveModel("worker"),
    ]);
    if (proposal.taskId && proposal.baseRevision) {
      const taskId = proposal.taskId;
      const accept = async (signal: AbortSignal) => {
        try {
          await this.selectGoalModels(taskId, signal, checkModels);
          signal.throwIfAborted();
        } catch (error) {
          if (signal.aborted) throw new AppError(409, "GOAL_CONFIRMATION_CANCELLED", "本次目标变更确认已取消");
          throw error;
        }
        if (this.store.session(sessionId).pendingProposal?.id !== proposalId)
          throw new AppError(409, "PROPOSAL_CHANGED", "当前目标摘要已变化，请刷新后确认");
        this.store.message(sessionId, "user", "确认目标并执行", { proposal });
        this.store.patchSession(sessionId, { pendingProposal: null });
      };
      const update = this.startGoalUpdate(sessionId, taskId, proposal.baseRevision, proposal, accept, proposal);
      await update.authorization;
      void update.done.catch((error) => {
        this.tellMain(
          sessionId,
          JSON.stringify({ event: "goal_update_failed", proposal, error: errorText(error), scope: this.readScope(taskId) }),
        );
      });
      return { taskId, accepted: true };
    }
    if (!proposal.review)
      throw new AppError(409, "PROPOSAL_REVIEW_REQUIRED", "请在原 Main 会话确认 Explore 范围并审阅 OpenSpec 提案");
    this.requireReviewedScope(sessionId, proposal.review.scopeId);
    if (this.taskConfirmations.has(proposalId))
      throw new AppError(409, "TASK_CONFIRMATION_IN_PROGRESS", "正在为该目标准备工作区，请等待确认结果");
    const controller = new AbortController();
    const { signal } = controller;
    const done = checkModels().then(() => {
      signal.throwIfAborted();
      if (this.store.session(sessionId).pendingProposal?.id !== proposalId)
        throw new AppError(409, "PROPOSAL_CHANGED", "当前目标摘要已变化，请刷新后确认");
      return this.createConfirmedTask(sessionId, proposal, proposal.review!, materials, signal);
    });
    this.taskConfirmations.set(proposalId, { controller, done });
    try {
      return await done;
    } finally {
      this.taskConfirmations.delete(proposalId);
    }
  }
  private async createConfirmedTask(sessionId: string, proposal: Proposal, review: ProposalReview, materials: Attachment[], signal: AbortSignal) {
    // Retrying a pending proposal must target the same branch and checkout.
    const id = `T-${proposal.id.slice(2)}`;
    const prepared = await this.engineering.prepareWorkspace(id, signal).catch((error: unknown) => {
      if (error instanceof AppError) throw error;
      throw new AppError(409, "WORKTREE_PREPARE_FAILED", `无法准备任务工作区。\n${errorText(error)}`);
    });
    const stamp = now();
    const task: Task = {
      id,
      title: proposal.title,
      confirmedGoal: proposal.goal,
      criteria: proposal.criteria,
      attachmentIds: proposal.attachmentIds ?? [],
      tags: proposal.tags ?? [],
      originMainSessionId: sessionId,
      relatedTaskId: proposal.relatedTaskId ?? null,
      implementationStarted: false,
      elapsed: { state: "not-started", revision: 0 },
      goalRevision: 1,
      status: "queued",
      phase: "目标已确认，等待启动",
      pauseReason: null,
      ...prepared.workspace,
      changeName: review.changeName,
      changeRoot: null,
      artifacts: {},
      commitSha: null,
      mergeSha: null,
      result: null,
      createdAt: stamp,
      updatedAt: stamp,
      deletedAt: null,
    };
    let installed: Awaited<ReturnType<Engineering["installReviewedPlan"]>> | undefined;
    try {
      if (this.store.session(sessionId).pendingProposal?.id !== proposal.id)
        throw new AppError(409, "PROPOSAL_CHANGED", "当前目标摘要已变化，请刷新后确认");
      installed = await this.engineering.installReviewedPlan(task, this.proposalSnapshot(sessionId, proposal.id), review.files, signal);
      Object.assign(task, installed.plan);
      signal.throwIfAborted();
      if (this.store.session(sessionId).pendingProposal?.id !== proposal.id)
        throw new AppError(409, "PROPOSAL_CHANGED", "当前目标摘要已变化，请刷新后确认");
      this.requireReviewedScope(sessionId, review.scopeId);
      if (this.store.reviewedChangeWasCreated(review.changeName))
        throw new AppError(409, "PROPOSAL_ALREADY_CREATED", "这个 change 已交接给 Task");
      this.commitTaskMaterials(
        sessionId,
        id,
        materials,
        proposal.prototypes ?? [],
        proposal.prototypeDigests,
        (refs, beforeWrite) => {
          if (refs.length) task.prototypes = refs;
          this.store.insertConfirmedTask(
            task,
            refs.length ? { ...proposal, prototypes: refs } : proposal,
            beforeWrite,
          );
        },
        true,
      );
    } catch (error) {
      try {
        await installed?.cleanup();
        if (prepared.discard && !this.store.listTasks().some(saved => saved.id === task.id))
          await prepared.discard();
      } catch (cleanupError) {
        throw new AppError(409, "WORKTREE_PREPARE_FAILED",
          `工作区 ${task.worktree} 需要核对。\n${errorText(error)}\n${errorText(cleanupError)}`);
      }
      throw error;
    }
    this.scope(task.id);
    this.tellMain(
      sessionId,
      JSON.stringify({ event: "task_created", scope: this.readScope(task.id) }),
    );
    this.schedule();
    return task;
  }
  private memoryTools(role: "main" | "taskLead" | "worker") {
    return [
      tool("search_memory", "按需搜索记忆标题和正文，默认搜索当前角色组；Main 可指定其他组", z.object({ q: z.string().max(500).default(""), role: roleSchema.optional(), scope: memoryScopeSchema.optional(), type: memoryTypeSchema.optional() }).strict(),
        ({ role: target, ...query }) => this.memory.searchForRole(role, { ...query, role: target ?? role })),
      tool("read_memory", "读取一条记忆的完整正文", z.object({ id: z.string().min(1) }).strict(),
        ({ id }) => this.memory.readForRole(role, id)),
    ];
  }
  private mainTools(sessionId: string) {
    return [
      ...this.memoryTools("main"),
      tool("propose_memory", "提出记忆新增、修改或删除，必须由用户确认后执行", z.object({ operation: z.enum(["create", "update", "delete"]), id: z.string().optional(), after: memoryCreateSchema.optional() }).strict(),
        ({ operation, id, after }) => this.memory.propose(sessionId, operation, id ? this.memory.get(id) : null, after ?? null, new Date(Date.now() + 30 * 60_000).toISOString())),
      tool(
        "send_message",
        "向当前 Main 会话发送一条完整公开消息；需要用户关注时选择 attention，普通沟通选择 normal",
        messageSendInput,
        (args) => {
          const message = this.store.message(
            sessionId,
            "assistant",
            redactText(args.content),
            { type: args.type },
            { role: "main" },
          );
          return {
            messageId: message.id,
            sessionId: message.sessionId,
            type: message.type,
          };
        },
      ),
      tool("review_task_scope", "发布 Explore 范围卡；用户确认后才能拟提案",
        z.object({ scope: z.string().trim().min(1).max(5000) }),
        ({ scope }) => this.reviewTaskScope(sessionId, scope)),
      tool("prepare_task_plan", "按已确认的 Explore 范围准备 OpenSpec change 草稿",
        z.object({ scopeId: scopeIdSchema }),
        ({ scopeId }, signal) => this.prepareTaskPlan(sessionId, scopeId, signal)),
      tool("propose_task", "发布已写好且可实施的 OpenSpec 提案，在 Chat 等待用户创建任务",
        goalSchema.extend({ scopeId: scopeIdSchema, changeName: draftNameSchema }),
        ({ scopeId, changeName, ...goal }, signal) => this.publishTaskProposal(sessionId, goal, scopeId, changeName, signal)),
      tool("dismiss_task_proposal", "用户明确表示暂不创建时，撤回当前待确认的新 Task 提案",
        z.object({ proposalId: z.string().regex(/^P-[a-f0-9]+$/) }),
        ({ proposalId }) => {
          const pending = this.store.session(sessionId).pendingProposal;
          if (pending?.id !== proposalId || pending.taskId)
            throw new AppError(409, "PROPOSAL_CHANGED", "当前新 Task 提案已变化");
          return this.confirm(sessionId, proposalId, "reject");
        }),
      tool(
        "prepare_prototype",
        "仅在需要制作原型时使用：准备当前会话的可写目录，返回 writeDirectory 和 prototype 引用。slug 用小写 kebab-case；相同 slug 续改，已进入评审自动升版，保留对比可传 nextVersion。",
        z.object({
          slug: prototypeSlug,
          title: z.string().trim().min(1).max(200),
          nextVersion: z.boolean().optional(),
          legacy: z.object({
            messageId: z.string().regex(/^msg-[a-f0-9]+$/),
            variantId: z.string(),
            revision: z.number().int().positive(),
          }).optional().describe("仅在用户明确采用当前会话的旧单文件原型时传入其确切版本和方案。"),

        }),
        ({ slug, title, nextVersion, legacy }) => {
          let html: string | undefined;
          if (legacy) {
            const card = this.store.visualPreview(sessionId, legacy.messageId);
            const selected = card.variants.find(v => v.id === legacy.variantId);
            if (card.revision !== legacy.revision || selected?.format !== "html" || selected.prototype || !selected.content)
              throw new AppError(409, "PROTOTYPE_CHANGED", "找不到指定版本的旧单文件方案");
            html = selected.content;
          }
          const { refs, frozen } = this.store.prototypeSources(sessionId);
          return this.prototypeFiles.prepare(
            sessionId,
            slug,
            title,
            [...refs.values()],
            frozen,
            !!nextVersion,
            html,
          );
        },
      ),
      tool(
        "publish_preview",
        "发布当前会话的原型目录或说明图。目录方案传 id、label、format=html 和 prepare_prototype 的 prototype 引用。图片传 format 和 content。修订传原 messageId；明确提交评审可传 review=true。返回摘要。",
        publishPreviewSchema,
        (args, signal) => {
          if (args.variants.some((v) => v.format === "html" && !v.prototype))
            throw new AppError(
              400,
              "INVALID_PROTOTYPE",
              "请先用 prepare_prototype 写入目录，再发布其引用",
            );
          return this.store.publishPreview(
            sessionId,
            args,
            signal,
            this.prototypeFiles,
          );
        },
      ),
      tool(
        "ask_user",
        "在当前 Main 会话发布一个结构化问题并结束本轮；用户回答后会收到 question_answer 事实",
        mainQuestionInputSchema,
        (args) => this.publishQuestion(sessionId, null, undefined, args),
      ),
      tool(
        "list_tasks",
        "查询当前项目 Task 的公开摘要；deleted 为 true 时查询回收站",
        z.object({ deleted: z.boolean().optional() }),
        (args) =>
          (args.deleted ? this.store.listTrash() : this.store.listTasks()).map(
            (t) => ({
              id: t.id,
              title: t.title,
              status: t.status,
              phase: t.phase,
              goalRevision: t.goalRevision,
              relatedTaskId: t.relatedTaskId,
              tags: t.tags,
              result: t.result,
              deletedAt: t.deletedAt,
            }),
          ),
      ),
      tool(
        "get_task",
        "按需读取 Task 目标、计划、公开结果和证据；回收站任务可按原 ID 读取",
        taskRef,
        (args, signal) => this.scopeWithTodos(args.taskId, signal),
      ),
      tool(
        "set_task_tags",
        "按用户明确要求替换本项目 Task 的完整标签列表；空列表表示清空，只修改元数据",
        z.object({ taskId: z.string().min(1), tags: tagListSchema }),
        (args) => {
          const task = this.store.setTaskTags(
            args.taskId,
            normalizeTagList(args.tags),
          );
          return { taskId: task.id, tags: task.tags };
        },
      ),
      tool(
        "delete_task",
        "把 Task 移入回收站；先停止其全部活动，之后可恢复，不清理工程文件或聊天历史",
        taskRef,
        (args) => this.deleteTask(args.taskId),
      ),
      tool(
        "restore_task",
        "把回收站中的 Task 恢复为删除前状态并回到正常集合；不会自动继续执行",
        taskRef,
        (args) => this.restoreTask(args.taskId),
      ),
      tool(
        "purge_task",
        "彻底删除回收站中的指定 Task 管理记录；须已取得用户对该任务不可恢复后果的明确确认",
        taskRef.extend({ confirmed: z.literal(true) }),
        (args) => this.purgeTask(args.taskId, args.confirmed),
      ),
      tool(
        "pause_task",
        "明确暂停整个 Task 与 Workers，保留进度",
        taskRef.extend({ reason: z.string().optional() }),
        (args) =>
          this.pause(args.taskId, args.reason ?? "用户通过 Main 暂停任务"),
      ),
      tool(
        "resume_task",
        "根据用户明确指令继续暂停或失败的任务；已完成任务不能重开",
        taskRef.extend({ decision: z.string().trim().min(1).max(4000).optional().describe("用户对本任务转交事项给出的决定") }),
        (args) => {
          const task = this.store.task(args.taskId);
          const user = this.store
            .messages(sessionId)
            .findLast((message) => message.role === "user");
          if (!user || user.createdAt <= task.updatedAt)
            throw new AppError(
              403,
              "USER_INPUT_REQUIRED",
              "暂停后需要用户明确继续，不可根据后台通知自动恢复",
            );
          if (args.decision && task.originMainSessionId !== sessionId)
            throw new AppError(409, "DECISION_SESSION_MISMATCH", "请在发起此 Task 的 Main 会话交回决定");
          return this.resume(args.taskId, args.decision);
        },
      ),
      tool(
        "propose_change",
        "明确执行中目标变更并等待用户确认",
        goalSchema.extend({
          taskId: z.string(),
          baseRevision: z.number().int().positive(),
        }),
        (args) => this.proposal(sessionId, args, args),
      ),
      tool(
        "apply_confirmed_change",
        "基于最新版本合并已经获用户确认的目标变更；只在语义兼容时调用",
        goalSchema.extend({
          taskId: z.string(),
          baseRevision: z.number().int().positive(),
          proposalId: z.string(),
        }),
        async (args) => {
          const confirmed = this.store.confirmedGoalChange(sessionId, args.taskId, args.proposalId);
          if (!confirmed)
            throw new AppError(403, "CONFIRMATION_REQUIRED", "找不到该变更的有效用户确认");
          if (
            args.prototypes !== undefined &&
            JSON.stringify(args.prototypes) !==
              JSON.stringify(confirmed.prototypes)
          )
            throw new AppError(
              409,
              "PROTOTYPE_CHANGED",
              "原型材料与已确认目标不一致",
            );
          return this.startGoalUpdate(sessionId, args.taskId, args.baseRevision, {
            ...args,
            id: confirmed.id,
            prototypes: confirmed.prototypes,
            prototypeDigests: confirmed.prototypeDigests,
          } as Proposal, undefined, confirmed).done;
        },
      ),
      tool(
        "publish_delivery",
        "将已验证的实际交付链接及结果呈现给发起会话",
        taskRef,
        (args) => {
          const task = this.store.task(args.taskId);
          if (
            task.originMainSessionId !== sessionId ||
            task.status !== "completed" ||
            !task.result
          )
            throw new AppError(
              409,
              "NO_DELIVERY",
              "当前会话没有该任务的已验证交付结果",
            );
          // The system delivery record must not suppress Main's completion
          // message; only a previous assistant delivery is a duplicate.
          if (
            !this.store
              .messages(sessionId)
              .some(
                (m) =>
                  m.role === "assistant" &&
                  m.delivery &&
                  m.taskId === task.id,
              )
          )
            this.store.message(
              sessionId,
              "assistant",
              `**${task.title}** 已完成。\n\n${task.result.summary}`,
              {
                taskId: task.id,
                delivery: task.result,
                type: "completion",
              },
              { role: "main" },
            );
          return task.result;
        },
      ),
    ];
  }
  // Serialize only connection selection/cache binding, never SDK initialization
  // or model execution. Pending accepted messages reserve their original slot.
  private async prepareActor<T>(key: string, action: () => Promise<T>): Promise<T> {
    const previous = this.actorPreparations.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const tail = previous.then(() => gate);
    this.actorPreparations.set(key, tail);
    await previous;
    try {
      if (this.closed) throw new DOMException("Server is closing", "AbortError");
      return await action();
    } finally {
      release();
      if (this.actorPreparations.get(key) === tail) this.actorPreparations.delete(key);
    }
  }
  private pinned(slot: ActorSlot) {
    return slot.users > 0 || (!!slot.promise && !slot.actor && !slot.failed) ||
      (!!slot.actor && (!slot.actor.sdk.isIdle || slot.actor.sdk.pendingMessageCount > 0 || !!slot.actor.hasHeldInputs));
  }
  async chatCandidates(sessionId: string, kind: "file" | "skill", query: string) {
    const session = this.store.session(sessionId);
    const task = session.taskId ? this.store.task(session.taskId) : undefined;
    return this.prepareActor(task ? `lead:${task.id}` : `main:${sessionId}`, async () => {
      if (kind === "file") {
        const scope = task ? this.taskLayer.scopes.get(task.id) : undefined;
        const slot = scope?.leadSlot;
        const leadActive = scope?.lead && (!scope.lead.sdk.isIdle || scope.lead.sdk.pendingMessageCount > 0);
        const active = !!scope?.control || !!leadActive || !!(scope?.leadPromise && !scope.lead) || !!(slot && this.pinned(slot));
        return fileCandidates((active && (slot?.cwd ?? scope?.leadCwd)) || task?.worktree || this.config.project, query);
      }
      const fresh = await this.factory.resources.snapshot(task ? "taskLead" : "main");
      if (!task) {
        const slot = this.mainLayer.agents.get(sessionId);
        return skillCandidates(slot && this.pinned(slot) ? slot.resources : fresh, query);
      }
      const scope = this.taskLayer.scopes.get(task.id);
      const slot = scope?.leadSlot;
      const leadActive = scope?.lead && (!scope.lead.sdk.isIdle || scope.lead.sdk.pendingMessageCount > 0);
      const resources = slot && (scope?.control || this.pinned(slot)) ? slot.resources
        : scope?.control || leadActive || (scope?.leadPromise && !scope.lead) ? scope?.lead?.resources ?? scope?.leadResources ?? fresh
        : fresh;
      return skillCandidates(resources, query);
    });
  }
  private async lease(slot: ActorSlot, forget: () => void): Promise<ActorLease> {
    const releaseUse = await this.factory.resources.use(slot.resources);
    slot.users++;
    let released = false;
    return { slot, release: () => {
      if (released) return;
      released = true; slot.users--;
      releaseUse();
      if (!slot.users && (!slot.promise || slot.failed)) forget();
    } };
  }
  private acquireMain(sessionId: string, validate?: (model: ModelResolution["model"]) => void) {
    return this.prepareActor(`main:${sessionId}`, async () => {
      let slot = this.mainLayer.agents.get(sessionId);
      const fresh = await this.factory.resources.snapshot("main");
      const prepared = slot && this.pinned(slot) ? slot.prepared : await this.factory.resolveModel("main");
      validate?.(prepared.model);
      const resources = slot && this.pinned(slot) ? slot.resources : fresh;
      if (!slot || slot.failed || (!this.pinned(slot) && (
        prepared.key !== slot.prepared.key || fresh.key !== slot.resources.key
      ))) {
        slot?.actor?.dispose(); slot = { prepared, resources, users: 0 };
        this.mainLayer.agents.set(sessionId, slot);
      }
      const selected = slot;
      return this.lease(selected, () => {
        if (this.mainLayer.agents.get(sessionId) === selected) this.mainLayer.agents.delete(sessionId);
      });
    });
  }
  private modelAvailability(sessionId: string, taskId?: string, worker?: () => Actor | undefined, isCurrent: () => boolean = () => true) {
    return (state: "waiting" | "recovered") => {
      if (this.closed || !isCurrent()) return;
      if (worker) {
        const actor = worker();
        if (!actor || !taskId || actor.record.status !== "running") return;
        this.store.event({ taskId, sessionId, actorId: actor.record.id, role: "worker", model: actor.record.model,
          kind: "agent", summary: state === "waiting" ? "模型接口暂不可用（503），等待自动重试" : "模型接口已恢复，继续执行",
          data: { modelAvailability: state } });
        return;
      }
      const reply = this.store.currentReplyActivities().find(item => item.sessionId === sessionId && item.status === "running");
      if (!reply) return;
      // The actor owns this activity and persists it at completion. Append to
      // its current event array so subsequent SDK events retain this evidence.
      reply.events.push({ kind: state === "waiting" ? "model_waiting" : "model_recovered" });
      this.store.replyActivity({ ...reply });
    };
  }
  private startMain(slot: ActorSlot, sessionId: string) {
    return slot.promise ??= this.factory.createActor({
      role: "main", taskId: null, sessionId, name: "Main", cwd: this.config.project,
      tools: this.mainTools(sessionId), persistConversation: true, preparedModel: slot.prepared,
      resources: slot.resources,
      onModelAvailability: this.modelAvailability(sessionId, undefined, undefined, () => this.mainLayer.agents.get(sessionId) === slot),
    }).then((actor) => { slot.actor = actor; return actor; })
      .catch((error) => { slot.failed = true; throw error; });
  }
  async send(
    sessionId: string,
    content: string,
    inputs: AttachmentInput[] = [],
    references: ChatReference[] = [],
  ) {
    const session = this.store.session(sessionId);
    if (session.taskId) {
      const task = this.store.task(session.taskId);
      this.ensureNotRemoving(task.id);
      if (task.deletedAt)
        throw new AppError(
          409,
          "TASK_DELETED",
          "Task 已在回收站，恢复后才能发送消息",
        );
      if (task.status === "pausing")
        throw new AppError(
          409,
          "TASK_PAUSING",
          "任务正在暂停，请稍后发送；草稿会保留",
        );
    }
    if (
      session.target === "main" &&
      !inputs.length &&
      !references.length &&
      session.pendingProposal?.taskId &&
      /^(确认并执行|确认目标并执行|开始执行|就按这个做)[。！!\s]*$/.test(
        content.trim(),
      )
    )
      return this.confirm(sessionId, session.pendingProposal.id);
    const files = await prepareAttachments(inputs);
    const validate = (model: ModelResolution["model"]) => {
      if (files.some((file) => imageMimeTypes.includes(file.mimeType)) && !model.input.includes("image"))
        throw new AppError(
          400,
          "IMAGES_UNSUPPORTED",
          "当前会话模型不支持图片，请移除图片或配置支持视觉的模型",
        );
    };
    const lease = session.target === "main" ? await this.acquireMain(sessionId, validate)
      : await this.acquireLead(this.store.task(session.taskId!), validate);
    let message;
    let referenceMaterials = "";
    try {
      if (references.length) {
        const root = session.taskId ? this.store.task(session.taskId).worktree ?? this.config.project : this.config.project;
        if (session.taskId && references.some((ref) => ref.kind === "file") && lease.slot.cwd &&
          await realpath(root).catch(() => "") !== await realpath(lease.slot.cwd).catch(() => ""))
          throw new AppError(400, "INVALID_REFERENCE", "工作区已改变，请重新选择文件");
        referenceMaterials = await referencePrompt(root, lease.slot.resources, content, references);
      }
      await saveAttachmentFiles(this.config.dataDir, files);
      if (this.closed) throw new DOMException("Server is closing", "AbortError");
      message = this.store.message(sessionId, "user", content, {
        taskId: session.taskId,
        attachments: files,
      });
    } catch (error) {
      lease.release();
      await removeAttachmentFiles(this.config.dataDir, files);
      throw error;
    }
    const baseText = materialPrompt(
      this.config.dataDir,
      content,
      message.attachments,
    );
    const text = references.length ? `用户消息：\n${baseText}\n\n用户选择的参考资料：\n${referenceMaterials}` : baseText;
    const images: ImageContent[] = files
      .filter((file) => imageMimeTypes.includes(file.mimeType))
      .map((file) => ({
        type: "image",
        mimeType: file.mimeType,
        data: file.bytes.toString("base64"),
      }));
    if (
      session.target === "main" &&
      this.store.messages(sessionId).filter((m) => m.role === "user").length ===
        1
    )
      this.store.patchSession(sessionId, {
        name: (content || message.attachments[0]?.name || session.name).slice(
          0,
          28,
        ),
      });
    if (session.target === "main") this.tellMain(sessionId, text, images, lease, message.id);
    else {
      const task = this.store.task(session.taskId!);
      if (this.closed) { lease.release(); return { accepted: true, message }; }
      this.startConversation(sessionId, task.id, async (call) => {
        try {
          const actor = await this.startLead(lease.slot, task);
          call.actor = actor;
          const current = this.store.task(task.id),
            stopping =
              call.cancelled ||
              this.removals.has(task.id) ||
              !!current.deletedAt;
          if (this.closed || stopping || current.status === "pausing") {
            if (stopping) await actor.abort();
            return;
          }
          actor.trackSkillPrompt(text, references.filter((ref): ref is Extract<ChatReference, { kind: "skill" }> => ref.kind === "skill").map(ref => ({ id: ref.id, name: ref.name })));
          await this.sendToLead(task.id, call, actor, text, images);
        } finally { lease.release(); }
      });
    }
    return { accepted: true, message };
  }
  private runLeadTurn(scope: Scope, actor: Actor, text: string, options: {
    images?: ImageContent[];
    check: () => void;
    behavior?: "steer";
    background?: boolean;
    accepted?: () => void;
  }) {
    const previous = scope.leadTurn?.done;
    let start!: () => void;
    const ready = new Promise<void>(resolve => { start = resolve; });
    const submit = async () => {
      options.check();
      return actor.run(text, options.behavior, options.images, { started: () => { options.accepted?.(); start(); }, background: options.background });
    };
    const settle = async () => {
      start();
      // A prompt that queued may return before the turn delivering it.
      if (previous) await previous.catch(() => {});
      try {
        if (options.behavior === "steer" && scope.leadTurn?.done === done &&
            scope.lead === actor && actor.sdk.isIdle && actor.sdk.pendingMessageCount > 0) {
          // The final SDK queue check may have missed an input. Keep this
          // foreground turn's reservation until the queued input is handled.
          options.check();
          await actor.resumeQueuedInput();
        }
      } finally {
        if (scope.leadTurn?.done === done) scope.leadTurn = undefined;
        scope.wake?.();
      }
    };
    const done = submit().then(
      async result => { await settle(); return result; },
      async error => { await settle().catch(() => {}); throw error; },
    );
    scope.leadTurn = { ready, done };
    return done;
  }
  private async sendToLead(taskId: string, call: ConversationCall, actor: Actor, text: string, images?: ImageContent[]) {
    const scope = this.scope(taskId);
    const check = () => {
      const task = this.store.task(taskId);
      if (this.closed || call.cancelled || task.status === "pausing" || task.deletedAt || this.removals.has(taskId))
        throw new DOMException("Conversation stopped", "AbortError");
    };
    while (true) {
      check();
      const turn = scope.leadTurn;
      if (turn) {
        await turn.ready;
        if (scope.leadTurn !== turn) continue;
        if (actor.sdk.isStreaming && !actor.sdk.isCompacting) break;
        await turn.done.catch(() => {});
      } else if (actor.sdk.isCompacting) {
        await actor.sdk.waitForIdle();
      } else break;
    }
    // The SDK chooses steering or a fresh turn after input processing.
    await this.runLeadTurn(scope, actor, text, { images, check, behavior: "steer" });
  }
  private tellMain(
    sessionId: string,
    content: string,
    images: ImageContent[] = [],
    preparedLease?: ActorLease,
    userMessageId?: string,
  ) {
    if (this.closed) { preparedLease?.release(); return; }
    const supplement = !!userMessageId && !!this.conversations.get(sessionId)?.size;
    this.startConversation(sessionId, null, async (call) => {
      const lease = preparedLease ?? await this.acquireMain(sessionId);
      try {
        let running: Promise<string> | undefined;
        await this.prepareActor(`delivery:${sessionId}`, async () => {
          if (call.cancelled && !supplement) return;
          const actor = await this.startMain(lease.slot, sessionId);
          call.actor = actor;
          if (call.cancelled && !supplement) { await actor.abort(); return; }
          if (this.closed) return;
          if (!actor.sdk.isIdle && !userMessageId) {
            await actor.sdk.followUp(content, images);
            return;
          }
          // Release the handoff as soon as the SDK starts, so additions can
          // enter the running turn even when the first request takes minutes.
          let started!: () => void;
          const handoff = new Promise<void>(resolve => { started = resolve; });
          running = actor.run(content, userMessageId ? "steer" : "followUp", images, {
            started, userMessageId, supplement, cancelled: () => call.cancelled,
          });
          await Promise.race([handoff, running]);
        });
        await running;
      } finally { lease.release(); }
    });
  }
  private startConversation(
    sessionId: string,
    taskId: string | null,
    execute: (call: ConversationCall) => Promise<void>,
  ) {
    if (this.closed) return;
    const call: ConversationCall = { cancelled: false };
    const calls = this.conversations.get(sessionId) ?? new Set<ConversationCall>();
    calls.add(call);
    this.conversations.set(sessionId, calls);
    call.done = execute(call)
      .catch((error) => this.chatError(sessionId, error, taskId))
      .finally(() => {
        calls.delete(call);
        if (!calls.size) this.conversations.delete(sessionId);
        if (taskId) this.taskLayer.scopes.get(taskId)?.wake?.();
        this.store.event({
          sessionId,
          kind: "system",
          summary: "会话执行状态已更新",
        });
      });
  }
  private publishQuestion(
    sessionId: string,
    taskId: string | null,
    control: GoalControl | undefined,
    input: QuestionInput,
  ) {
    const session = this.store.session(sessionId);
    const message = this.store.askQuestion(
      sessionId,
      input.question,
      {
        kind: input.kind,
        ...(input.previewMessageId ? { previewMessageId: input.previewMessageId } : {}),
        ...(input.description ? { description: input.description } : {}),
        ...(input.options?.length ? { options: input.options } : {}),
      },
      {
        type: session.target === "main" ? "attention" : "normal",
        taskId: session.taskId,
      },
      { role: session.target === "main" ? "main" : "taskLead" },
    );
    const owner = control
      ? "control"
      : taskId && this.isScheduledLead(taskId, sessionId)
        ? "task-run"
        : null;
    if (owner && taskId)
      this.registerQuestionWait(message.id, sessionId, taskId, owner, control);
    return {
      questionId: message.id,
      sessionId,
      kind: input.kind,
      awaitingAnswer: true,
    };
  }
  // The waiter only signals the owner that an answer exists. It never sends
  // the answer itself, so a waiting run consumes it exactly once.
  private registerQuestionWait(
    questionId: string,
    sessionId: string,
    taskId: string,
    owner: QuestionWaiter["owner"],
    control?: GoalControl,
  ) {
    const previous = this.sessionQuestionWaiters.get(sessionId);
    if (previous && !this.store.answerForQuestion(previous))
      this.resolveQuestionWait(previous, null);
    let resolve!: (value: Message | null) => void;
    const promise = new Promise<Message | null>((accept) => {
      resolve = accept;
    });
    this.questionWaiters.set(questionId, {
      questionId,
      sessionId,
      taskId,
      owner,
      control,
      promise,
      resolve,
    });
    this.sessionQuestionWaiters.set(sessionId, questionId);
  }
  private dropQuestionWait(questionId: string) {
    const waiter = this.questionWaiters.get(questionId);
    if (!waiter) return;
    this.questionWaiters.delete(questionId);
    if (this.sessionQuestionWaiters.get(waiter.sessionId) === questionId)
      this.sessionQuestionWaiters.delete(waiter.sessionId);
  }
  private resolveQuestionWait(questionId: string, value: Message | null) {
    const waiter = this.questionWaiters.get(questionId);
    if (!waiter) return;
    this.dropQuestionWait(questionId);
    waiter.resolve(value);
  }
  private cancelQuestionWaitsForTask(taskId: string) {
    for (const waiter of [...this.questionWaiters.values()])
      if (waiter.taskId === taskId)
        this.resolveQuestionWait(waiter.questionId, null);
  }
  private questionOwnerActive(waiter: QuestionWaiter) {
    if (waiter.owner === "control") {
      const scope = this.taskLayer.scopes.get(waiter.taskId);
      return (
        !!waiter.control &&
        scope?.control === waiter.control &&
        !waiter.control.signal.aborted
      );
    }
    return this.isScheduledLead(waiter.taskId, waiter.sessionId);
  }
  private isScheduledLead(taskId: string, sessionId: string) {
    const scope = this.taskLayer.scopes.get(taskId);
    return !!scope?.job && !scope.stopping && scope.lead?.record.sessionId === sessionId &&
      this.store.task(taskId).status === "running";
  }
  private waitForQuestion(
    questionId: string,
    sessionId: string,
    signal: AbortSignal,
  ): Promise<Message | null> {
    signal.throwIfAborted();
    const answered = this.store.answerForQuestion(questionId);
    if (answered) return Promise.resolve(answered);
    if (this.store.session(sessionId).pendingQuestionId !== questionId)
      return Promise.resolve(null);
    const waiter = this.questionWaiters.get(questionId);
    if (!waiter) return Promise.resolve(null);
    return new Promise<Message | null>((resolve, reject) => {
      const abort = () => {
        this.dropQuestionWait(questionId);
        signal.removeEventListener("abort", abort);
        reject(new DOMException("Question wait aborted", "AbortError"));
      };
      const finish = (value: Message | null) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      };
      signal.addEventListener("abort", abort, { once: true });
      waiter.promise.then(finish);
    });
  }
  private questionWaiterFor(sessionId: string) {
    return [...this.questionWaiters.values()].find(waiter => waiter.sessionId === sessionId);
  }
  private async consumeQuestion(sessionId: string, signal: AbortSignal) {
    while (true) {
      // An accepted answer clears the UI pointer before this run can settle.
      const questionId = this.questionWaiterFor(sessionId)?.questionId ?? this.store.session(sessionId).pendingQuestionId;
      if (!questionId) return null;
      const answer = await this.waitForQuestion(questionId, sessionId, signal);
      if (answer) {
        this.dropQuestionWait(questionId);
        return {
          answer,
          question: this.store
            .messages(sessionId)
            .find((message) => message.id === questionId),
        };
      }
      if (this.store.session(sessionId).pendingQuestionId === questionId)
        return null;
    }
  }
  private answerPrompt(answer: Message, question: Message | undefined) {
    return JSON.stringify({
      event: "question_answer",
      question: question
        ? {
            id: question.id,
            content: question.content,
            kind: question.question?.kind,
            purpose: question.question?.purpose,
            previewMessageId: question.question?.previewMessageId,
          }
        : { id: answer.replyToQuestionId },
      answer: { content: answer.content },
    });
  }
  private answerText(question: Message, input: AnswerInput) {
    const spec = question.question!,
      options = spec.options ?? [];
    if (new Set(input.optionIds).size !== input.optionIds.length)
      throw new AppError(400, "INVALID_ANSWER", "选项不能重复");
    const picked = input.optionIds.map((id) => {
      const option = options.find((value) => value.id === id);
      if (!option)
        throw new AppError(400, "INVALID_OPTION", "回答包含不存在的选项");
      return option;
    });
    const text = input.text.trim();
    if (spec.kind === "text") {
      if (!text) throw new AppError(400, "EMPTY_ANSWER", "请输入回答");
      if (picked.length)
        throw new AppError(400, "INVALID_ANSWER", "文字问题不接受选项");
      return text;
    }
    if (spec.kind === "single" && picked.length > 1)
      throw new AppError(400, "INVALID_ANSWER", "单选问题最多选择一项");
    if (spec.kind === "confirm" || spec.kind === "action") {
      if (picked.length !== 1)
        throw new AppError(400, "INVALID_ANSWER", "请选择该问题的一个操作");
      return picked[0]!.label;
    }
    if (!picked.length && !text)
      throw new AppError(400, "EMPTY_ANSWER", "请选择选项或输入回答");
    return [
      ...picked.map((option) => option.label),
      ...(text ? [picked.length ? `补充：${text}` : text] : []),
    ].join("\n");
  }
  async answer(sessionId: string, input: AnswerInput) {
    const session = this.store.session(sessionId);
    if (this.closed)
      throw new DOMException("Server is closing", "AbortError");
    if (session.taskId) {
      const task = this.store.task(session.taskId);
      this.ensureNotRemoving(task.id);
      if (task.deletedAt)
        throw new AppError(
          409,
          "TASK_DELETED",
          "Task 已在回收站，恢复后才能回答",
        );
      if (task.status === "pausing")
        throw new AppError(
          409,
          "TASK_PAUSING",
          "任务正在暂停，请稍后回答；草稿会保留",
        );
    }
    const question = this.store
      .messages(sessionId)
      .find((message) => message.id === input.questionId);
    if (!question?.question || question.role !== "assistant")
      throw new AppError(404, "QUESTION_NOT_FOUND", "找不到这个会话中的问题");
    if (this.store.answerForQuestion(input.questionId))
      throw new AppError(409, "QUESTION_ANSWERED", "这个问题已经回答");
    if (this.store.session(sessionId).pendingQuestionId !== input.questionId)
      throw new AppError(
        409,
        "QUESTION_NOT_OPEN",
        "问题已更新或失效，请读取当前问题",
      );
    const content = this.answerText(question, input);
    await this.factory.resolveModel(
      session.target === "main" ? "main" : "taskLead",
    );
    if (this.closed)
      throw new DOMException("Server is closing", "AbortError");
    if (session.taskId) {
      const task = this.store.task(session.taskId);
      this.ensureNotRemoving(task.id);
      if (task.deletedAt)
        throw new AppError(
          409,
          "TASK_DELETED",
          "Task 已在回收站，恢复后才能回答",
        );
    }
    const message = this.store.answerQuestion(
      sessionId,
      input.questionId,
      content,
    );
    const waiter = this.questionWaiters.get(input.questionId),
      owned = !!waiter && this.questionOwnerActive(waiter);
    if (waiter) {
      if (owned) waiter.resolve(message);
      else this.resolveQuestionWait(input.questionId, message);
    }
    if (owned && waiter.owner === "task-run") this.scope(waiter.taskId).wake?.();
    // An active run/control consumes the stored answer after its current turn.
    // Every other owner uses the existing conversation delivery path.
    if (!owned) this.deliverAnswer(sessionId, message, question);
    return { accepted: true, message };
  }
  private deliverAnswer(
    sessionId: string,
    answer: Message,
    question: Message | undefined,
  ) {
    const text = this.answerPrompt(answer, question),
      session = this.store.session(sessionId);
    if (session.target === "main") {
      this.tellMain(sessionId, text);
      return;
    }
    const task = this.store.task(session.taskId!);
    if (task.deletedAt || this.removals.has(task.id)) return;
    void this.acquireLead(task)
      .then((lease) => {
        this.startConversation(sessionId, task.id, async (call) => {
          try {
            const actor = await this.startLead(lease.slot, task);
            call.actor = actor;
            const current = this.store.task(task.id),
              stopping =
                call.cancelled ||
                this.removals.has(task.id) ||
                !!current.deletedAt;
            if (this.closed || stopping || current.status === "pausing") {
              if (stopping) await actor.abort();
              return;
            }
            await this.sendToLead(task.id, call, actor, text);
          } finally {
            lease.release();
          }
        });
      })
      .catch((error) => this.chatError(sessionId, error, task.id));
  }
  async setMainThinkingLevel(level: ThinkingLevel) {
    const settings = await this.factory.mainSettings();
    if (!settings.model || !settings.availableThinkingLevels.includes(level))
      throw new AppError(
        400,
        "THINKING_UNSUPPORTED",
        settings.reason ?? "当前模型不支持所选思考强度",
      );
    try {
      await saveMainThinkingLevel(this.config, level);
    } catch {
      throw new AppError(
        500,
        "SETTINGS_NOT_SAVED",
        "思考强度未保存，请检查服务端配置文件",
      );
    }
    this.store.event({
      kind: "system",
      summary: "Main 共享思考强度已更新",
      data: { mainSettings: true },
    });
    return this.factory.mainSettings();
  }
  async setTaskLeadThinkingLevel(level: ThinkingLevel) {
    const settings = await this.factory.taskLeadSettings();
    if (!settings.model || !settings.availableThinkingLevels.includes(level))
      throw new AppError(
        400,
        "THINKING_UNSUPPORTED",
        settings.reason ?? "当前模型不支持所选思考强度",
      );
    try {
      await saveTaskLeadThinkingLevel(this.config, level);
    } catch {
      throw new AppError(500, "SETTINGS_NOT_SAVED", "思考强度未保存，请检查服务端配置文件");
    }
    this.store.event({
      kind: "system",
      summary: "TaskLead 共享思考强度已更新",
      data: { taskLeadSettings: true },
    });
    return this.factory.taskLeadSettings();
  }
  private chatError(
    sessionId: string,
    error: unknown,
    taskId: string | null = null,
  ) {
    if (this.closed || (error instanceof Error && error.name === "AbortError"))
      return;
    this.store.message(sessionId, "system", `操作未完成：${errorText(error)}`, {
      taskId,
    });
  }
  async stopSession(sessionId: string) {
    const session = this.store.session(sessionId);
    if (session.taskId) {
      const task = this.store.task(session.taskId);
      if (["running", "pausing"].includes(task.status) || this.mutations.has(task.id))
        return this.pause(task.id);
    }
    const scope = session.taskId ? this.taskLayer.scopes.get(session.taskId) : undefined;
    const actors = new Set<Actor>();
    for (const call of this.conversations.get(sessionId) ?? []) {
      call.cancelled = true;
      if (call.actor) actors.add(call.actor);
    }
    if (scope?.lead) actors.add(scope.lead);
    await Promise.all([...actors].map((actor) => actor.abort()));
    this.store.event({
      sessionId,
      kind: "system",
      summary: session.target === "main"
        ? "当前 Main 执行已停止，后台 Task 不受影响"
        : "当前对话执行已停止，Task 状态保持不变",
    });
  }
  private notify(taskId: string, event: string, details: Record<string, unknown> = {}) {
    const task = this.store.task(taskId),
      origin = this.store.session(task.originMainSessionId);
    // Background facts stay durable in Task records; they do not start a Main
    // that is waiting for the user's answer in that conversation. lead_request
    // has no other record, so persist it for later review.
    if (origin.pendingQuestionId) {
      if (event === "lead_request")
        this.store.event({
          taskId,
          kind: "system",
          summary: "TaskLead 请求已记录，等待 Main 回答当前问题后查阅",
          data: { event, ...details },
        });
      return;
    }
    this.tellMain(
      task.originMainSessionId,
      JSON.stringify({ event, scope: this.readScope(taskId), ...details }),
    );
  }
  private forwardMainRequest(taskId: string, wait: MainWait) {
    if (wait.notified) return;
    wait.notified = true;
    this.notify(taskId, "lead_request", { message: [...wait.requests].join("\n") });
  }
  private requireRunning(taskId: string) {
    const task = this.store.task(taskId),
      scope = this.scope(taskId);
    this.ensureNotRemoving(taskId);
    if (task.deletedAt)
      throw new AppError(409, "TASK_DELETED", "Task 已在回收站，不能执行工作");
    if (task.status !== "running" || scope.stopping)
      throw new AppError(409, "TASK_NOT_RUNNING", "Task 当前不允许执行工作");
    scope.controller.signal.throwIfAborted();
    return { task, scope };
  }
  private requireWork(taskId: string, control?: GoalControl) {
    if (!control) return this.requireRunning(taskId);
    const scope = this.scope(taskId);
    this.ensureNotRemoving(taskId);
    if (this.store.task(taskId).deletedAt)
      throw new AppError(409, "TASK_DELETED", "Task 已在回收站，不能执行工作");
    control.signal.throwIfAborted();
    if (scope.control !== control || this.closed)
      throw new AppError(409, "CONTROL_NOT_ACTIVE", "目标更新控制已结束");
    return { task: this.store.task(taskId), scope };
  }
  private addsPassingEvidence(check: Check) {
    if (check.exitCode !== 0) return false;
    const checks = this.store.checks(check.taskId).filter(previous =>
      previous.goalRevision === check.goalRevision && previous.codeSha === check.codeSha && previous.kind === check.kind);
    if (checks.pop()?.id !== check.id) return false;
    return checks.at(-1)?.exitCode !== 0 || checks.findLast(previous => previous.command === check.command)?.exitCode !== 0;
  }
  private leadTools(
    sessionId: string,
    taskId: string,
    control?: GoalControl,
  ) {
    // New work can justify a follow-up turn. Keep the handoff until delivery
    // actually advances so a subsequent idle turn can still settle.
    const rememberBlock = (error: IntegrationBlocked) => {
      const { task, scope } = this.requireRunning(taskId);
      const block: NonNullable<Scope["integrationBlock"]> = {
        error, sourceSha: task.commitSha, goalRevision: task.goalRevision,
      };
      scope.integrationBlock = block;
      return block;
    };
    const work = async <T>(action: () => Promise<T>, succeeded?: (result: T) => boolean) => {
      const scope = this.scope(taskId), wait = scope.mainWait;
      let result: T;
      try { result = await action(); }
      catch (error) {
        // A source-ownership refusal can occur in run_check before integrate.
        if (error instanceof IntegrationBlocked && (!scope.integrationBlock || scope.integrationBlock.retry))
          rememberBlock(error);
        throw error;
      }
      if (wait?.rechecking && scope.mainWait === wait && (!succeeded || succeeded(result)))
        wait.advanced = true;
      return result;
    };
    const gateResult = (error: unknown) => {
      if (error instanceof WorkersActive) {
        const call = this.scheduledLead.getStore();
        if (call?.taskId === taskId) call.waitingForWorkers = true;
        return { ok: false, code: error.code, blockedBy: error.blockedBy, action: "wait_for_events" };
      }
      if (error instanceof AppError && error.code === "INTEGRATION_REQUIRED")
        return { ok: false, code: error.code, reason: error.message, action: "integrate" };
      throw error;
    };
    const contextTools = [
      this.scopeTool(taskId, "taskLead"),
      tool(
        "ask_main",
        "把待决定事项交给发起 Main，回合结束后等待。仅转告且可继续当前工作时将 waitForDecision 设为 false",
        z.object({ message: z.string().min(1), waitForDecision: z.boolean().optional() }),
        (args) => {
          const scope = this.scope(taskId);
          if (!control && args.waitForDecision !== false && this.isScheduledLead(taskId, sessionId)) {
            const request = redactText(args.message);
            const wait = scope.mainWait;
            if (!wait || (wait.notified && !wait.requests.has(request))) {
              scope.mainWait = { requests: new Set([request]), notified: false, goalRevision: this.store.task(taskId).goalRevision };
            } else {
              wait.requests.add(request);
              wait.rechecking = undefined;
            }
            return { awaitingMain: true, request };
          }
          this.notify(taskId, "lead_request", { message: args.message });
          return { forwarded: true };
        },
      ),
      tool(
        "ask_user",
        "在当前 Task 会话发布一个结构化问题并结束本轮；用户回答后会收到 question_answer 事实",
        questionInputSchema,
        (args) => {
          const question = this.publishQuestion(sessionId, taskId, control, args);
          const block = control ? undefined : this.scope(taskId).integrationBlock;
          if (block?.error.repair) block.questionId = question.questionId;
          return question;
        },
      ),
    ];
    const planningTools = [
      ...this.memoryTools("taskLead"),
      ...contextTools,
      tool(
        "report_progress",
        "发布真实公开进展摘要，不传私有推理",
        z.object({ summary: z.string().min(1).max(1000) }),
        (args) => {
          const { scope } = this.requireWork(taskId, control);
          if (!control && scope.integrationBlock && !scope.integrationBlock.retry) scope.integrationBlock.plan = args.summary;
          this.store.patchTask(taskId, { phase: args.summary });
          return { recorded: true };
        },
      ),
    ];
    if (control) return planningTools;
    return [
      ...planningTools,
      tool(
        "delegate_worker",
        "受理 Worker 委派并返回分工 ID 和目标版本。用 read_scope 查询结算。多个分工通过 workItems 一次提交，各自声明依赖、写入范围、thinkingLevel 和可选的 skillIds",
        delegationInput,
        (params, signal) => this.delegate(taskId, delegation.parse(params), signal),
      ),
      tool(
        "cancel_work_item",
        "请求撤销当前目标的单个分工。使用 delegate_worker 或 read_scope 提供的分工 ID 与目标版本，并从 read_scope 确认结算后再安排接手。",
        z.strictObject({ assignmentId: z.string().trim().min(1), goalRevision: z.number().int().min(1) }),
        ({ assignmentId, goalRevision }) => {
          const { task, scope } = this.requireRunning(taskId);
          return scope.workerJobs.cancel(task, this.store, assignmentId, goalRevision);
        },
      ),
      tool(
        "run_check",
        "真实运行测试命令；自动提交当前工作快照并关联目标/代码版本",
        commandInput,
        (args, signal) =>
          work(() => this.runCheck(taskId, args.name, args.command, signal), check => this.addsPassingEvidence(check)).catch(gateResult),
      ),
      tool(
        "integrate",
        "验证 Spec 检查项与当前测试后归档并本地整合；随后必须再验证整合版本",
        z.object({
          message: z.string({ error: "请提供合并提交消息 message" })
            .describe("纯文本 Conventional Commits 消息，例如 fix(storage): prevent deadlock。subject 最多 50 个字符，末尾无句号。正文和 footer 用空行分隔。")
            .superRefine((message, context) => {
              const problem = mergeCommitMessageProblem(message);
              if (problem) context.addIssue({ code: "custom", message: problem });
            }),
        }),
        async ({ message }, signal) => {
          const { task, scope } = this.requireRunning(taskId);
          return scope.workerJobs.exclusive(async () => {
            const taskSignal = scope.controller.signal;
            const combined = AbortSignal.any([taskSignal, ...(signal ? [signal] : [])]);
            let block = scope.integrationBlock;
            if (!block || block.retry) {
              if (block) block.retry = undefined;
              let step = "停止成果预览";
              try {
                combined.throwIfAborted();
                await this.previews.stop(taskId);
                combined.throwIfAborted();
                step = "整合任务成果";
                const result = await this.engineering.integrate(taskId, combined, message, taskSignal);
                taskSignal.throwIfAborted();
                scope.integrationBlock = undefined;
                if (scope.mainWait?.rechecking) scope.mainWait = undefined;
                return result;
              } catch (error) {
                // A paused or deleted Task has its own owner. A failed tool in a
                // still-running Task must settle even if the error is unfamiliar.
                taskSignal.throwIfAborted();
                block = rememberBlock(deliveryBlock(error, step));
                if (block.error.code === "PROJECT_ROOT" && !combined.aborted) {
                  this.store.message(task.originMainSessionId, "system",
                    `「${task.title}」无法整合。 ${block.error.message}`, { taskId });
                  block.notified = true;
                }
              }
            }
            const { error, plan } = block;
            return {
              blocked: true, code: error.code, reason: error.message,
              nextStep: plan ?? error.nextStep, diagnostic: error.diagnostic,
            };
          });
        },
      ),
      tool(
        "start_preview",
        "启动前台成果命令，使用环境变量 PORT/HOST；返回真实运行入口",
        z.object({ command: z.string().min(1).max(4000) }),
        (args, signal) => work(async () => {
          const { task, scope } = this.requireRunning(taskId);
          return scope.workerJobs.exclusive(async () => {
            if (!task.mergeSha)
              throw new AppError(409, "INTEGRATION_REQUIRED", "请先完成本地整合");
            const sha = await this.engineering.checkpoint(
              task,
              "Prepare running application",
              scope.controller.signal,
            );
            if (sha !== task.mergeSha)
              throw new AppError(
                409,
                "CODE_CHANGED",
                "整合后代码已变化，需要重新验证和整合",
              );
            this.store.patchTask(taskId, { phase: "正在启动交付成果" });
            return this.previews.start(
              task,
              args.command,
              sha,
              AbortSignal.any([
                scope.controller.signal,
                ...(signal ? [signal] : []),
              ]),
            );
          });
        }).catch(gateResult),
      ),
      tool(
        "inspect_preview",
        "读取实际运行页面的文本和控件，帮助选择真实验证步骤",
        z.object({}),
        async (_args, signal) => {
          const { scope } = this.requireRunning(taskId);
          return this.previews.inspect(
            taskId,
            AbortSignal.any([
              scope.controller.signal,
              ...(signal ? [signal] : []),
            ]),
          );
        },
      ),
      tool(
        "browser_check",
        "在实际成果上执行交互及真实断言，每次使用独立浏览器上下文",
        browserInput,
        (args, signal) =>
          work(() => this.browserCheck(taskId, args.name, args.steps, signal), check => this.addsPassingEvidence(check)),
      ),
      tool(
        "finish_task",
        "提交当前整合版本的完整交付，必须已有真实测试、浏览器验证和运行入口",
        z.object({ summary: z.string().min(1).max(8000) }),
        (args) => this.finish(taskId, args.summary),
      ),
    ];
  }
  private acquireLead(task: Task, validate?: (model: ModelResolution["model"]) => void) {
    return this.prepareActor(`lead:${task.id}`, async () => {
      const scope = this.scope(task.id);
      let slot = scope.leadSlot;
      const fresh = await this.factory.resources.snapshot("taskLead");
      if (scope.lead && slot?.actor !== scope.lead) {
        slot = {
          prepared: scope.lead.preparedModel ?? await this.factory.resolveModel("taskLead"),
          resources: scope.lead.resources ?? scope.leadResources ?? fresh,
          cwd: scope.leadCwd ?? task.worktree ?? this.config.project,
          users: 0, actor: scope.lead, promise: Promise.resolve(scope.lead), control: scope.control,
        };
      } else if (!slot && scope.leadPromise) {
        slot = {
          prepared: scope.leadPrepared ?? await this.factory.resolveModel("taskLead"),
          resources: scope.leadResources ?? fresh, cwd: scope.leadCwd ?? task.worktree ?? this.config.project, users: 0, promise: scope.leadPromise, control: scope.control,
        };
        const pending = slot;
        void scope.leadPromise.then((actor) => { pending.actor = actor; }, () => { pending.failed = true; });
      }
      const prepared = slot && (scope.control || this.pinned(slot)) ? slot.prepared : await this.factory.resolveModel("taskLead");
      validate?.(prepared.model);
      if (!slot || slot.failed || (!this.pinned(slot) && !scope.control && (
        prepared.key !== slot.prepared.key || prepared.profile.harness !== slot.prepared.profile.harness ||
        !!slot.control ||
        slot.cwd !== (task.worktree ?? this.config.project) ||
        fresh.key !== slot.resources.key
      ))) {
        slot?.actor?.dispose(); scope.lead = undefined;
        slot = { prepared, resources: fresh, cwd: task.worktree ?? this.config.project, users: 0 };
      }
      scope.leadSlot = slot;
      const selected = slot;
      return this.lease(selected, () => { if (scope.leadSlot === selected) scope.leadSlot = undefined; });
    });
  }
  private startLead(slot: ActorSlot, task: Task) {
    if (slot.promise) return slot.promise;
    const scope = this.scope(task.id);
    const session = this.store.createSession(task.title, task.id);
    scope.leadPrepared = slot.prepared;
    scope.leadResources = slot.resources;
    scope.leadCwd = slot.cwd ?? task.worktree ?? this.config.project;
    const promise = this.factory.createActor({
      role: "taskLead", taskId: task.id, sessionId: session.id, name: "TaskLead",
      cwd: scope.leadCwd,
      tools: this.leadTools(session.id, task.id),
      endWorkerWaitTurn: () => {
        const call = this.scheduledLead.getStore();
        return call?.taskId === task.id && call.waitingForWorkers;
      },
      persistConversation: true, preparedModel: slot.prepared,
      resources: slot.resources,
      onModelAvailability: this.modelAvailability(session.id, task.id, undefined, () => scope.leadSlot === slot && this.store.task(task.id).status !== "pausing"),
    }).then((actor) => { slot.actor = actor; scope.lead = actor; return actor; })
      .catch((error) => { slot.failed = true; throw error; })
      .finally(() => { if (scope.leadPromise === promise) scope.leadPromise = undefined; });
    scope.leadPromise = slot.promise = promise;
    return promise;
  }
  private schedule() {
    if (this.closed) return;
    for (const task of this.store.listTasks()) {
      if (task.status !== "queued" || this.removals.has(task.id)) continue;
      const scope = this.scope(task.id);
      if (scope.job) continue;
      const controller = new AbortController();
      scope.controller = controller;
      scope.stopping = false;
      scope.workerContinuation = 0;
      // Install the job before runTask publishes any state or accepts a stop.
      scope.job = Promise.resolve().then(() => {
        if (!controller.signal.aborted) return this.runTask(task.id);
      }).finally(() => {
        scope.job = undefined;
        this.schedule();
      });
    }
  }
  private waitForTaskChange(scope: Scope, signal: AbortSignal) {
    signal.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        signal.removeEventListener("abort", cancel);
        scope.wake = undefined;
      };
      const cancel = () => { cleanup(); reject(signal.reason); };
      scope.wake = () => { cleanup(); resolve(); };
      signal.addEventListener("abort", cancel, { once: true });
    });
  }
  private async waitForLeadConversation(scope: Scope, sessionId: string, signal: AbortSignal) {
    while (scope.leadTurn || this.conversations.has(sessionId)) await this.waitForTaskChange(scope, signal);
    signal.throwIfAborted();
  }
  private async runScheduledLead(scope: Scope, actor: Actor, prompt: string | (() => string | undefined), signal: AbortSignal, images?: ImageContent[], accepted?: () => void) {
    const sessionId = actor.record.sessionId;
    do {
      await this.waitForLeadConversation(scope, sessionId, signal);
      if (!actor.sdk.isIdle) await actor.sdk.waitForIdle();
    } while (scope.leadTurn || this.conversations.has(sessionId) || !actor.sdk.isIdle);
    signal.throwIfAborted();
    const text = typeof prompt === "string" ? prompt : prompt();
    if (text === undefined) return;
    return this.scheduledLead.run({ taskId: scope.taskId, waitingForWorkers: false }, () =>
      this.runLeadTurn(scope, actor, text, { images, accepted, background: true, check: () => signal.throwIfAborted() }));
  }
  private canReviewWorkers(scope: Scope) {
    return !scope.workerJobs.size || (!scope.mainWait && !scope.integrationBlock &&
      (scope.workerContinuation || scope.workerJobs.pendingWriteReviews().length > 0));
  }
  private async waitForTaskAdvance(scope: Scope, sessionId: string, signal: AbortSignal) {
    while (this.store.task(scope.taskId).status === "running") {
      await this.waitForLeadConversation(scope, sessionId, signal);
      const answer = await this.consumeQuestion(sessionId, signal);
      if (answer) return answer;
      if (scope.leadTurn || this.conversations.has(sessionId)) continue;
      if (this.canReviewWorkers(scope)) break;
      await this.waitForTaskChange(scope, signal);
    }
    signal.throwIfAborted();
    return null;
  }
  private async runTask(taskId: string) {
    const scope = this.scope(taskId);
    const signal = scope.controller.signal;
    try {
      this.ensureNotRemoving(taskId);
      this.store.patchTask(taskId, {
        status: "running",
        phase: "正在准备工程工作区",
        pauseReason: null,
      });
      let task = this.store.task(taskId);
      if (!task.worktree || !task.changeRoot)
        task = await this.engineering.prepare(task, scope.controller.signal);
      scope.controller.signal.throwIfAborted();
      if (scope.lead) {
        await scope.lead.abort();
        scope.lead.dispose();
        scope.lead = undefined;
      }
      scope.leadSlot = undefined;
      scope.leadResources = undefined;
      const handoff = scope.mainWait;
      const mainDecision = handoff?.rechecking ? { request: [...handoff.requests].join("\n"), decision: handoff.decision } : undefined;
      const initialScope = await this.scopeWithTodos(taskId, scope.controller.signal);
      this.store.patchTask(taskId, { phase: task.implementationStarted === false
        ? initialScope.todos.length ? "计划就绪，等待实施" : "制定计划中"
        : "TaskLead 正在组织交付" });
      let input: string | undefined;
      let cursor: { actor: Actor; seq: number } | undefined;
      let continuation = false;
      const isCurrentRun = () => {
        const current = this.store.task(taskId);
        return !signal.aborted && scope.controller.signal === signal &&
          current.status === "running" && current.goalRevision === task.goalRevision;
      };
      while (isCurrentRun()) {
        const lease = await this.acquireLead(task);
        let lead: Actor;
        try {
          signal.throwIfAborted();
          lead = await this.startLead(lease.slot, task);
          const sessionId = lead.record.sessionId;
          const compact = !lease.slot.prepared.profile.harness;
          let accepted: (() => void) | undefined;
          let prompt: string | (() => string | undefined) = input ?? (() => {
            const seq = this.store.lastSeq;
            const start = compact ? this.compactScope(taskId, true) : initialScope;
            const facts = { ...start, task: { ...start.task, artifacts: initialScope.task.artifacts }, todos: initialScope.todos };
            accepted = () => { cursor = { actor: lead, seq }; };
            return JSON.stringify({ event: "task_start", scope: facts, mainDecision });
          });
          if (continuation) {
            // A foreground conversation may have started while we acquired the Actor.
            const lateAnswer = await this.waitForTaskAdvance(scope, sessionId, signal);
            if (lateAnswer) prompt = this.taskAnswerPrompt(scope, lateAnswer);
            else prompt = () => {
              // The last idle wait can admit another foreground turn. Do not
              // spend the worker continuation before reserving the model turn.
              if (!isCurrentRun() || this.questionWaiterFor(sessionId) || !this.canReviewWorkers(scope)) return;
              const seq = this.store.lastSeq;
              const workerReviews = scope.workerJobs.pendingWriteReviews();
              const changes = compact && cursor?.actor === lead && cursor.seq <= seq
                ? this.store.changedWorkItems(taskId, task.goalRevision, cursor.seq) : undefined;
              accepted = () => {
                cursor = { actor: lead, seq };
                if (scope.workerContinuation <= seq) scope.workerContinuation = 0;
                scope.workerJobs.acknowledgeReviews(workerReviews);
              };
              return JSON.stringify({ event: "task_continue",
                scope: compact ? this.compactScope(taskId, true) : this.readScope(taskId),
                changedWorkItemIds: changes, ...(workerReviews.length ? { workerReviews } : {}) });
            };
          }
          if (!isCurrentRun()) break;
          if (handoff) handoff.decision = undefined;
          await this.runScheduledLead(scope, lead, prompt, signal, undefined, () => accepted?.());
        } finally { lease.release(); }
        if (!isCurrentRun()) break;
        const answer = await this.waitForTaskAdvance(
          scope,
          lead.record.sessionId,
          signal,
        );
        if (!isCurrentRun()) break;
        if (!answer && !scope.workerJobs.size) {
          const block = scope.integrationBlock;
          if (scope.mainWait?.rechecking && block && !block.retry) scope.mainWait = undefined;
          if (!block && (!scope.mainWait || scope.mainWait.rechecking)) {
            try {
              await this.finish(taskId, `已完成已确认目标：${this.store.task(taskId).title}。工程验证、整合和运行行为检查均已通过。`,
                () => !scope.leadTurn && !this.conversations.has(lead.record.sessionId));
              break;
            } catch (error) {
              if (!(error instanceof AppError) ||
                !["DELIVERY_NOT_READY", "WORKERS_ACTIVE", "WORKTREE_BUSY"].includes(error.code)) throw error;
            }
          }
          const wait = scope.mainWait;
          if (wait?.rechecking && ((wait.advanced && !block) || block?.retry === "after-repair")) {
            wait.advanced = false;
          } else if (wait) {
            const request = [...wait.requests].join("\n");
            this.store.patchTask(taskId, {
              status: "failed",
              phase: wait.rechecking === "answered" ? mainDecisionReceivedPhase : mainDecisionPhase,
              pauseReason: block ? `${block.error.message}\n下一步：${request}` : request,
            });
            this.forwardMainRequest(taskId, wait);
            if (block) block.notified = true;
            break;
          }
          if (block?.retry === "after-repair") {
            block.retry = "once";
          } else if (block) {
            const nextStep = block.plan ?? block.error.nextStep;
            const pauseReason = nextStep ? `${block.error.message}\n下一步：${nextStep}` : block.error.message;
            this.store.patchTask(taskId, { status: "failed", phase: integrationBlockedPhase, pauseReason });
            if (!block.notified) {
              block.notified = true;
              this.notify(taskId, "task_failed", { error: block.error.message, nextStep });
            }
            break;
          }
        }
        continuation = !answer;
        if (answer) input = this.taskAnswerPrompt(scope, answer);
      }
    } catch (error) {
      if (
        !scope.stopping &&
        !this.closed &&
        this.store.task(taskId).status !== "completed"
      ) {
        scope.controller.abort();
        await scope.workerJobs.drain();
        if (scope.stopping || this.closed) return;
        this.store.patchTask(taskId, {
          status: "failed",
          phase: "执行需要处理",
          pauseReason: errorText(error),
        });
        if (scope.mainWait && !scope.mainWait.notified) this.forwardMainRequest(taskId, scope.mainWait);
        else this.notify(taskId, "task_failed", { error: errorText(error) });
      }
    } finally {
      // A run that ends unexpectedly must not leave an owner-only waiter
      // behind; a later answer then falls back to the normal conversation path.
      this.cancelQuestionWaitsForTask(taskId);
    }
  }
  private taskAnswerPrompt(scope: Scope, { answer, question }: { answer: Message; question?: Message }) {
    const block = scope.integrationBlock;
    if (block?.questionId && block.questionId === answer.replyToQuestionId) {
      block.questionId = undefined;
      block.retry = "once";
    }
    return this.answerPrompt(answer, question);
  }
  private delegate(taskId: string, args: Delegation, signal?: AbortSignal) {
    const { task, scope } = this.requireRunning(taskId);
    if (!task.worktree) throw new Error("Missing workspace");
    const taskSignal = scope.controller.signal;
    const wait = scope.mainWait;
    const checkCurrent = () => {
      taskSignal.throwIfAborted();
      if (scope.controller.signal !== taskSignal || this.requireRunning(taskId).task.goalRevision !== task.goalRevision)
        throw new AppError(409, "STALE_GOAL", "实施委派的目标版本已变化");
    };
    const assignments = "workItems" in args ? args.workItems : [args];
    const skillIds = new Set(assignments.flatMap(assignment => assignment.skillIds ?? []));
    const materialsById = new Map<string, Awaited<ReturnType<typeof readSkillMaterial>>>();
    let pendingPreloads = assignments.filter(assignment => assignment.skillIds?.length).length;
    let skillResources: RoleResourcesLease | undefined;
    let workerHarness: string | undefined;
    const releaseSkills = () => skillResources?.release();
    const admission = scope.workerJobs.dispatch({
      task: { ...task, worktree: task.worktree }, args, store: this.store, taskSignal,
      prepare: async admissionSignal => {
        await this.engineering.requirePlan(task, admissionSignal);
        workerHarness = (await loadSettings(this.config)).roles.worker.harness;
        if (!skillIds.size) return;
        admissionSignal.throwIfAborted();
        skillResources = await this.factory.resources.acquire("worker");
        for (const id of skillIds) {
          admissionSignal.throwIfAborted();
          materialsById.set(id, await readSkillMaterial(skillResources, id));
        }
      },
      checkCurrent,
      execute: (assignment, workerSignal, started, work) => {
        const materials = [...new Set(assignment.skillIds)].map(id => materialsById.get(id)!);
        return this.runWorker(taskId, assignment.name, assignment.assignment, assignment.thinkingLevel,
          workerSignal, started, workerHarness, work, materials.length ? { resources: skillResources!, materials } : undefined);
      },
      onSettled: assignment => {
        if (assignment.skillIds?.length && --pendingPreloads === 0) releaseSkills();
      },
      onChange: (continues, outcome) => {
        if (this.closed || taskSignal.aborted || scope.controller.signal !== taskSignal ||
          this.store.task(taskId).goalRevision !== task.goalRevision) return;
        if (outcome?.status === "completed" && wait?.rechecking && scope.mainWait === wait) wait.advanced = true;
        if (continues) scope.workerContinuation = this.store.lastSeq;
        scope.wake?.();
      },
    }, signal);
    void admission.catch(releaseSkills);
    return admission;
  }
  private async runWorker(
    taskId: string,
    name: string,
    assignment: string,
    thinkingLevel: ThinkingLevel,
    signal: AbortSignal,
    started: (id: string) => void,
    workerHarness: string | undefined,
    work?: { item: WorkItem; prerequisites: { id: string; result?: string; workerId?: string }[]; onWrite(path: string): void },
    preload?: { resources: RoleResources; materials: Awaited<ReturnType<typeof readSkillMaterial>>[] },
  ) {
    const { task, scope } = this.requireRunning(taskId);
    if (!task.worktree) throw new Error("Missing workspace");
    let actor: Actor | undefined;
    let resources: RoleResourcesLease | undefined;
    const ensureCurrent = () => {
      signal.throwIfAborted();
      if (this.requireRunning(taskId).task.goalRevision !== task.goalRevision)
        throw new AppError(409, "STALE_GOAL", "实施委派的目标版本已变化");
    };
    try {
      ensureCurrent();
      if (this.store.task(taskId).implementationStarted === false)
        this.store.patchTask(taskId, { phase: "计划就绪，等待实施" });
      if (!preload) resources = await this.factory.resources.acquire("worker");
      signal.throwIfAborted();
      const materials = preload?.materials ?? [];
      const selected = materials.map(({ id, name }) => ({ id, name }));
      const model = await this.factory.resolveModel("worker", "worker");
      // Keep the admitted package and projection together even when this item
      // waited for a predecessor while a later configuration was selected.
      const preparedModel = { ...model, profile: { ...model.profile, harness: workerHarness } };
      ensureCurrent();
      const workerSession = this.store.createSession(task.title, taskId);
      const submission = work && new WorkItemSubmission(() => {
        ensureCurrent();
        if (!actor || scope.workers.get(actor.record.id) !== actor || actor.record.taskId !== taskId ||
            actor.record.sessionId !== workerSession.id || actor.record.status !== "running")
          throw new AppError(409, "INACTIVE_WORK_ITEM", "分工执行已失效");
      });
      actor = await this.factory.createActor({
        preparedModel,
        resources: preload?.resources ?? resources,
        implementationWorker: true, submission,
        onWorkerWrite: work?.onWrite,
        publicAssignment: selected.length ? JSON.stringify({ assignment, skills: selected }) : undefined,
        role: "worker",
        thinkingLevel,
        taskId,
        sessionId: workerSession.id,
        name,
        cwd: task.worktree,
        onModelAvailability: this.modelAvailability(workerSession.id, taskId, () => actor, () => !signal.aborted && this.store.task(taskId).status === "running" && this.store.task(taskId).goalRevision === task.goalRevision),
        tools: [
          ...this.memoryTools("worker"),
          ...(submission ? [submission.tool] : []),
          this.scopeTool(taskId, "worker", ensureCurrent),
        ],
      });
      scope.workers.set(actor.record.id, actor);
      const activeActor = actor;
      let stopping: Promise<void> | undefined;
      const abort = () => {
        stopping ??= activeActor.abort().catch(async error => {
          this.store.event({ taskId, actorId: activeActor.record.id, role: "worker", kind: "agent",
            summary: "等待确认 Worker 已停止", data: { error: errorText(error) } });
          await activeActor.sdk.waitForIdle();
        });
        void stopping.catch(() => {});
      };
      signal.addEventListener("abort", abort, { once: true });
      try {
        ensureCurrent();
        started(actor.record.id);
        const compact = !preparedModel.profile.harness;
        const text = JSON.stringify({
          event: "worker_assignment", scope: compact ? this.compactScope(taskId, false) : this.readScope(taskId), assignment,
          ...(work && { workItem: compact ? { ...work.item, assignment: undefined } : work.item, prerequisites: work.prerequisites, resultSchema: workItemResultJsonSchema }),
          ...(materials.length ? { skills: materials } : {}),
        });
        if (selected.length) actor.trackSkillPrompt(text, selected, "delegation");
        const result = await actor.run(text).catch((error: unknown) => {
          // An upstream error can echo the Worker input, including Skill text.
          if (selected.length && error instanceof AppError && error.code === "MODEL_FAILED")
            throw new AppError(error.status, error.code, `Worker ${activeActor.record.id} 模型调用失败`);
          throw error;
        });
        ensureCurrent();
        if (
          await exists(`${task.worktree}/openspec/changes/${task.changeName}`)
        )
          await this.engineering.refresh(taskId, signal);
        ensureCurrent();
        if (submission) return { workerId: actor.record.id, result, report: submission.result() };
        const sharedResult = redactText(result).slice(0, 16_000);
        this.store.event({
          taskId,
          actorId: actor.record.id,
          role: "worker",
          model: actor.record.model,
          kind: "agent",
          summary: `${name} 已提交共享结果`,
          data: { result: sharedResult },
        });
        return { workerId: actor.record.id, result };
      } finally {
        signal.removeEventListener("abort", abort);
        if (stopping) await stopping;
      }
    } catch (error) {
      if (actor && !actor.record.assignment && actor.record.status === "running") {
        actor.record.status = signal.aborted ? "paused" : "failed";
        actor.record.updatedAt = now();
        this.store.putExecution(actor.record);
      }
      if (!signal.aborted) {
        const current = this.store.task(taskId);
        if (current.status === "running" && current.implementationStarted === false &&
            current.goalRevision === task.goalRevision)
          this.store.patchTask(taskId, { phase: errorText(error) });
      }
      throw error;
    } finally {
      try { await actor?.dispose(); }
      finally {
        if (actor) scope.workers.delete(actor.record.id);
        resources?.release();
      }
    }
  }
  async runCheck(
    taskId: string,
    name: string,
    command: string,
    signal?: AbortSignal,
  ) {
    const { task, scope } = this.requireRunning(taskId);
    return scope.workerJobs.exclusive(async () => {
      const combined = AbortSignal.any([
        scope.controller.signal,
        ...(signal ? [signal] : []),
      ]);
      const codeSha = await this.engineering.checkpoint(
        task,
        "Checkpoint for verification",
        combined,
      );
      const result = await this.runner.run(taskId, task.worktree!, command, {
        signal: combined,
        actor: scope.lead?.record,
      });
      const [currentSha, dirty] = await Promise.all([
        this.engineering.taskTip(task, combined),
        this.engineering.git(taskId, task.worktree!, ["status", "--porcelain"], combined),
      ]);
      if (
        currentSha !== codeSha ||
        dirty ||
        this.store.task(taskId).goalRevision !== task.goalRevision
      )
        throw new AppError(
          409,
          "CHECK_INPUT_CHANGED",
          "验证期间代码或目标发生变化；命令结果已记录，请针对当前版本重新验证",
        );
      this.ensureNotRemoving(taskId);
      if (this.store.task(taskId).deletedAt)
        throw new AppError(409, "TASK_DELETED", "Task 已移入回收站，结果未记录");
      const evidence = this.store.check({
        id: newId("check"),
        taskId,
        name,
        kind: "test",
        command,
        codeSha,
        goalRevision: task.goalRevision,
        exitCode: result.exitCode,
        output: result.output.slice(-32_000),
        createdAt: now(),
      });
      const block = scope.integrationBlock;
      if (evidence.exitCode === 0 && block) {
        let resolved = block.error.code === "CHECK_REQUIRED" || block.error.code === "TASK_SOURCE_CHANGED" ||
          (block.error.repair === "task-source" && codeSha !== block.sourceSha);
        if (block.error.code === "TODOS_UNFINISHED" || block.error.code === "PLAN_NOT_READY") {
          try {
            await this.engineering.checkIntegrationPlan(this.store.task(taskId), combined);
            resolved = true;
          } catch {
            // The successful test remains evidence even when the plan is still unreadable.
            combined.throwIfAborted();
          }
        }
        // The plan itself may have become valid even if this test has run
        // before. Grant one follow-up for that verified repair at this version.
        if (resolved && scope.integrationBlock === block && block.verifiedRepairSha !== codeSha) {
          block.verifiedRepairSha = codeSha;
          block.retry = "after-repair";
        }
      }
      return evidence;
    });
  }
  private async browserCheck(
    taskId: string,
    name: string,
    steps: BrowserStep[],
    signal?: AbortSignal,
  ) {
    const { task, scope } = this.requireRunning(taskId);
    return scope.workerJobs.exclusive(async () => {
      const codeSha = await this.engineering.git(
        taskId,
        task.worktree!,
        ["rev-parse", "HEAD"],
        scope.controller.signal,
      );
      const preview = this.previews.get(taskId);
      if (
        !preview?.ready ||
        preview.codeSha !== codeSha ||
        preview.goalRevision !== task.goalRevision
      )
        throw new AppError(
          409,
          "PREVIEW_STALE",
          "运行成果与当前目标或代码版本不一致，请重新启动",
        );
      const id = newId("browser");
      let exitCode = 0,
        output: string;
      try {
        output = JSON.stringify(
          await this.previews.verify(
            taskId,
            steps,
            id,
            AbortSignal.any([
              scope.controller.signal,
              ...(signal ? [signal] : []),
            ]),
          ),
        );
      } catch (error) {
        exitCode = 1;
        output = errorText(error);
      }
      this.ensureNotRemoving(taskId);
      if (this.store.task(taskId).deletedAt)
        throw new AppError(409, "TASK_DELETED", "Task 已移入回收站，结果未记录");
      return this.store.check({
        id,
        taskId,
        name,
        kind: "browser",
        command: JSON.stringify(steps),
        codeSha,
        goalRevision: task.goalRevision,
        exitCode,
        output,
        createdAt: now(),
      });
    });
  }
  async finish(taskId: string, summary: string, canComplete: () => boolean = () => true) {
    const { task, scope } = this.requireRunning(taskId);
    if (scope.mainWait && !scope.mainWait.rechecking)
      throw new AppError(409, "DELIVERY_NOT_READY", "任务正在等待 Main 对齐决定");
    if (scope.workers.size || scope.workerJobs.size)
      throw new AppError(409, "WORKERS_ACTIVE", "还有 Worker 未结束");
    scope.workerJobs.requireAvailableWorktree();
    const notReady = new AppError(
      409,
      "DELIVERY_NOT_READY",
      "当前目标/整合版本缺少真实测试、浏览器行为检查、运行入口或已完成工件；请读取事实并继续处理",
    );
    const preview = this.previews.get(taskId);
    if (
      !task.worktree || !task.commitSha || !task.mergeSha ||
      !preview?.ready ||
      preview.codeSha !== task.mergeSha ||
      preview.goalRevision !== task.goalRevision
    ) throw notReady;
    const taskSignal = scope.controller.signal;
    const admission = this.store.latestWorkItemAdmission(taskId, task.goalRevision);
    const codeSha = await this.engineering.git(
      taskId,
      task.worktree,
      ["rev-parse", "HEAD"],
      taskSignal,
    );
    const dirty = await this.engineering.git(
      taskId,
      task.worktree,
      ["status", "--porcelain"],
      taskSignal,
    );
    const todos = await this.engineering.todos(task);
    // Reads above yield to pause, goal updates and Worker initialization.
    // Recheck their authority before committing the delivery synchronously.
    const current = this.requireRunning(taskId).task;
    if (scope.workers.size || scope.workerJobs.size)
      throw new AppError(409, "WORKERS_ACTIVE", "还有 Worker 未结束");
    if (scope.mainWait && !scope.mainWait.rechecking) throw notReady;
    scope.workerJobs.requireAvailableWorktree();
    // Select only after the asynchronous reads so a newer failure is visible.
    const currentChecks = this.store
      .checks(taskId)
      .filter(
        (check) =>
          check.codeSha === task.mergeSha &&
          check.goalRevision === task.goalRevision,
      );
    const test = currentChecks.findLast((check) => check.kind === "test");
    const browser = currentChecks.findLast((check) => check.kind === "browser");
    if (scope.lead && (this.store.session(scope.lead.record.sessionId).pendingQuestionId ||
      this.questionWaiterFor(scope.lead.record.sessionId)))
      throw new AppError(409, "DELIVERY_NOT_READY", "当前会话的用户问题或回答尚未处理，暂不能完成 Task");
    if (
      !canComplete() ||
      scope.controller.signal !== taskSignal ||
      this.store.latestWorkItemAdmission(taskId, task.goalRevision) !== admission ||
      dirty ||
      test?.exitCode !== 0 || browser?.exitCode !== 0 ||
      task.mergeSha !== codeSha ||
      current.goalRevision !== task.goalRevision ||
      current.mergeSha !== task.mergeSha ||
      current.commitSha !== task.commitSha ||
      this.previews.get(taskId) !== preview || !preview.ready ||
      !todos.length ||
      todos.some((t) => !t.done)
    ) throw notReady;
    const result = {
      summary,
      url: preview.url,
      commitSha: task.commitSha!,
      mergeSha: task.mergeSha,
      checks: [test.id, browser.id],
      deliveredAt: now(),
      previewStatus: "running" as const,
    };
    this.ensureNotRemoving(taskId);
    if (this.store.task(taskId).deletedAt)
      throw new AppError(409, "TASK_DELETED", "Task 已移入回收站，交付未记录");
    this.store.completeTask(taskId, result);
    scope.mainWait = undefined;
    this.store.event({
      taskId,
      sessionId: task.originMainSessionId,
      kind: "delivery",
      summary: "真实运行成果已完成交付",
      data: { result },
    });
    this.notify(
      taskId,
      "task_delivered", { result },
    );
    return result;
  }
  // Shared by pause and deletion: stop every activity owned by the task and
  // confirm the old work cannot keep writing. Completed tasks keep their
  // status; their preview is stopped as a real execution fact.
  private async stopTaskActivity(taskId: string, reason: string) {
    const task = this.store.task(taskId),
      scope = this.scope(taskId),
      pauseStatus = task.status !== "completed";
    scope.stopping = true;
    scope.controller.abort();
    if (pauseStatus)
      this.store.patchTask(taskId, {
        status: "pausing",
        phase: "正在停止 Task 与 Workers",
        pauseReason: reason,
      });
    this.cancelQuestionWaitsForTask(taskId);
    const calls = this.cancelConversationsForTask(taskId);
    if (scope.leadPromise) await scope.leadPromise.catch(() => {});
    await Promise.all([
      scope.lead?.abort(),
      this.runner.abort(taskId),
      this.previews.stop(taskId),
    ]);
    await scope.job;
    await scope.workerJobs.drain();
    await Promise.allSettled(calls.map((call) => call.done));
    scope.lead?.dispose();
    scope.lead = undefined;
    scope.leadSlot = undefined;
    if (pauseStatus)
      this.store.patchTask(taskId, {
        status: "paused",
        phase: "已暂停",
        pauseReason: reason,
      });
    else {
      const current = this.store.task(taskId);
      if (current.result?.previewStatus === "running")
        this.store.patchTask(taskId, {
          result: { ...current.result, previewStatus: "stopped" },
        });
    }
  }
  // Includes calls still resolving their actor: marking them cancelled before
  // the await keeps initialization from starting old work afterwards.
  private cancelConversationsForTask(taskId: string) {
    const calls: ConversationCall[] = [];
    for (const session of this.store.sessions()) {
      if (session.taskId !== taskId) continue;
      for (const call of this.conversations.get(session.id) ?? []) {
        call.cancelled = true;
        calls.push(call);
        if (call.actor) void call.actor.abort();
      }
    }
    return calls;
  }
  async pause(taskId: string, reason = "用户暂停任务") {
    const mutation = this.mutations.get(taskId);
    if (mutation) {
      mutation.controller.abort(new DOMException(reason, "AbortError"));
      await mutation.done.catch(() => {});
    }
    return this.pauseExecution(taskId, reason);
  }

  // A goal update stops the old execution without cancelling its own request.
  private async pauseExecution(taskId: string, reason: string) {
    const task = this.store.task(taskId),
      scope = this.scope(taskId);
    if (task.deletedAt)
      throw new AppError(409, "TASK_DELETED", "Task 已在回收站，恢复后才能继续操作");
    if (task.status === "completed")
      throw new AppError(
        409,
        "TASK_COMPLETED",
        "Task 已交付，后续修改请交由 Main 创建关联 Task",
      );
    if (
      scope.stopping &&
      task.status === "paused" &&
      !scope.leadPromise &&
      !scope.lead?.sdk.isStreaming &&
      !scope.workers.size && !scope.workerJobs.size
    ) {
      await scope.job;
      return this.store.task(taskId);
    }
    await this.stopTaskActivity(taskId, reason);
    this.notify(
      taskId,
      "task_paused", { reason },
    );
    return this.store.task(taskId);
  }
  private ensureNotRemoving(taskId: string) {
    if (this.removals.has(taskId))
      throw new AppError(
        409,
        "TASK_REMOVING",
        "Task 正在移入回收站或彻底删除，当前操作已中止",
      );
  }
  private async guardedRemoval<T>(
    taskId: string,
    kind: "delete" | "purge",
    action: () => Promise<T>,
  ): Promise<T> {
    const current = this.removals.get(taskId);
    if (current) {
      if (kind === "delete" && current.kind === "delete")
        return current.job as Promise<T>;
      throw new AppError(
        409,
        "TASK_REMOVING",
        "该 Task 正在处理其他删除操作，请稍后重试",
      );
    }
    const entry: { kind: "delete" | "purge"; job: Promise<unknown> } = {
      kind,
      job: Promise.resolve(),
    };
    this.removals.set(taskId, entry);
    const job = action();
    entry.job = job;
    // A concurrent delete request may await this same job; keep its rejection
    // handled even when that second caller is no longer listening.
    job.catch(() => {});
    try {
      return await job;
    } finally {
      if (this.removals.get(taskId) === entry) this.removals.delete(taskId);
    }
  }
  async deleteTask(taskId: string): Promise<Task> {
    const removal = this.removals.get(taskId);
    if (removal && removal.kind === "purge")
      throw new AppError(
        409,
        "TASK_REMOVING",
        "该 Task 正在彻底删除，不能再次删除",
      );
    const task = this.store.task(taskId);
    if (task.deletedAt) return task;
    return this.guardedRemoval(taskId, "delete", () => this.removeTask(taskId));
  }
  private async removeTask(taskId: string): Promise<Task> {
    const initial = this.store.task(taskId);
    if (initial.deletedAt) return initial;
    await this.stopTaskForRemoval(taskId, "用户删除任务");
    const current = this.store.task(taskId);
    if (["queued", "running", "pausing"].includes(current.status))
      this.store.patchTask(taskId, {
        status: "paused",
        phase: "已停止，正在移入回收站",
        pauseReason: current.pauseReason ?? "任务已停止并移入回收站",
      });
    const deleted = this.store.setTaskDeleted(taskId, now());
    const scope = this.taskLayer.scopes.get(taskId);
    if (scope) {
      scope.stopping = true;
      scope.control = undefined;
    }
    return deleted;
  }
  async restoreTask(taskId: string): Promise<Task> {
    this.ensureNotRemoving(taskId);
    const task = this.store.task(taskId);
    if (!task.deletedAt) return task;
    return this.store.setTaskDeleted(taskId, null);
  }
  async purgeTask(taskId: string, confirmed: boolean) {
    if (!confirmed)
      throw new AppError(
        400,
        "CONFIRMATION_REQUIRED",
        "彻底删除需要用户明确确认不可恢复的后果",
      );
    const task = this.store.task(taskId);
    if (!task.deletedAt)
      throw new AppError(
        409,
        "TASK_NOT_IN_TRASH",
        "只有回收站中的 Task 可以彻底删除",
      );
    return this.guardedRemoval(taskId, "purge", async () => {
      await this.stopTaskForRemoval(taskId, "彻底删除任务");
      this.store.purgeTaskRecords(taskId);
      this.cancelQuestionWaitsForTask(taskId);
      this.taskLayer.scopes.delete(taskId);
      this.mutations.delete(taskId);
      this.previews.forget(taskId);
      return { taskId, purged: true as const };
    });
  }
  private async stopTaskForRemoval(taskId: string, reason: string) {
    this.mutations.get(taskId)?.controller.abort();
    await this.stopTaskActivity(taskId, reason);
    await this.mutations.get(taskId)?.done.catch(() => {});
    await this.actorPreparations.get(`lead:${taskId}`);
  }
  async resume(taskId: string, decision?: string) {
    if (this.mutations.has(taskId))
      throw new AppError(
        409, "GOAL_UPDATE_IN_PROGRESS", "目标工件正在更新，完成后将按新目标继续执行",
      );
    const task = this.store.task(taskId);
    this.assertResumable(task);
    const scope = this.scope(taskId);
    const wait = scope.mainWait?.goalRevision === task.goalRevision ? scope.mainWait : undefined;
    const wasWaiting = task.phase === mainDecisionPhase || task.phase === mainDecisionReceivedPhase;
    const requests = wait?.requests ?? (wasWaiting && task.pauseReason ? new Set([task.pauseReason]) : undefined);
    if (decision && !requests)
      throw new AppError(409, "NO_MAIN_REQUEST", "此 Task 当前没有等待交回的 Main 决定");
    const pendingDecision = decision ? redactText(decision) : wait?.decision;
    scope.mainWait = requests ? {
      requests, decision: pendingDecision, goalRevision: task.goalRevision, notified: wait?.notified ?? true,
      rechecking: pendingDecision || wait?.rechecking === "answered" || task.phase === mainDecisionReceivedPhase ? "answered" : "continued",
    } : undefined;
    if (scope.integrationBlock?.goalRevision === task.goalRevision) {
      scope.integrationBlock.retry = "once";
    } else if (task.phase === integrationBlockedPhase && task.pauseReason) {
      // Existing stopped cards retain the human-readable reason across a server restart.
      scope.integrationBlock = {
        error: new IntegrationBlocked("INTEGRATION_UNCONFIRMED", task.pauseReason, ""),
        sourceSha: task.commitSha, goalRevision: task.goalRevision, notified: true, retry: "once",
      };
    }
    if (task.deletedAt) this.store.setTaskDeleted(taskId, null);
    return this.queueTask(taskId);
  }
  private assertResumable(task: Task) {
    if (!["paused", "failed"].includes(task.status))
      throw new AppError(
        409,
        "CANNOT_RESUME",
        "只有暂停或失败的任务可以继续；完成后的修改应创建新 Task",
      );
    if (task.pauseReason?.startsWith("目标工件更新未完成"))
      throw new AppError(
        409,
        "PLAN_UPDATE_INCOMPLETE",
        "请先通过 Main 完成工件整理，不能按混合要求恢复",
      );
  }
  private queueTask(taskId: string) {
    const task = this.store.task(taskId);
    this.ensureNotRemoving(taskId);
    if (task.deletedAt)
      throw new AppError(
        409,
        "TASK_DELETED",
        "Task 在回收站中，恢复后才能继续执行",
      );
    this.assertResumable(task);
    const scope = this.scope(taskId);
    if (scope.mainWait?.goalRevision !== task.goalRevision) scope.mainWait = undefined;
    if (scope.integrationBlock?.goalRevision !== task.goalRevision) scope.integrationBlock = undefined;
    this.store.patchTask(taskId, {
      status: "queued",
      phase: "等待继续执行",
      pauseReason: null,
    });
    this.schedule();
    return { taskId, accepted: true };
  }
  async changeGoal(
    sessionId: string,
    taskId: string,
    baseRevision: number,
    goal: Goal,
  ): Promise<Task> {
    return this.startGoalUpdate(sessionId, taskId, baseRevision, goal).done;
  }

  private selectGoalModels<T>(taskId: string, signal: AbortSignal, select: () => Promise<T>): Promise<T> {
    const selection = this.prepareActor(`lead:${taskId}`, () => {
      signal.throwIfAborted();
      return select();
    });
    return Promise.race([
      selection, aborted(signal, selection).then((): never => { throw signal.reason; }),
    ]);
  }

  private startGoalUpdate(
    sessionId: string, taskId: string, baseRevision: number, goal: Goal,
    authorize?: (signal: AbortSignal) => Promise<void>,
    card?: Proposal,
  ) {
    const previous = this.mutations.get(taskId);
    // A stop cancels every revision already queued for this Task. A later
    // request gets a fresh signal and still waits for the old queue to drain.
    const controller = previous && !previous.controller.signal.aborted
      ? previous.controller : new AbortController();
    const { signal } = controller;
    const authorization = authorize?.(signal);
    let updating = false;
    let verifiedHandoffPlan: string | undefined;
    let goalResources: RoleResourcesLease | undefined;
    const operation = (previous?.done ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        if (authorization) await authorization;
        signal.throwIfAborted();
        if (this.closed)
          throw new DOMException("Server is closing", "AbortError");
        this.ensureNotRemoving(taskId);
        if (this.store.session(sessionId).target !== "main")
          throw new AppError(403, "MAIN_REQUIRED", "目标变更需要 Main");
        let task = this.store.task(taskId);
        if (task.status === "completed")
          throw new AppError(
            409,
            "NEW_TASK_REQUIRED",
            "已交付后请新建关联 Task",
          );
        if (task.goalRevision !== baseRevision)
          throw new AppError(
            409,
            "STALE_GOAL",
            `目标已更新到版本 ${task.goalRevision}，请读取后判断兼容性`,
          );
        const materials = this.goalMaterials(sessionId, goal, taskId);
        const prototypeRefs = card ? (card.prototypes ?? []) : this.goalPrototypes(sessionId, goal, taskId);
        const digests =
          (goal as Proposal).prototypeDigests ??
          this.prototypeDigests(prototypeRefs);
        this.ensureNotRemoving(taskId);
        // A user-approved goal change restores the task before execution
        // starts; it still follows the original authorization and artifacts.
        if (task.deletedAt) this.store.setTaskDeleted(taskId, null);
        await this.pauseExecution(taskId, "Main 已明确目标变更，正在整理工件");
        signal.throwIfAborted();
        this.store.patchTask(taskId, { phase: "正在更新计划" });
        this.ensureNotRemoving(taskId);
        task = this.store.task(taskId);
        updating = true;
        if (!task.worktree || !task.changeRoot)
          throw new AppError(
            409,
            "WORKSPACE_NOT_READY",
            "当前工件尚未建立，保持暂停",
          );
        task = await this.reopenChange(task, signal);
        signal.throwIfAborted();
        const previousPlan = await this.engineering.planContent(task, signal);
        signal.throwIfAborted();
        const session = this.store.createSession(task.title, taskId);
        let completed = false;
        const scope = this.scope(taskId);
        goalResources = await this.factory.resources.acquire("taskLead");
        signal.throwIfAborted();
        // Model selection can finish after a pause. Only the lookup may keep
        // running; removal and shutdown already drain actor preparations.
        const preparedModel = await this.selectGoalModels(taskId, signal, () => this.factory.resolveModel("taskLead"));
        signal.throwIfAborted();
        this.ensureNotRemoving(taskId);
        const turn = new AbortController();
        const control: GoalControl = {
          signal: AbortSignal.any([signal, turn.signal]), goal,
          attachments: materialReferences(this.config.dataDir, materials),
        };
        const validateGoalPlan = () => this.engineering.cli(
          taskId, task.worktree!, ["validate", task.changeName, "--type", "change", "--strict", "--no-interactive"],
          control.signal,
        );
        scope.control = control;
        scope.leadSlot = undefined;
        scope.leadPrepared = preparedModel;
        scope.leadResources = goalResources;
        scope.leadCwd = task.worktree!;
        scope.leadPromise = this.factory
          .createActor({
            preparedModel,
            resources: goalResources,
            role: "taskLead",
            goalUpdate: true,
            taskId,
            sessionId: session.id,
            name: "TaskLead · 目标更新",
            cwd: task.worktree!,
            onModelAvailability: this.modelAvailability(session.id, taskId, undefined, () => scope.control === control && !control.signal.aborted),
            persistConversation: true,
            tools: [
              ...this.leadTools(session.id, taskId, control),
              tool(
                "complete_plan_update",
                "确认已一致更新 proposal/specs/design/tasks 并通过实际校验",
                z.object({ summary: z.string().min(1) }),
                async () => {
                  control.signal.throwIfAborted();
                  completed = false;
                  await validateGoalPlan();
                  completed = true;
                  return { valid: true };
                },
              ),
            ],
          })
          .then((actor) => {
            scope.lead = actor;
            return actor;
          })
          .finally(() => {
            scope.leadPromise = undefined;
          });
        const actor = await scope.leadPromise.catch((error) => {
          turn.abort();
          scope.control = undefined;
          throw error;
        });
        scope.lead = actor;
        let stoppingActor: Promise<void> | undefined;
        const cancel = () => {
          stoppingActor = actor.abort();
          // The finally block joins SDK cleanup after the current run settles.
          void stoppingActor.catch(() => {});
        };
        control.signal.addEventListener("abort", cancel, { once: true });
        try {
          control.signal.throwIfAborted();
          const prompt = await attachmentPrompt(
            this.config.dataDir,
            JSON.stringify({
              event: "goal_update",
              goal,
              ...(prototypeRefs.length
                ? { prototypes: this.prototypePaths(prototypeRefs) }
                : {}),
              oldScope: this.readScope(taskId),
            }),
            materials,
          );
          control.signal.throwIfAborted();
          let next: { text: string; images: ImageContent[] } = prompt;
          while (true) {
            control.signal.throwIfAborted();
            await this.runScheduledLead(scope, actor, next.text, control.signal, next.images);
            const answer = await this.consumeQuestion(
              session.id,
              control.signal,
            );
            if (!answer) break;
            next = {
              text: this.answerPrompt(answer.answer, answer.question),
              images: [],
            };
          }
          if (!completed)
            throw new AppError(
              409,
              "PLAN_NOT_CONFIRMED",
              "工件更新未确认完成，Task 保持暂停",
            );
          control.signal.throwIfAborted();
          await this.engineering.refresh(taskId, control.signal, "ready");
          // The Lead could edit the change after complete_plan_update returned.
          // Validate the final files after its last turn, immediately before publishing.
          await validateGoalPlan();
          const finalPlan = await this.engineering.planContent(task, control.signal);
          // Only an explicit retry of the same card can reuse its already verified plan.
          const retryDigest = authorize && card?.baseRevision === baseRevision ? card.retryPlanDigest : undefined;
          if (finalPlan === previousPlan && (!retryDigest || planDigest(finalPlan) !== retryDigest))
            throw new AppError(
              409,
              "PLAN_UNCHANGED",
              "目标变更尚未实际更新工件，Task 保持暂停",
            );
          control.signal.throwIfAborted();
          this.ensureNotRemoving(taskId);
          if (materials.length || prototypeRefs.length) verifiedHandoffPlan = finalPlan;
          this.commitTaskMaterials(
            sessionId,
            taskId,
            materials,
            prototypeRefs,
            digests,
            (prototypes, beforeWrite) =>
              this.store.patchTask(
                taskId,
                {
                  ...(goal.prototypes !== undefined || prototypes.length
                    ? { prototypes }
                    : {}),
                  title: goal.title,
                  confirmedGoal: goal.goal,
                  criteria: goal.criteria,
                  attachmentIds: materials.map((file) => file.id),
                  ...(goal.tags === undefined
                    ? {}
                    : { tags: normalizeTagList(goal.tags) }),
                  goalRevision: task.goalRevision + 1,
                  mergeSha: null,
                  result: null,
                  phase: "目标工件已更新",
                  pauseReason: null,
                },
                beforeWrite,
              ),
          );
          updating = false;
        } finally {
          control.signal.removeEventListener("abort", cancel);
          turn.abort();
          this.cancelQuestionWaitsForTask(taskId);
          try {
            await stoppingActor;
          } finally {
            actor.dispose();
            scope.lead = undefined;
            scope.leadSlot = undefined;
            scope.leadResources = undefined;
            scope.control = undefined;
          }
        }
        this.ensureNotRemoving(taskId);
        if (signal.aborted) {
          return this.store.patchTask(taskId, {
            status: "paused", phase: "已暂停", pauseReason: errorText(signal.reason),
          });
        }
        this.queueTask(taskId);
        return this.store.task(taskId);
      });
    const guarded = operation.catch((cause: unknown) => {
      let error = cause;
      if (updating && !this.removals.has(taskId)) {
        if (card && !signal.aborted) {
          if (verifiedHandoffPlan === undefined) error = this.diagnosePlanningFailure(sessionId, card, cause);
          if (verifiedHandoffPlan !== undefined || (error instanceof AppError && error.code === "ATTACHMENT_UNAVAILABLE")) {
            const digest = verifiedHandoffPlan === undefined ? card.retryPlanDigest : planDigest(verifiedHandoffPlan);
            this.store.restoreGoalCard(sessionId, card, errorText(error), digest);
          }
        }
        this.store.patchTask(taskId, {
          status: "paused",
          phase: "工件更新未完成",
          pauseReason: `目标工件更新未完成：${errorText(error)}`,
        });
      }
      throw error;
    }).finally(() => {
      goalResources?.release();
    });
    this.mutations.set(taskId, { controller, done: guarded });
    const release = () => {
      if (this.mutations.get(taskId)?.done === guarded) this.mutations.delete(taskId);
    };
    void guarded.then(release, release);
    return { authorization, done: guarded };
  }
  private async reopenChange(task: Task, signal: AbortSignal) {
    const active = within(
      task.worktree!,
      `openspec/changes/${task.changeName}`,
    );
    if (task.changeRoot === active || (await exists(active))) return task;
    await existingWithin(task.worktree!, task.changeRoot!);
    signal.throwIfAborted();
    await rename(task.changeRoot!, active);
    const artifacts = Object.fromEntries(
      Object.entries(task.artifacts).map(([key, paths]) => [
        key,
        paths.map((path) => path.replace(task.changeRoot!, active)),
      ]),
    );
    return this.store.patchTask(task.id, {
      changeRoot: active,
      artifacts,
      mergeSha: null,
    });
  }
  private beginClosing() {
    this.closed = true;
    // Stop the timer source at the shutdown boundary; cleanup time is not run time.
    clearInterval(this.elapsedCheckpoint);
    this.store.settleElapsed();
    for (const confirmation of this.taskConfirmations.values()) confirmation.controller.abort();
    for (const mutation of this.mutations.values()) mutation.controller.abort();
    for (const questionId of [...this.questionWaiters.keys()])
      this.resolveQuestionWait(questionId, null);
    for (const scope of this.taskLayer.scopes.values()) {
      scope.stopping = true;
      scope.controller.abort();
    }
    for (const calls of this.conversations.values())
      for (const call of calls) call.cancelled = true;
  }
  private async abortOwnedActors() {
    const actors = new Set<Actor>();
    for (const slot of this.mainLayer.agents.values()) {
      const actor = slot.actor ?? await slot.promise?.catch(() => undefined);
      if (actor) actors.add(actor);
    }
    for (const scope of this.taskLayer.scopes.values()) {
      const lead = scope.lead ?? await scope.leadPromise?.catch(() => undefined);
      if (lead) actors.add(lead);
      // WorkerPool receives the aborted scope signal and owns cancellation
      // and disposal of its jobs; do not issue a second concurrent abort.
    }
    await Promise.all([...actors].map(actor => actor.abort()));
    return actors;
  }
  close(waitForRequests: Promise<void> = Promise.resolve()) {
    if (this.closing) return this.closing;
    this.beginClosing();
    return this.closing = this.finishClosing(waitForRequests);
  }
  private async finishClosing(waitForRequests: Promise<void>) {
    // Abort accepted work before waiting on HTTP handlers: confirmation and
    // tool requests may themselves be waiting for the cancelled work.
    const actors = await this.abortOwnedActors();
    await this.runner.close();
    await waitForRequests;
    this.beginClosing();
    await Promise.allSettled([...this.actorPreparations.values()]);
    for (const actor of await this.abortOwnedActors()) actors.add(actor);
    await Promise.allSettled([...this.taskLayer.scopes.values()].map(scope => scope.job));
    await Promise.allSettled([...this.taskLayer.scopes.values()].map(scope => scope.workerJobs.drain()));
    await Promise.all([...this.conversations.values()].flatMap((calls) =>
      [...calls].map((call) => call.done),
    ));
    await Promise.allSettled([...this.mutations.values()].map(mutation => mutation.done));
    await Promise.allSettled([...this.taskConfirmations.values()].map(confirmation => confirmation.done));
    await Promise.allSettled([...this.actorPreparations.values()]);
    await Promise.allSettled([...this.removals.values()].map(removal => removal.job));
    await Promise.allSettled([...this.detachedOperations]);
    for (const actor of actors) actor.dispose();
    // A late-started job must not leave an unconfirmed tail after shutdown.
    this.store.freezeElapsed();
    await this.runner.close();
    await this.previews.close();
    await this.factory.resources.close();
    await this.factory.modelTransport.close();
    this.factory.modelSettingsStore.close();
    this.memory.close();
  }
}
