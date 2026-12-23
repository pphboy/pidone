import { PrototypeFiles, FileMoves, fingerprint } from "./prototype-files.js";
import { prototypeSlug, type PrototypeReference } from "../shared/prototype.js";
import { publishPreviewSchema } from "../shared/visual-preview.js";
import { basename, join, sep } from "node:path";
import { homedir } from "node:os";
import { MemoryService } from "./memory.js";
import { memoryCreateSchema, memoryScopeSchema, memoryTypeSchema } from "../shared/memory.js";
import { modelDiagnostic } from "./model-credentials.js";
import { fetchSingleModelRequest } from "./model-transport.js";
import { executionStrategySchema, roleSchema, sessionNameSchema } from "../shared/contracts.js";
import type { ExecutionRole, ExecutionTeam } from "../shared/execution-presets.js";
import { ExecutionSelectionError, resolveExecutionTeam } from "./execution-presets.js";
import { createHash, randomBytes } from "node:crypto";
import { ACTION_SLUG_MAX_LENGTH, isActionSlug, isSemanticChangeName, proposalTaskId } from "../shared/task-identity.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { firstQuestion, generateSessionName, leadingSkillEnd, sessionNameTimeoutMs } from "./session-name-generation.js";
import { aborted } from "node:util";
import { lstat, mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { z } from "zod";
import type { ImageContent } from "@earendil-works/pi-ai";
import type { Actor, ModelResolution, RunHandoff } from "./agents.js";
import { delegationInput, prepareDelegation, WorkerPool, WorkersActive, type Delegation, type WorkItem } from "./worker-dispatch.js";
import { evidence, scopeSelector, type ScopeSelector } from "./scope-evidence.js";
import { WorkItemSubmission, workItemResultJsonSchema } from "./work-item-result.js";
import { AgentFactory, BackgroundModelFailure, mainSkillWake, tool } from "./agents.js";
import { MainSkillActions, type MainSkillContinuation } from "./main-skill-actions.js";
import type { SkillActionDecision } from "../shared/main-skill-actions.js";
import type { RoleResources, RoleResourcesLease } from "./agent-resources.js";
import { fileCandidates, readSkillMaterial, referencePrompt, roleSkillCatalog, skillCandidates } from "./chat-candidates.js";
import {
  CommandRunner,
  type PreparedDelivery,
  Engineering,
  IntegrationBlocked,
  exists,
  existingWithin,
  mergeCommitMessageProblem,
  within,
  type PreviewWorkspace,
} from "./engineering.js";
import { browserCheckInput, Previews } from "./preview.js";
import { buildMonitorView, deliveryEvidence } from "./monitor.js";
import { teamSummary, executionDetail } from "./worker-observability.js";
import { AppError, errorText, newId, now, Store } from "./store.js";
import { changeFileDigest, changePathSegments, listTaskChangeDirectory, readChangeEntry, readTaskChangeFile } from "./change-reader.js";
import { deliveryPolicySchema, deliveryVerificationSchema, submitDeliveryInputSchema,
  type Delivery, type DeliveryDetail, type DeliveryEvidenceInput, type DeliveryList,
  type DeliveryOperationAccepted, type DeliveryPolicy, type DeliveryRequestInput, type SubmitDeliveryInput } from "../shared/delivery.js";
import type { DeliveryEvidenceTarget } from "./delivery-evidence.js";
import { deliveryGitIdentity, type DeliveryRecord, type VerificationRecord } from "./delivery-store.js";
import { deliveryChanged, deliveryTarget, isDeliveryDrift, notReady, reviewBusy, RuntimeDelivery } from "./runtime-delivery.js";
import { matchesDeliveryScope, projectDeliveryVerification, type DeliveryVerificationContext } from "./delivery-verification.js";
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
  type Execution,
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
const actionSlugSchema = z.string().refine(isActionSlug, `请使用不超过 ${ACTION_SLUG_MAX_LENGTH} 个 ASCII 字符的小写英文动作短语，单连字符分词（计入长度）`);
const draftNameSchema = z.string().refine(value => isSemanticChangeName(value) || /^task-[a-f0-9]+$/.exec(value)?.[0] === value);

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
type DeliveryStage = "plan" | "source" | "prepare" | "candidateCheck" | "mergedCheck" | "preview" | "browser";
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
  deliveryContinuation?: { revision: number; event: "delivery_authorized" | "delivery_changes_requested"; feedback?: string };
  explicitResume?: true;
  endDeliveryTurn?: boolean;
  mainWait?: MainWait;
  preparedPreview?: { workspace: PreviewWorkspace; target: Readonly<DeliveryEvidenceTarget> };
  integrationBlock?: {
    error: IntegrationBlocked;
    sourceSha: string | null;
    goalRevision: number;
    stage?: DeliveryStage;
    retry?: "once" | "after-repair";
    verifiedRepairSha?: string;
    notified?: boolean;
    questionId?: string;
    plan?: string;
    toolError?: AppError;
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
  naming?: AbortController;
  actor?: Actor;
  done?: Promise<void>;
}
interface ReviewCall {
  taskId: string;
  revision: number;
  controlRevision: number;
  controller: AbortController;
  sessionId: string;
  kind: "run" | "message" | "answer";
  userMessageId?: string;
}
interface QuestionWaiter {
  questionId: string;
  sessionId: string;
  taskId: string;
  owner: "task-run" | "control";
  control?: GoalControl;
  acceptedLease?: ActorLease;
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
const commandInput = z.strictObject({
  name: z.string().min(1).max(120),
  command: z.string().min(1).max(12_000),
  phase: z.enum(["source", "candidate", "integrated"]).optional(),
  outputs: z.array(z.string().min(1).max(1000)).max(20).optional(),
});
const submitOrAppendDeliveryInput = submitDeliveryInputSchema.partial().required({ evidence: true });
const integrationMessage = z.string({ error: "请提供合并提交消息 message" })
  .describe("纯文本 Conventional Commits 消息，例如 fix(storage): prevent deadlock。subject 最多 50 个字符，末尾无句号。正文和 footer 用空行分隔。")
  .superRefine((message, context) => {
    const problem = mergeCommitMessageProblem(message);
    if (problem) context.addIssue({ code: "custom", message: problem });
  });
const previewInput = z.strictObject({ command: z.string().min(1).max(4000).regex(/\S/) });
const deliveryCheck = z.strictObject({
  name: commandInput.shape.name.trim().min(1),
  command: commandInput.shape.command.regex(/\S/),
});
const deliveryInput = z.strictObject({
  goalRevision: z.number().int().positive(),
  candidateCheck: deliveryCheck,
  message: integrationMessage,
  mergedCheck: deliveryCheck.describe("在正式合入并同步后使用的验证命令，可构建后续预览产物"),
  preview: previewInput.optional(),
  browser: browserCheckInput.optional(),
}).superRefine((args, context) => {
  if (args.browser && !args.preview) context.addIssue({ code: "custom", path: ["preview"], message: "浏览器验证需要预览命令" });
});

// One process-wide checkpoint keeps crash loss bounded without per-task timers,
// request traffic or event noise.
const ELAPSED_CHECKPOINT_INTERVAL_MS = 15_000;

export class Runtime {
  readonly prototypeFiles: PrototypeFiles;
  readonly memory: MemoryService;
  private readonly mainSkillActions: MainSkillActions;
  readonly mainLayer = new MainLayer();
  readonly taskLayer = new TaskLayer();
  readonly runner: CommandRunner;
  readonly engineering: Engineering;
  readonly previews: Previews;
  private readonly delivery: RuntimeDelivery;
  private readonly reviewCalls = new Map<string, ReviewCall>();
  private readonly reviewTurn = new AsyncLocalStorage<ReviewCall>();
  private readonly reviewInputs = new Set<string>();
  private readonly leadInputs = new Map<string, number>();
  private readonly decidingReviews = new Set<string>();
  private readonly candidateCleanup = new Map<string, Promise<void>>();
  private closed = false;
  private closing?: Promise<void>;
  private detachedOperations = new Set<Promise<unknown>>();
  private readonly titleAbort = new AbortController();
  private taskConfirmations = new Map<string, { sessionId: string; controller: AbortController; done: Promise<Task> }>();
  private readonly mainOperations = new Map<string, number>();
  private readonly mainNaming = new Map<string, Set<AbortController>>();
  private readonly taskSkillWarnings = new Map<string, string>();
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
  private readonly stopPreviewListener: () => void;
  constructor(
    readonly config: ServerConfig,
    readonly store: Store,
    readonly factory = new AgentFactory(config, store),
    private readonly workerSlots?: 3 | 8,
  ) {
    this.memory = new MemoryService(join(config.dataDir, "memory.sqlite"), config.globalMemoryFile ?? join(homedir(), ".pidone", "memory.sqlite"));
    this.factory.memory = this.memory;
    this.prototypeFiles = new PrototypeFiles(config.dataDir);
    try {
      this.mainSkillActions = new MainSkillActions(store, factory.resources);
      this.memory.discardOrphanedProposals(id => store.hasSession(id));
      store.recoverPrototypeMoves(this.prototypeFiles);
      this.runner = new CommandRunner(store);
      this.engineering = new Engineering(config, store, this.runner);
      this.previews = new Previews(store, config.dataDir);
      this.delivery = new RuntimeDelivery(config.dataDir, store, this.engineering, this.runner, this.previews);
      this.stopPreviewListener = store.onEvent(event => {
        const preview = (event.data as { preview?: { instanceId: string; phase: string; deliveryRevision?: number } } | undefined)?.preview;
        if (event.kind !== "system" || event.summary !== "成果应用进程已停止" || !event.taskId || preview?.phase !== "integrated") return;
        const currentEntry = this.previews.get(event.taskId);
        const task = store.task(event.taskId);
        if (task.result?.kind === "web" && task.result.deliveryRevision === preview.deliveryRevision &&
            task.result.previewStatus === "running" && (!currentEntry || currentEntry.instanceId === preview.instanceId))
          store.patchTask(task.id, { result: { ...task.result, previewStatus: "stopped" } });
      });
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
    const sessions = this.store.visibleSessions();
    const taskIds = new Map(sessions.filter(row => row.target === "task").map(row => [row.id, row.taskId]));
    const leads = new Map<string, Execution>();
    const busy = new Set(this.conversations.keys());
    for (const execution of this.store.executions()) {
      const { role, status, sessionId, taskId, createdAt } = execution;
      if (status === "running" && role !== "worker") busy.add(sessionId);
      if (role !== "taskLead" || !taskId || taskIds.get(sessionId) !== taskId) continue;
      const previous = leads.get(sessionId);
      const priority = Number(status === "running") - Number(previous?.status === "running");
      if (!previous || priority > 0 || (priority === 0 && createdAt > previous.createdAt)) leads.set(sessionId, execution);
    }
    return {
      hasPendingMainActions: pendingMainActionIds.length > 0,
      pendingMainActionIds,
      project: basename(this.config.project),
      sessions: sessions.map(session => {
        const lead = leads.get(session.id);
        return lead ? { ...session, taskLead: { id: lead.id, name: lead.name } } : session;
      }),
      tasks: this.store.listTasks(),
      busySessionIds: [...busy],
      lastSeq: this.store.lastSeq,
    };
  }
  deleteMainSession(sessionId: string) {
    // Reservations are registered before the first await of input/confirmation,
    // and release only after the conversation or next owner has taken over.
    // All checks and the SQLite commit run in the same synchronous turn.
    return this.store.deleteMainSession(sessionId, () => {
      const slot = this.mainLayer.agents.get(sessionId);
      if (this.mainOperations.has(sessionId) || this.conversations.has(sessionId) ||
          (slot && this.pinned(slot)) || this.questionWaiterFor(sessionId) ||
          [...this.taskConfirmations.values()].some(confirmation => confirmation.sessionId === sessionId))
        throw new AppError(409, "SESSION_DELETE_BUSY", "会话正在处理输入或回复");
      if (this.memory.hasActionableProposal(sessionId))
        throw new AppError(409, "SESSION_DELETE_PENDING_ACTION", "请先处理此会话的待确认记忆提案");
    }, () => {
      for (const controller of this.mainNaming.get(sessionId) ?? []) controller.abort();
      this.mainNaming.delete(sessionId);
      this.mainSkillActions.stop(sessionId);
      const slot = this.mainLayer.agents.get(sessionId);
      this.mainLayer.agents.delete(sessionId);
      // Cleanup cannot undo a committed deletion. None of these objects can
      // be addressed by session ID once the Store row is gone.
      try { slot?.actor?.dispose(); }
      catch (error) { console.error("Deleted Main actor cleanup failed:", errorText(error)); }
      // Proposals are in a separate database. If cleanup cannot finish now,
      // they are unreachable and the next Runtime startup retries it.
      try { this.memory.discardSessionProposals(sessionId); }
      catch (error) { console.error("Deleted Main memory cleanup failed:", errorText(error)); }
    });
  }
  private reserveMainOperation(sessionId: string) {
    this.mainOperations.set(sessionId, (this.mainOperations.get(sessionId) ?? 0) + 1);
    return () => {
      const remaining = this.mainOperations.get(sessionId)! - 1;
      if (remaining) this.mainOperations.set(sessionId, remaining);
      else {
        this.mainOperations.delete(sessionId);
        this.resumeMainSkill(sessionId);
      }
    };
  }
  private startMainNaming(sessionId: string) {
    const controllers = this.mainNaming.get(sessionId) ?? new Set<AbortController>();
    const controller = new AbortController();
    controllers.add(controller);
    this.mainNaming.set(sessionId, controllers);
    return { controller, release: () => {
      controllers.delete(controller);
      if (!controllers.size && this.mainNaming.get(sessionId) === controllers) this.mainNaming.delete(sessionId);
    } };
  }
  get hasActivity() {
    return this.mainOperations.size > 0 || this.taskConfirmations.size > 0 || this.mutations.size > 0 ||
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
        workerJobs: new WorkerPool(this.workerSlots),
        workerContinuation: 0,
        stopping: false,
      };
      this.taskLayer.scopes.set(taskId, scope);
    }
    return scope;
  }
  async view(taskId: string): Promise<TaskView> {
    const initial = this.store.task(taskId);
    const checklistSeq = this.store.lastSeq;
    const checklist = await this.engineering.readChecklist(initial);
    // The async checklist may span a lifecycle change. Publish task timing and
    // events from one later synchronous read so the detail cannot pair a new
    // event with an older timer anchor.
    const task = this.store.task(taskId);
    return {
      ...task,
      ...checklist,
      checklistSeq,
      executions: this.store.executions(taskId),
      events: this.store.eventList(taskId),
      checks: this.store.checks(taskId),
    };
  }
  // HTTP owns project/origin and decision credentials. The credential is never
  // read by an Agent tool. Only the final synchronous decision invokes assertToken.
  deliveryList(taskId: string): DeliveryList {
    return this.store.deliveryList(taskId);
  }
  async deliveryDetail(taskId: string, revision: number): Promise<DeliveryDetail> {
    const original = this.store.deliveryVersion(taskId, revision);
    const signal = AbortSignal.timeout(10_000);
    const version = await this.delivery.versionWithAvailability(original, signal);
    const latest = this.store.deliveryVersion(taskId, revision);
    const current = this.store.deliveryList(taskId).currentRevision === revision;
    const task = this.store.task(taskId);
    const reviewable = current && task.status === "pending_review" && !task.deletedAt && latest.phase === "pending_review";
    if (!reviewable) return { version: { ...latest, evidence: latest.evidence.map((item, index) => version.evidence[index]?.id === item.id ? version.evidence[index]! : item) }, current, review: null };
    const target = deliveryTarget(this.store.deliveryRecord(taskId, revision)!, "candidate");
    const preview = this.previews.get(taskId);
    const reachable = preview?.ready && matchesDeliveryScope(target, preview)
      ? await this.previews.reachable(taskId, preview.instanceId, signal) : undefined;
    const readiness = projectDeliveryVerification(target, latest.verification,
      { ...this.delivery.snapshot(target), evidence: version.evidence }, preview && {
        ...preview, ready: !!reachable && this.previews.get(taskId)?.instanceId === preview.instanceId && preview.ready,
      });
    const busy = this.reviewIsBusy(taskId);
    const damaged = version.evidence.some(item => item.kind === "comparison"
      ? !item.before.material.available || !item.after.material.available : "material" in item && !item.material.available);
    // If any awaited reads raced a decision or append, withhold controls until
    // the next snapshot. The POST boundary verifies the real Git and bytes.
    const stable = JSON.stringify(latest) === JSON.stringify(original) &&
      JSON.stringify(latest) === JSON.stringify(this.store.deliveryVersion(taskId, revision)) && this.store.task(taskId).status === "pending_review";
    return { version, current: stable, review: !stable ? null : {
      canApprove: !busy && !damaged && readiness.ready, canRequestChanges: !busy,
      canRequest: !this.reviewIsBusy(taskId, true),
      blockedReason: busy ? reviewBusy().message : damaged ? "证据文件缺失或已改变" : readiness.ready ? null : readiness.reason,
      decisionToken: null,
    } };
  }
  readDeliveryEvidence(taskId: string, revision: number, evidenceId: string, download = false) {
    return this.delivery.files.read(this.store.deliveryVersion(taskId, revision), evidenceId, download);
  }
  private reviewRecord(taskId: string, revision: number) {
    this.ensureNotRemoving(taskId);
    const task = this.store.task(taskId);
    const record = this.store.currentDelivery(taskId);
    if (this.closed || this.mutations.has(taskId) || this.taskLayer.scopes.get(taskId)?.stopping || task.deletedAt || task.status !== "pending_review" ||
        task.deliveryPolicy?.approval !== "human" || record?.revision !== revision ||
        record.prepared.integration.goalRevision !== task.goalRevision || record.version?.phase !== "pending_review" || record.version.decision)
      throw deliveryChanged("不是当前可操作的验收版本");
    return record;
  }
  private reviewIsBusy(taskId: string, permitQuestion = false, own = false) {
    const scope = this.scope(taskId);
    const session = this.store.sessions().find(s => s.taskId === taskId);
    return scope.stopping || !!scope.job || !!scope.leadTurn || !!scope.lead?.sdk.pendingMessageCount || !!scope.lead?.hasHeldInputs ||
      scope.workers.size > 0 || scope.workerJobs.size > 0 ||
      this.reviewCalls.has(taskId) || this.reviewInputs.has(taskId) || this.leadInputs.has(taskId) || (!own && this.decidingReviews.has(taskId)) ||
      !!session && (this.conversations.has(session.id) || !permitQuestion && (!!session.pendingQuestionId || !!this.questionWaiterFor(session.id)));
  }
  async deliveryDecision(taskId: string, revision: number, input: { decision: "approve" } | { decision: "request_changes"; feedback: string },
    assertToken: () => void): Promise<DeliveryOperationAccepted> {
    const record = this.reviewRecord(taskId, revision);
    if (this.reviewIsBusy(taskId)) throw reviewBusy();
    this.decidingReviews.add(taskId);
    const scope = this.scope(taskId);
    const control = this.store.deliveryControlRevision(taskId);
    const signal = scope.controller.signal;
    const assertDecision = () => {
      signal.throwIfAborted();
      this.reviewRecord(taskId, revision);
      if (this.store.deliveryControlRevision(taskId) !== control) throw deliveryChanged();
      if (this.reviewIsBusy(taskId, false, true)) throw reviewBusy();
    };
    try {
      await scope.workerJobs.exclusive(async () => {
        if (input.decision === "request_changes") {
          assertDecision();
          assertToken();
          this.store.decideDelivery(taskId, revision, control, { decision: "request_changes", source: "workbench", feedback: input.feedback });
          scope.deliveryContinuation = { revision, event: "delivery_changes_requested", feedback: input.feedback };
          await this.releaseCandidate(record.prepared);
        } else {
          const target = deliveryTarget(record, "candidate");
          const observation = this.store.deliveryObservation(taskId, revision);
          const ctx = await this.deliveryContext(taskId, record, "candidate", control, signal, assertDecision);
          await this.delivery.verifier.withPassed(ctx, this.store.task(taskId).verification, () => this.delivery.snapshot(target), () => {
            assertDecision();
            assertToken();
            this.store.decideDelivery(taskId, revision, control, { decision: "approve", source: "workbench" }, observation);
            scope.deliveryContinuation = { revision, event: "delivery_authorized" };
          });
        }
      });
    } catch (error) {
      // Invalid credentials are never permitted to cause a write, including
      // invalidating a stale candidate. Authenticate again at that CAS.
      if (isDeliveryDrift(error) && !signal.aborted) {
        assertDecision();
        assertToken();
        this.store.invalidateDelivery(taskId, revision, control, errorText(error));
        await this.releaseCandidate(record.prepared);
      }
      throw error;
    } finally {
      this.decidingReviews.delete(taskId);
      this.schedule();
    }
    return { accepted: true, revision };
  }
  deliveryRequest(taskId: string, revision: number, input: DeliveryRequestInput): DeliveryOperationAccepted {
    const record = this.reviewRecord(taskId, revision);
    if (this.reviewIsBusy(taskId, true)) throw reviewBusy();
    const task = this.store.task(taskId);
    const session = this.store.createSession(task.title, taskId);
    const message = this.store.message(session.id, "user", input.kind === "message" ? input.content : "请运行此版本", { taskId });
    this.startReviewCall(task, record, session.id, input.kind, message.content, input.kind === "message" ? message.id : undefined);
    return { accepted: true, revision };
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
  teamMonitor(taskId: string) {
    const task = this.store.task(taskId);
    return teamSummary(this.store, taskId, (this.taskLayer.scopes.get(taskId)?.workerJobs ?? new WorkerPool()).unstarted(task, this.store));
  }
  executionMonitor(taskId: string, executionId: string) {
    return executionDetail(this.store, taskId, executionId, this.factory.modelSettingsStore.savedKeysForExport());
  }
  private scopeFacts(taskId: string) {
    const {prototypes, ...task} = this.store.task(taskId);
    const scope = this.taskLayer.scopes.get(taskId);
    const control = scope?.control;
    const block = scope?.integrationBlock;
    return {
      task: prototypes?.length ? { ...task, prototypes } : task,
      strategy: this.store.strategy(taskId, task.goalRevision),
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
  private compactScope(taskId: string, lead: boolean, changed?: string[]) {
    const facts = this.scopeFacts(taskId);
    const { task } = facts;
    const workItems = lead ? this.scope(taskId).workerJobs.outcomes(task, this.store)
      .map(({ result, reason, ...item }) => ({
        ...item, reason: reason?.slice(0, 240), reasonTruncated: !!reason && reason.length > 240,
      })) : undefined;
    const handoff = lead && changed?.length
      ? { changed, keys: this.factory.modelSettingsStore.savedKeysForExport() } : undefined;
    return { ...facts, ...evidence(this.store, task, handoff).summary, workItems };
  }
  private async taskModel(taskId: string, role: ExecutionRole) {
    const selected = this.store.taskExecutionTeam(taskId)?.[role].model;
    if (!selected) return role === "worker" ? this.factory.resolveModel(role, role) : this.factory.resolveModel(role);
    try {
      return await this.factory.resolveModel(role, role, undefined, selected);
    } catch (error) {
      const name = role === "worker" ? "Worker" : "TaskLead";
      const identity = selected.source === "managed" ? selected.connectionId : `${selected.provider}/${selected.modelId}`;
      const detail = error instanceof AppError ? error.message : "无法读取所选模型连接";
      const reason = detail.startsWith(`${name}：`) ? detail.slice(name.length + 1) : detail;
      throw new AppError(error instanceof AppError ? error.status : 409,
        error instanceof AppError ? error.code : "EXECUTION_MODEL_UNAVAILABLE", `${taskId} · ${name} (${identity})：${reason}`);
    }
  }
  private async taskResources(taskId: string, role: ExecutionRole): Promise<RoleResources>;
  private async taskResources(taskId: string, role: ExecutionRole, acquire: true): Promise<RoleResourcesLease>;
  private async taskResources(taskId: string, role: ExecutionRole, acquire = false) {
    const ids = this.store.taskExecutionTeam(taskId)?.[role].skillIds;
    const manager = this.factory.resources;
    const resources = await (acquire ? manager.acquire(role, ids) : manager.snapshot(role, ids));
    const key = `${taskId}:${role}`;
    const issues = resources.skillIssues?.map(issue => ({ ...issue, role, kind: "skill" as const }));
    if (!issues?.length) this.taskSkillWarnings.delete(key);
    else {
      const warning = new ExecutionSelectionError(issues);
      if (this.taskSkillWarnings.get(key) !== warning.message) {
        this.store.event({ taskId, role, kind: "system", summary: `${taskId} · ${warning.message}`,
          data: { code: warning.code, issues } });
        this.taskSkillWarnings.set(key, warning.message);
      }
    }
    return resources;
  }
  private async workerSkillIndex(taskId: string) {
    const resources = await this.taskResources(taskId, "worker");
    return roleSkillCatalog(resources).map(({ id, name, description }) => ({ id, name, description }));
  }
  private scopeTool(taskId: string, role: "worker" | "taskLead", checkCurrent?: () => void) {
    const read = async (args: ScopeSelector, signal?: AbortSignal) => {
      checkCurrent?.();
      const task = this.store.task(taskId);
      if (args.view === "result" || args.view === "check")
        return evidence(this.store, task).detail(args);
      if (role === "worker") return args.view ? this.compactScope(taskId, false) : this.readScope(taskId);
      const { artifacts, todos } = await this.engineering.readChecklist(task, signal);
      const workerSkills = await this.workerSkillIndex(taskId);
      const current = this.store.task(taskId);
      if (current.goalRevision !== task.goalRevision || current.changeRoot !== task.changeRoot)
        throw new AppError(409, "STALE_GOAL", "任务目标已变化，请重新读取");
      const scope = args.view ? this.compactScope(taskId, true) : {
        ...this.readScope(taskId), workItems: this.scope(taskId).workerJobs.outcomes(current, this.store),
      };
      const record = this.store.currentVerification(taskId);
      const delivery = record && {
        revision: record.revision, ...(record.prepared && { candidateId: record.candidateId }),
        codeSha: deliveryGitIdentity(record).mergeSha, version: record.version,
      };
      return { ...scope, task: { ...scope.task, artifacts }, todos, workerSkills, delivery };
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
      verification: deliveryVerificationSchema.parse(goal.verification),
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
    const message = this.store.askQuestion(sessionId, scope, {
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
  private draftClaim(changeName: string) {
    return join(this.config.dataDir, "planning-claims", changeName);
  }
  private async requireDraftClaim(sessionId: string, scopeId: string, changeName: string) {
    const claim = this.draftClaim(changeName);
    const draft = this.taskDraft(sessionId, scopeId, changeName);
    try {
      for (const path of [join(this.config.dataDir, "planning-claims"), claim, draft]) {
        if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) throw new Error("unsafe directory");
      }
      const recordPath = join(claim, "ready.json");
      if (!(await lstat(recordPath)).isFile()) throw new Error("unsafe record");
      const record = JSON.parse(await readFile(recordPath, "utf8"));
      if (record.sessionId !== sessionId || record.scopeId !== scopeId || record.changeName !== changeName)
        throw new Error("different owner");
    } catch {
      throw new AppError(409, "DRAFT_OWNERSHIP", "无法确认规划草稿的来源和归属");
    }
  }
  private proposalSnapshot(sessionId: string, proposalId: string) {
    return join(this.config.dataDir, "sessions", sessionId, "proposal-reviews", proposalId);
  }
  async prepareTaskPlan(sessionId: string, scopeId: string, actionSlug: string, signal = new AbortController().signal) {
    this.requireReviewedScope(sessionId, scopeId);
    actionSlugSchema.parse(actionSlug);
    const changeName = `${actionSlug}-${randomBytes(3).toString("hex")}`;
    if (this.store.reviewedChangeWasCreated(changeName))
      throw new AppError(409, "PROPOSAL_ALREADY_CREATED", "这个 change 已交接给 Task");
    const claims = join(this.config.dataDir, "planning-claims");
    await mkdir(claims, { recursive: true });
    if (!(await lstat(claims)).isDirectory() || await realpath(claims) !== claims)
      throw new AppError(409, "DRAFT_OWNERSHIP", "无法确认规划认领目录");
    const claim = this.draftClaim(changeName);
    try { await mkdir(claim); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST")
        throw new AppError(409, "DRAFT_COLLISION", "这个 change 名称已被认领");
      throw error;
    }
    const cwd = this.taskDraft(sessionId, scopeId, changeName);
    const writeDirectory = await this.engineering.prepareDraft(cwd, changeName, signal);
    this.requireReviewedScope(sessionId, scopeId);
    await writeFile(join(claim, "ready.json"), JSON.stringify({ sessionId, scopeId, changeName }), { flag: "wx" });
    return { changeName, cwd, writeDirectory };
  }
  async publishTaskProposal(sessionId: string, goal: Goal, scopeId: string, changeName: string, signal = new AbortController().signal) {
    draftNameSchema.parse(changeName);
    this.requireReviewedScope(sessionId, scopeId);
    if (isSemanticChangeName(changeName)) await this.requireDraftClaim(sessionId, scopeId, changeName);
    const proposal = this.makeProposal(sessionId, goal);
    const snapshot = this.proposalSnapshot(sessionId, proposal.id);
    if (this.store.reviewedChangeWasCreated(changeName))
      throw new AppError(409, "PROPOSAL_ALREADY_CREATED", "这个 change 已交接给 Task，请为新任务准备独立 change");
    const captured = await this.engineering.snapshotPlanWithPreview(
      this.taskDraft(sessionId, scopeId, changeName), snapshot, changeName, proposal.id, signal,
      await this.changeReaderOptions());
    this.requireReviewedScope(sessionId, scopeId);
    if (isSemanticChangeName(changeName)) await this.requireDraftClaim(sessionId, scopeId, changeName);
    signal.throwIfAborted();
    if (this.store.reviewedChangeWasCreated(changeName))
      throw new AppError(409, "PROPOSAL_ALREADY_CREATED", "这个 change 已交接给 Task，请为新任务准备独立 change");
    return this.publishProposal(sessionId, {
      ...proposal,
      review: { scopeId, changeName, files: captured.files, preview: captured.preview },
    });
  }
  async readProposalChange(sessionId: string, proposalId: string): Promise<ChangeDirectory> {
    this.store.session(sessionId);
    const proposal = this.store.reviewProposal(sessionId, proposalId);
    if (!proposal?.review)
      throw new AppError(404, "PROPOSAL_NOT_FOUND", "找不到这份提案");
    const { review } = proposal;
    const safePath = (value: string) => {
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
    this.store.session(sessionId);
    const notFound = () => new AppError(404, "PROPOSAL_FILE_NOT_FOUND", "找不到这份提案的工件");
    const proposal = this.store.reviewProposal(sessionId, proposalId);
    if (!proposal?.review) throw notFound();
    const { review } = proposal;
    let normalized: string;
    try { normalized = changePathSegments(path).join("/"); }
    catch { throw notFound(); }
    if (normalized !== path) throw notFound();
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
    this.store.session(sessionId);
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
    approval?: DeliveryPolicy["approval"],
    selectedTeam?: ExecutionTeam,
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
    if (approval !== undefined && (action !== "confirm" || proposal.taskId))
      throw new AppError(400, "DELIVERY_POLICY_NOT_ALLOWED", "只可在确认创建新 Task 时选择交付策略");
    if (selectedTeam !== undefined && (action !== "confirm" || proposal.taskId))
      throw new AppError(400, "EXECUTION_TEAM_NOT_ALLOWED", "只可在确认创建新 Task 时选择执行方案");
    // A rejection only records the user's decision and hands the discussion
    // back to Main; it creates no Task and leaves the confirmed goal intact.
    if (action === "reject") {
      // Do not attach the proposal reference: apply_confirmed_change treats a
      // user message carrying the proposal id as execution approval.
      this.store.message(
        sessionId,
        "user",
        `暂不${proposal.taskId ? "修改目标" : "创建任务"}：${proposal.title}`,
        {}, {}, { isProposalRejection: true },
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
    if (proposal.taskId) {
      const { taskId, baseRevision } = proposal;
      if (!baseRevision)
        throw new AppError(409, "STALE_GOAL", "目标变更缺少有效版本，请重新确认");
      const accept = async (signal: AbortSignal) => {
        try {
          await this.selectGoalModels(taskId, signal, () => Promise.all([
            this.taskModel(taskId, "taskLead"), this.taskModel(taskId, "worker"),
          ]));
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
      const update = this.startGoalUpdate(sessionId, taskId, baseRevision, proposal, accept, proposal);
      await update.authorization;
      void update.done.catch((error) => {
        this.tellMain(
          sessionId,
          JSON.stringify({ event: "goal_update_failed", proposal, error: errorText(error), scope: this.readScope(taskId) }),
        );
      });
      return { taskId, accepted: true };
    }
    const { review } = proposal;
    if (!review)
      throw new AppError(409, "PROPOSAL_REVIEW_REQUIRED", "请在原 Main 会话确认 Explore 范围并审阅 OpenSpec 提案");
    this.requireReviewedScope(sessionId, review.scopeId);
    if (this.store.reviewedChangeWasCreated(review.changeName))
      throw new AppError(409, "PROPOSAL_ALREADY_CREATED", "这个 change 已交接给 Task");
    const confirmationKey = proposalTaskId(proposal);
    if (this.taskConfirmations.has(confirmationKey))
      throw new AppError(409, "TASK_CONFIRMATION_IN_PROGRESS", "正在为该目标准备工作区，请等待确认结果");
    const deliveryPolicy = deliveryPolicySchema.parse(approval === undefined ? undefined : { evidenceRequired: true, approval });
    const controller = new AbortController();
    const { signal } = controller;
    const done = resolveExecutionTeam(this.factory, selectedTeam).then((team) => {
      signal.throwIfAborted();
      if (this.store.session(sessionId).pendingProposal?.id !== proposalId)
        throw new AppError(409, "PROPOSAL_CHANGED", "当前目标摘要已变化，请刷新后确认");
      return this.createConfirmedTask(sessionId, proposal, review, materials, deliveryPolicy, team, signal);
    });
    this.taskConfirmations.set(confirmationKey, { sessionId, controller, done });
    try {
      return await done;
    } finally {
      this.taskConfirmations.delete(confirmationKey);
    }
  }
  private async createConfirmedTask(
    sessionId: string, proposal: Proposal, review: ProposalReview, materials: Attachment[],
    deliveryPolicy: DeliveryPolicy, team: ExecutionTeam, signal: AbortSignal,
  ) {
    // Retrying a pending proposal must target the same branch and checkout.
    const id = proposalTaskId(proposal);
    const verification = deliveryVerificationSchema.parse(proposal.verification);
    const prepared = await this.engineering.prepareWorkspace(id, signal, undefined, isSemanticChangeName(review.changeName) ? proposal.id : undefined).catch((error: unknown) => {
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
      deliveryPolicy,
      verification,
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
      // Recheck the original identities after the asynchronous workspace work.
      // Do not resolve omission a second time: public defaults may have changed.
      await resolveExecutionTeam(this.factory, team);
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
            team,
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
        ({ operation, id, after }) => {
          this.store.session(sessionId);
          return this.memory.propose(sessionId, operation, id ? this.memory.get(id) : null, after ?? null, new Date(Date.now() + 30 * 60_000).toISOString());
        }),
      tool(
        "send_message",
        "向当前 Main 会话发送一条完整公开消息；需要用户关注时选择 attention，普通沟通选择 normal",
        messageSendInput,
        (args) => {
          const message = this.store.message(
            sessionId,
            "assistant",
            args.content,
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
        z.object({ scopeId: scopeIdSchema, actionSlug: actionSlugSchema }),
        ({ scopeId, actionSlug }, signal) => this.prepareTaskPlan(sessionId, scopeId, actionSlug, signal)),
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
        "基于最新版本合并已经获用户确认的目标变更；只在语义及验证约束兼容时调用",
        goalSchema.omit({ verification: true }).extend({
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
    const result = await this.prepareActor(task ? `lead:${task.id}` : `main:${sessionId}`, async () => {
      if (kind === "file") {
        const scope = task ? this.taskLayer.scopes.get(task.id) : undefined;
        const slot = scope?.leadSlot;
        const leadActive = scope?.lead && (!scope.lead.sdk.isIdle || scope.lead.sdk.pendingMessageCount > 0);
        const active = !!scope?.control || !!leadActive || !!(scope?.leadPromise && !scope.lead) || !!(slot && this.pinned(slot));
        return fileCandidates((active && (slot?.cwd ?? scope?.leadCwd)) || task?.worktree || this.config.project, query);
      }
      if (!task) {
        const fresh = await this.factory.resources.snapshot("main");
        const slot = this.mainLayer.agents.get(sessionId);
        return skillCandidates(slot && this.pinned(slot) ? slot.resources : fresh, query);
      }
      const scope = this.taskLayer.scopes.get(task.id);
      const slot = scope?.leadSlot;
      const leadActive = scope?.lead && (!scope.lead.sdk.isIdle || scope.lead.sdk.pendingMessageCount > 0 || scope.lead.hasHeldInputs);
      const accepted = slot && !slot.failed && (scope?.control || this.pinned(slot)) ? slot.resources
        : scope?.control || leadActive || (scope?.leadPromise && !scope.lead) ? scope?.lead?.resources ?? scope?.leadResources
        : undefined;
      return skillCandidates(accepted ?? await this.taskResources(task.id, "taskLead"), query);
    });
    this.store.session(sessionId);
    return result;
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
      this.store.session(sessionId);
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
      mainSkillTools: (accepted, origin) => this.mainSkillActions.tools(sessionId, accepted, origin),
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
      if (task.status === "pending_review") return this.sendReviewMessage(task, sessionId, content, inputs, references);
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
    if (session.taskId) this.leadInputs.set(session.taskId, (this.leadInputs.get(session.taskId) ?? 0) + 1);
    const release = session.target === "main" ? this.reserveMainOperation(sessionId) : undefined;
    try { return await this.sendNormal(session, content, inputs, references); }
    finally {
      release?.();
      if (session.taskId) {
        const remaining = (this.leadInputs.get(session.taskId) ?? 1) - 1;
        if (remaining) this.leadInputs.set(session.taskId, remaining);
        else this.leadInputs.delete(session.taskId);
        this.scope(session.taskId).wake?.();
      }
    }
  }
  private async sendNormal(session: ReturnType<Store["session"]>, content: string, inputs: AttachmentInput[], references: ChatReference[]) {
    const sessionId = session.id;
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
    let titleQuestion: string | undefined;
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
      if (session.taskId && this.store.task(session.taskId).status === "pending_review") throw deliveryChanged();
      // Decide synchronously before inserting: concurrent sends cannot both be first.
      // A bound SDK file may contain earlier system-driven conversation even
      // when the UI has no user messages. Conservatively exclude it without
      // reading an unvalidated path or inspecting the SDK's private format.
      const firstMain = session.target === "main" && !this.store.session(sessionId).sdkSessionFile &&
        !this.conversations.get(sessionId)?.size && !this.store.messages(sessionId).some(m => m.role === "user");
      const skillEnd = session.target === "main" ? leadingSkillEnd(content, references) : 0;
      message = this.store.message(sessionId, "user", content, {
        taskId: session.taskId,
        attachments: files,
      }, {}, skillEnd ? { leadingSkillEnd: skillEnd } : undefined);
      if (firstMain) {
        try {
          if (!this.store.sessionNameIsManual(sessionId)) {
            titleQuestion = firstQuestion(content, skillEnd);
            const temporary = Array.from(titleQuestion || message.attachments.map(file => file.name.trim()).find(Boolean) || "")
              .slice(0, 28).join("").trim();
            if (sessionNameSchema.safeParse(temporary).success) this.store.setAutomaticSessionName(sessionId, temporary);
          }
        } catch { /* Naming must not prevent sending. */ }
      }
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
    if (session.target === "main") this.tellMain(sessionId, text, images, lease, message.id, titleQuestion);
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
  private async sendReviewMessage(task: Task, sessionId: string, content: string,
    inputs: AttachmentInput[], references: ChatReference[]) {
    const revision = this.store.currentDelivery(task.id)?.revision;
    if (!revision) throw deliveryChanged();
    const record = this.reviewRecord(task.id, revision);
    if (this.reviewIsBusy(task.id, true)) throw reviewBusy();
    this.reviewInputs.add(task.id);
    const control = this.store.deliveryControlRevision(task.id);
    let files: Awaited<ReturnType<typeof prepareAttachments>> = [];
    let lease: ActorLease | undefined;
    try {
      files = await prepareAttachments(inputs);
      lease = await this.acquireLead(task, model => {
        if (files.some(file => imageMimeTypes.includes(file.mimeType)) && !model.input.includes("image"))
          throw new AppError(400, "IMAGES_UNSUPPORTED", "当前会话模型不支持图片");
      });
      const material = references.length ? await referencePrompt(task.worktree ?? this.config.project, lease.slot.resources, content, references) : "";
      await saveAttachmentFiles(this.config.dataDir, files);
      this.reviewRecord(task.id, revision);
      if (this.store.deliveryControlRevision(task.id) !== control) throw deliveryChanged();
      const message = this.store.message(sessionId, "user", content, { taskId: task.id, attachments: files });
      const text = materialPrompt(this.config.dataDir, content, message.attachments);
      const images: ImageContent[] = files.filter(file => imageMimeTypes.includes(file.mimeType))
        .map(file => ({ type: "image", mimeType: file.mimeType, data: file.bytes.toString("base64") }));
      this.startReviewCall(task, record, sessionId, "message", material ? `${text}\n\n用户选择的参考资料：\n${material}` : text,
        message.id, lease, images, references.filter(ref => ref.kind === "skill"));
      lease = undefined;
      return { accepted: true, message };
    } catch (error) {
      await removeAttachmentFiles(this.config.dataDir, files);
      throw error;
    } finally {
      lease?.release();
      this.reviewInputs.delete(task.id);
    }
  }
  private requireReviewCall(review: ReviewCall) {
    review.controller.signal.throwIfAborted();
    if (this.reviewCalls.get(review.taskId) !== review || this.store.deliveryControlRevision(review.taskId) !== review.controlRevision)
      throw deliveryChanged();
    return this.reviewRecord(review.taskId, review.revision);
  }
  private startReviewCall(task: Task, record: DeliveryRecord, sessionId: string, kind: ReviewCall["kind"], text: string,
    userMessageId?: string, preparedLease?: ActorLease, images?: ImageContent[], skills: { id: string; name: string }[] = []) {
    const scope = this.scope(task.id);
    const controller = new AbortController();
    const review: ReviewCall = { taskId: task.id, revision: record.revision, controlRevision: this.store.deliveryControlRevision(task.id),
      controller, sessionId, kind, userMessageId };
    this.reviewCalls.set(task.id, review);
    const cancel = () => controller.abort();
    const taskSignal = scope.controller.signal;
    taskSignal.addEventListener("abort", cancel, { once: true });
    this.startConversation(sessionId, task.id, async call => {
      let lease = preparedLease;
      try {
        const check = () => { this.requireReviewCall(review); };
        check();
        const checked = await this.engineering.verifyPreparedDelivery(record.prepared, controller.signal);
        check();
        lease ??= await this.acquireLead(task);
        check();
        const actor = await this.startLead(lease.slot, task);
        call.actor = actor;
        check();
        const version = (await this.deliveryDetail(task.id, record.revision)).version;
        check();
        const event = JSON.stringify({ event: "delivery_review_request", kind, userMessageId, version,
          candidateWorktree: checked.worktree, userRequest: text });
        if (skills.length) actor.trackSkillPrompt(event, skills);
        await this.reviewTurn.run(review, () => this.runLeadTurn(scope, actor, event, { images, check }));
      } catch (error) {
        if (!controller.signal.aborted && isDeliveryDrift(error)) {
          this.requireReviewCall(review);
          this.store.invalidateDelivery(task.id, record.revision, review.controlRevision, errorText(error));
          await this.releaseCandidate(record.prepared);
        }
        if (!controller.signal.aborted) throw error;
      } finally {
        lease?.release();
        taskSignal.removeEventListener("abort", cancel);
        this.reviewCalls.delete(task.id);
        this.schedule();
      }
    });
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
  async suggestSessionName(sessionId: string, requestSignal: AbortSignal): Promise<{ name: string }> {
    const first = this.store.firstMainQuestion(sessionId);
    const user = first && firstQuestion(first.content, first.leadingSkillEnd);
    if (!user) throw new AppError(409, "SESSION_NAME_NO_QUESTION", "首条公开用户消息没有可用于生成名称的正文");

    const { controller, release } = this.startMainNaming(sessionId);
    const deadline = AbortSignal.timeout(sessionNameTimeoutMs);
    const signal = AbortSignal.any([requestSignal, this.titleAbort.signal, deadline, controller.signal]);
    const failed = (status: number) => new AppError(status, "SESSION_NAME_SUGGESTION_FAILED", "未能生成会话名称，请重试或手动命名");
    try {
      // Resolve the current configuration, not a potentially pinned Main actor.
      signal.throwIfAborted();
      const resolution = this.factory.resolveModel("main", undefined, undefined, undefined, signal);
      // Shared catalog initialization is not owned by this request. Stop waiting
      // for it on disconnect/stop; the resolver checks again before using it.
      const prepared = await Promise.race([
        resolution.catch(() => { throw failed(503); }),
        aborted(signal, resolution).then((): never => { throw signal.reason; }),
      ]);
      signal.throwIfAborted();
      const transport = (prepared.connection && this.factory.modelTransport.fetchFor(prepared.connection, { singleRequest: true }))
        ?? fetchSingleModelRequest;
      let requestKey: string | undefined;
      const fetch: typeof globalThis.fetch = (input, init) => {
        // A redirect would send a second request and could move credentials or the first question.
        const request = new Request(input, { ...init, redirect: "error" });
        requestKey = request.headers.get("x-api-key") ?? request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
        return transport(request);
      };
      const name = await generateSessionName({ prepared, model: prepared.model, fetch, signal, user, store: this.store,
        usageOwner: { sessionId, executionId: null },
      });
      signal.throwIfAborted();
      if (!name || modelDiagnostic(name, prepared.connection?.apiKey, requestKey) !== name) throw failed(502);
      return { name };
    } catch (error) {
      this.store.session(sessionId); // Deletion wins over a late naming response.
      if (requestSignal.aborted || this.titleAbort.signal.aborted) throw failed(499);
      if (deadline.aborted) throw failed(504);
      // Never pass SDK diagnostics or arbitrary upstream content to callers.
      throw failed(error instanceof AppError && error.code === "SESSION_NAME_SUGGESTION_FAILED" ? error.status : 502);
    } finally { release(); }
  }
  private nameOnMainResponse(sessionId: string, call: ConversationCall, prepared: ModelResolution, first: string): NonNullable<RunHandoff["onMainResponseHeaders"]> {
    let question: string | undefined = first;
    return ({ model, apiKey, fetch, sdkSessionId, executionId }) => {
      if (!question) return;
      const user = question;
      // Consume the opportunity synchronously, including if a manual name
      // was saved after send. A retry or continuation cannot re-open it.
      question = undefined;
      if (this.closed || call.cancelled || !this.store.hasSession(sessionId) || this.store.sessionNameIsManual(sessionId)) return;
      if (model.provider !== prepared.model.provider || model.id !== prepared.model.id ||
          model.api !== prepared.model.api || model.baseUrl !== prepared.model.baseUrl) return;
      const { controller, release } = this.startMainNaming(sessionId);
      call.naming = controller;
      const signal = AbortSignal.any([controller.signal, this.titleAbort.signal, AbortSignal.timeout(sessionNameTimeoutMs)]);
      this.trackOperation(generateSessionName({ prepared, model, apiKey, fetch, signal, user, store: this.store,
        usageOwner: { sessionId: sdkSessionId, executionId },
      }).then(title => {
        if (title && !signal.aborted) this.store.setAutomaticSessionName(sessionId, title);
      }).catch(() => {}).finally(() => { release(); call.naming = undefined; }));
    };
  }
  listMainSkillActions(sessionId: string) {
    return this.mainSkillActions.list(sessionId);
  }
  decideMainSkillAction(sessionId: string, id: string, decision: SkillActionDecision) {
    if (this.closed) throw new AppError(409, "PROJECT_STOPPING", "项目正在停止");
    const release = this.reserveMainOperation(sessionId);
    return this.trackOperation(this.mainSkillActions.decide(sessionId, id, decision).finally(release));
  }
  private resumeMainSkill(sessionId: string) {
    if (this.closed || !this.mainSkillActions.hasQueued(sessionId) || this.mainOperations.has(sessionId) ||
      this.conversations.has(sessionId) || !this.store.hasSession(sessionId) || this.store.session(sessionId).pendingQuestionId) return;
    const slot = this.mainLayer.agents.get(sessionId);
    if (slot && this.pinned(slot)) return;
    const next = this.mainSkillActions.next(sessionId)!;
    this.startConversation(sessionId, null, call => this.runMainSkill(sessionId, call, next));
  }
  private async runMainSkill(sessionId: string, call: ConversationCall, next: MainSkillContinuation) {
    const { cardId, request, authorization } = next;
    if (!this.mainSkillActions.continuation(sessionId, cardId, "queued", { status: "running" })) return;
    let lease: ActorLease | undefined;
    let materials: Awaited<ReturnType<AgentFactory["resources"]["acquireMainSkillMaterial"]>> | undefined;
    let actor: Actor | undefined;
    const canStart = () => {
      if (call.cancelled || this.closed) throw new DOMException("Main Skill continuation stopped", "AbortError");
    };
    try {
      await this.prepareActor(`delivery:${sessionId}`, async () => {
        canStart();
        lease = await this.acquireMain(sessionId);
        canStart();
        actor = await this.startMain(lease.slot, sessionId);
        call.actor = actor;
        canStart();
        materials = await this.factory.resources.acquireMainSkillMaterial(authorization, lease.slot.resources);
        canStart();
        // Inputs accepted after this continuation keep their leases but wait at
        // the dispatch gate; they cannot steer this private material into their turn.
        await actor.run(mainSkillWake, "followUp", [], { started() {}, cancelled: () => call.cancelled, mainSkill: { request, material: materials.material } });
      });
      canStart();
      this.mainSkillActions.continuation(sessionId, cardId, "running", { status: "completed" });
    } catch (error) {
      // Initializing an actor creates a running execution before any prompt.
      // Settle it even if validation or cancellation prevented dispatch.
      if (actor?.record.status === "running" && actor.sdk.isIdle)
        await actor.abort().catch(cleanup => console.warn("Main Skill actor cleanup failed", errorText(cleanup)));
      // The card, not a second model/user message, reports continuation failure.
      const code = call.cancelled || this.closed || (error instanceof Error && error.name === "AbortError") ? "SKILL_CONTINUATION_STOPPED"
        : error instanceof AppError ? error.code : "SKILL_CONTINUATION_FAILED";
      this.mainSkillActions.continuation(sessionId, cardId, "running", { status: "failed", code });
    } finally {
      materials?.release();
      lease?.release();
    }
  }
  private tellMain(
    sessionId: string,
    content: string,
    images: ImageContent[] = [],
    preparedLease?: ActorLease,
    userMessageId?: string,
    titleQuestion?: string,
  ) {
    if (this.closed || !this.store.hasSession(sessionId)) { preparedLease?.release(); return; }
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
            onMainResponseHeaders: titleQuestion && userMessageId
              ? this.nameOnMainResponse(sessionId, call, lease.slot.prepared, titleQuestion) : undefined,
          });
          await Promise.race([handoff, running]);
        });
        await running;
      } catch (error) {
        call.naming?.abort();
        throw error;
      } finally {
        // After a successful first run, a stop of any later call cannot
        // cancel this detached title. Server shutdown still can.
        call.naming = undefined;
        lease.release();
      }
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
        if (taskId) {
          this.taskLayer.scopes.get(taskId)?.wake?.();
          this.schedule();
        } else this.resumeMainSkill(sessionId);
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
    waiter.acceptedLease?.release();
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
    return !!scope?.job && !scope.stopping && !scope.workerJobs.closing && scope.lead?.record.sessionId === sessionId &&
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
        const waiter = this.questionWaiters.get(questionId);
        const lease = waiter?.acceptedLease;
        if (waiter) waiter.acceptedLease = undefined;
        this.dropQuestionWait(questionId);
        return {
          answer, lease,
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
    const reviewing = session.taskId && this.store.task(session.taskId).status === "pending_review"
      ? this.store.currentDelivery(session.taskId) : undefined;
    const reviewControl = reviewing && this.store.deliveryControlRevision(session.taskId!);
    const bound = !!session.taskId && this.store.taskExecutionTeam(session.taskId) !== undefined;
    const release = session.target === "main" ? this.reserveMainOperation(sessionId) : undefined;
    let lease: ActorLease | undefined;
    try {
      if (session.target === "main") await this.factory.resolveModel("main");
      else if (bound) lease = await this.acquireLead(this.store.task(session.taskId!));
      else await this.factory.resolveModel("taskLead");
      if (this.closed) throw new DOMException("Server is closing", "AbortError");
      if (session.taskId) {
        const current = this.store.task(session.taskId);
        this.ensureNotRemoving(current.id);
        if (current.deletedAt) throw new AppError(409, "TASK_DELETED", "Task 已在回收站，恢复后才能回答");
        if (current.status === "pausing") throw new AppError(409, "TASK_PAUSING", "任务正在暂停，请稍后回答；草稿会保留");
        if (current.status === "pending_review" || reviewing) {
          if (!reviewing || reviewControl !== this.store.deliveryControlRevision(current.id)) throw deliveryChanged();
          this.reviewRecord(current.id, reviewing.revision);
          if (this.reviewIsBusy(current.id, true)) throw reviewBusy();
          const message = this.store.answerQuestion(sessionId, input.questionId, content);
          this.startReviewCall(current, reviewing, sessionId, "answer", this.answerPrompt(message, question), undefined, lease);
          lease = undefined;
          return { accepted: true, message };
        }
      }
      const message = this.store.answerQuestion(sessionId, input.questionId, content);
      const waiter = this.questionWaiters.get(input.questionId);
      const owned = !!waiter && this.questionOwnerActive(waiter);
      if (waiter) {
        if (owned) {
          // The scheduled lead may be idle at this question. Pin its accepted
          // answer configuration until the next turn takes ownership (or stops).
          if (waiter.owner === "task-run" && lease) {
            waiter.acceptedLease = lease;
            lease = undefined;
          }
          waiter.resolve(message);
        } else this.resolveQuestionWait(input.questionId, message);
      }
      if (owned && waiter.owner === "task-run") this.scope(waiter.taskId).wake?.();
      // An active run/control consumes the stored answer after its current turn.
      // Every other owner uses the existing conversation delivery path.
      if (!owned) {
        this.deliverAnswer(sessionId, message, question, lease);
        lease = undefined;
      }
      return { accepted: true, message };
    } finally { release?.(); lease?.release(); }
  }
  private deliverAnswer(
    sessionId: string,
    answer: Message,
    question: Message | undefined,
    acceptedLease?: ActorLease,
  ) {
    const text = this.answerPrompt(answer, question),
      session = this.store.session(sessionId);
    if (session.target === "main") {
      this.tellMain(sessionId, text);
      return;
    }
    const task = this.store.task(session.taskId!);
    if (task.deletedAt || this.removals.has(task.id)) { acceptedLease?.release(); return; }
    const start = (lease: ActorLease) => {
      if (this.closed) { lease.release(); return; }
      this.startConversation(sessionId, task.id, async (call) => {
        try {
          const actor = await this.startLead(lease.slot, task);
          call.actor = actor;
          const current = this.store.task(task.id),
            stopping = call.cancelled || this.removals.has(task.id) || !!current.deletedAt;
          if (this.closed || stopping || current.status === "pausing") {
            if (stopping) await actor.abort();
            return;
          }
          await this.sendToLead(task.id, call, actor, text);
        } finally { lease.release(); }
      });
    };
    if (acceptedLease) start(acceptedLease);
    else void this.acquireLead(task).then(start).catch((error) => this.chatError(sessionId, error, task.id));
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
    if (this.closed || !this.store.hasSession(sessionId) || (error instanceof Error && error.name === "AbortError"))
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
    const review = session.taskId ? this.reviewCalls.get(session.taskId) : undefined;
    if (session.taskId && this.store.task(session.taskId).status === "pending_review" &&
        (review || this.reviewInputs.has(session.taskId) || this.decidingReviews.has(session.taskId))) {
      const record = this.store.currentDelivery(session.taskId);
      if (record) this.store.cancelDeliveryReviewRequest(session.taskId, record.revision, this.store.deliveryControlRevision(session.taskId));
      review?.controller.abort();
    }
    if (session.target === "main") this.mainSkillActions.stop(sessionId);
    const actors = new Set<Actor>();
    for (const call of this.conversations.get(sessionId) ?? []) {
      call.cancelled = true;
      call.naming?.abort();
      if (call.actor) actors.add(call.actor);
    }
    if (scope?.lead) actors.add(scope.lead);
    const release = session.target === "main" ? this.reserveMainOperation(sessionId) : undefined;
    try {
      await Promise.all([...actors].map((actor) => actor.abort()));
      this.store.event({
        sessionId,
        kind: "system",
        summary: session.target === "main"
          ? "当前 Main 执行已停止，后台 Task 不受影响"
          : "当前对话执行已停止，Task 状态保持不变",
      });
    } finally { release?.(); }
  }
  private notify(taskId: string, event: string, details: Record<string, unknown> = {}) {
    const task = this.store.task(taskId);
    if (!this.store.hasSession(task.originMainSessionId)) return;
    const origin = this.store.session(task.originMainSessionId);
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
    const current = this.requireActiveExecution(taskId);
    if (current.scope.workerJobs.closing)
      throw new AppError(409, "TASK_NOT_RUNNING", "TaskLead 调用失败，正在等待已开工的 Worker 收尾");
    return current;
  }
  private requireActiveExecution(taskId: string) {
    const task = this.store.task(taskId),
      scope = this.scope(taskId);
    this.ensureNotRemoving(taskId);
    if (task.deletedAt)
      throw new AppError(409, "TASK_DELETED", "Task 已在回收站，不能执行工作");
    if (this.closed || task.status !== "running" || scope.stopping || (scope.endDeliveryTurn && scope.leadTurn) || this.reviewTurn.getStore()?.taskId === taskId)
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
      previous.goalRevision === check.goalRevision && previous.codeSha === check.codeSha && previous.kind === check.kind &&
      previous.phase === check.phase && previous.deliveryRevision === check.deliveryRevision && previous.candidateId === check.candidateId);
    if (checks.pop()?.id !== check.id) return false;
    return checks.at(-1)?.exitCode !== 0 || checks.findLast(previous => previous.command === check.command)?.exitCode !== 0;
  }
  private rememberIntegrationBlock(taskId: string, error: IntegrationBlocked, toolError?: AppError, stage?: DeliveryStage) {
    const { task, scope } = this.requireRunning(taskId);
    const prior = scope.integrationBlock;
    const unchanged = prior?.goalRevision === task.goalRevision && prior.error.code === error.code &&
      prior.error.message === error.message && prior.error.diagnostic === error.diagnostic && prior.error.repair === error.repair;
    const block = {
      ...(unchanged ? prior : undefined), error, toolError, sourceSha: task.commitSha, goalRevision: task.goalRevision,
      stage: unchanged ? prior.stage ?? stage : stage, retry: undefined,
    };
    scope.integrationBlock = block;
    return block;
  }
  private preparationBlocked({ error, toolError, plan, stage, goalRevision }: NonNullable<Scope["integrationBlock"]>, combined = false) {
    if (toolError && !combined) throw toolError;
    return { blocked: true, code: error.code, reason: error.message, stage, goalRevision, ...error.details,
      nextStep: plan ?? error.nextStep, diagnostic: error.diagnostic };
  }
  private requireDeliveryIdle(taskId: string, scope: Scope) {
    const session = this.store.sessions().find(item => item.target === "task" && item.taskId === taskId);
    if (scope.mainWait && !scope.mainWait.rechecking) throw notReady("任务正在等待 Main 决定");
    if (session && (session.pendingQuestionId || this.questionWaiterFor(session.id))) throw notReady("当前会话的问题或答案尚未处理");
    if (this.leadInputs.has(taskId) || scope.lead?.sdk.pendingMessageCount || scope.lead?.hasHeldInputs ||
        session && (this.conversations.get(session.id)?.size ?? 0) > (this.scheduledLead.getStore()?.taskId === taskId ? 0 : 1))
      throw notReady("当前会话还有在途输入");
    if (this.closed || this.mutations.has(taskId) || scope.stopping) throw deliveryChanged();
  }
  private releaseCandidate(prepared: PreparedDelivery) {
    const key = prepared.locator;
    const active = this.candidateCleanup.get(key);
    if (active) return active;
    const cleanup = (async () => {
      try {
        const preview = this.previews.get(prepared.taskId);
        const registered = preview?.deliveryRevision && this.store.deliveryRecord(prepared.taskId, preview.deliveryRevision);
        if (preview?.phase === "candidate" && registered && registered.prepared.locator === key)
          await this.previews.stop(prepared.taskId, preview.instanceId);
        await this.engineering.releasePreparedDelivery(prepared, AbortSignal.timeout(15_000));
      } catch (error) {
        this.store.event({ taskId: prepared.taskId, kind: "error", summary: "候选工作区保留，清理未完成",
          data: { error: errorText(error) } });
      }
    })().finally(() => { this.candidateCleanup.delete(key); });
    this.candidateCleanup.set(key, cleanup);
    return cleanup;
  }
  private async deliveryContext(taskId: string, record: VerificationRecord, phase: DeliveryEvidenceTarget["phase"],
    control: number, signal: AbortSignal, admit: () => unknown): Promise<DeliveryVerificationContext<DeliveryEvidenceTarget>> {
    const target = deliveryTarget(record, phase);
    const local = () => {
      signal.throwIfAborted();
      admit();
      const current = this.store.currentVerification(taskId);
      if (this.store.deliveryControlRevision(taskId) !== control || current?.revision !== record.revision ||
          current.candidateId !== record.candidateId || current.prepared?.locator !== record.prepared?.locator) throw deliveryChanged();
      return this.store.task(taskId);
    };
    const open = async () => {
      const task = local();
      const result = phase === "candidate" && record.prepared ? await this.engineering.verifyPreparedDelivery(record.prepared, signal)
        : await this.delivery.integratedWorkspace(task, record, signal);
      local();
      return result;
    };
    const { worktree } = await open();
    return { scope: target, cwd: worktree, signal, actor: this.scope(taskId).lead?.record,
      guard: async () => { if ((await open()).worktree !== worktree) throw deliveryChanged(); } };
  }
  private withVerification<T>(taskId: string, signal: AbortSignal | undefined,
    action: (ctx: DeliveryVerificationContext<DeliveryEvidenceTarget>, control: number, record: VerificationRecord) => Promise<T>,
    phase?: DeliveryEvidenceTarget["phase"]) {
    this.requireVerification(taskId, this.reviewTurn.getStore());
    const scope = this.scope(taskId);
    return scope.workerJobs.exclusive(() => this.withVerificationLocked(taskId, signal, action, phase));
  }
  private requireVerification(taskId: string, review: ReviewCall | undefined) {
    if (!review) return this.requireRunning(taskId);
    if (review.taskId !== taskId) throw deliveryChanged();
    return this.requireReviewCall(review);
  }
  private async withVerificationLocked<T>(taskId: string, signal: AbortSignal | undefined,
    action: (ctx: DeliveryVerificationContext<DeliveryEvidenceTarget>, control: number, record: VerificationRecord) => Promise<T>,
    phase?: DeliveryEvidenceTarget["phase"]) {
    const review = this.reviewTurn.getStore();
    const scope = this.scope(taskId);
    const admit = () => this.requireVerification(taskId, review);
    admit();
    const control = this.store.deliveryControlRevision(taskId);
    const combined = AbortSignal.any([scope.controller.signal, ...(review ? [review.controller.signal] : []), ...(signal ? [signal] : [])]);
    const record = this.store.currentVerification(taskId);
    if (!record) throw notReady("请先准备交付候选");
    if (!record.version?.synchronization && (record.applicationIntent?.state === "pending" || record.version?.application))
      throw notReady("请先核对应用并完成同步");
    const actual = record.version?.synchronization ? "integrated" : "candidate";
    if (phase && phase !== actual) throw notReady("指定检查阶段与实际工作区不一致");
    try {
      const ctx = await this.deliveryContext(taskId, record, actual, control, combined, admit);
      return await action(ctx, control, record);
    } catch (error) {
      if (record.prepared && !combined.aborted && actual === "candidate" && isDeliveryDrift(error)) {
        admit();
        this.store.invalidateDelivery(taskId, record.revision, control, errorText(error));
        await this.releaseCandidate(record.prepared);
      }
      throw error;
    }
  }
  private prepareDelivery(taskId: string, message: string, signal?: AbortSignal) {
    const { scope } = this.requireRunning(taskId);
    return scope.workerJobs.exclusive(() => this.prepareDeliveryLocked(taskId, message, signal));
  }
  private async prepareDeliveryLocked(taskId: string, message: string, signal?: AbortSignal, expectedSource?: string) {
    const { scope } = this.requireRunning(taskId);
    const taskSignal = scope.controller.signal;
    const combined = AbortSignal.any([taskSignal, ...(signal ? [signal] : [])]);
    combined.throwIfAborted();
    const control = this.store.deliveryControlRevision(taskId);
    this.requireDeliveryIdle(taskId, scope);
    const block = scope.integrationBlock;
    if (block && !block.retry) return this.preparationBlocked(block, expectedSource !== undefined);
    const previous = this.store.currentVerification(taskId);
    if (previous?.legacy || await this.inspectUnversionedDelivery(taskId, combined))
      throw notReady("旧版已合入成果只允许同步及正式复验，不得重新准备或合并");
    if (previous?.version && !previous.version.synchronization) throw notReady("此交付已提交，先等待或处理当前结果");
    if (previous?.version?.synchronization && this.store.task(taskId).commitSha === previous.version.candidateSha)
      throw notReady("未发现已通过来源验证的成果变更，请复验当前合入版本");
    combined.throwIfAborted();
    // This permits one preparation attempt, never submission or application.
    if (block) block.retry = undefined;
    let prepared: PreparedDelivery | undefined;
    let cwd: string;
    try {
      prepared = expectedSource === undefined ? await this.engineering.prepareDelivery(taskId, combined, message)
        : await this.engineering.prepareDelivery(taskId, combined, message, expectedSource);
      ({ worktree: cwd } = await this.engineering.verifyPreparedDelivery(prepared, combined));
    } catch (error) {
      if (prepared) await this.releaseCandidate(prepared);
      taskSignal.throwIfAborted();
      // Preserve the existing actionable plan errors returned by the tool.
      const planError = error instanceof AppError && ["PLAN_NOT_READY", "TODOS_UNFINISHED"].includes(error.code) ? error : undefined;
      const blocked = this.rememberIntegrationBlock(taskId, deliveryBlock(error, "准备交付候选"), planError,
        planError ? "plan" : "prepare");
      return this.preparationBlocked(blocked, expectedSource !== undefined);
    }
    let saved: ReturnType<Store["savePreparedDelivery"]>;
    try {
      combined.throwIfAborted();
      this.requireDeliveryIdle(taskId, scope);
      saved = this.store.savePreparedDelivery(prepared, control);
    } catch (error) {
      await this.releaseCandidate(prepared);
      throw error;
    }
    if (previous?.prepared) await this.releaseCandidate(previous.prepared);
    scope.integrationBlock = undefined;
    if (scope.mainWait?.rechecking) scope.mainWait = undefined;
    return { revision: saved.revision, candidateId: saved.candidateId, phase: "candidate" as const, worktree: cwd,
      codeSha: prepared.integration.candidate.mergeSha };
  }
  private async freezeEvidence(ctx: DeliveryVerificationContext<DeliveryEvidenceTarget>, control: number,
    record: VerificationRecord, evidence: DeliveryEvidenceInput[], submission?: SubmitDeliveryInput) {
    const { scope: target, signal } = ctx;
    const { taskId, deliveryRevision: revision } = target;
    const previous = this.store.deliveryList(taskId).versions.find(item => item.revision < revision);
    const source = record.prepared && { taskId, goalRevision: target.goalRevision, codeSha: record.prepared.integration.verifiedSha,
      phase: "source" as const, candidateId: null, deliveryRevision: null };
    const batch = await this.delivery.files.freeze(target, evidence, { signal, sourceSha: submission ? source?.codeSha : undefined,
      before: previous ? this.store.deliveryVersion(taskId, previous.revision) : source });
    try {
      const observation = this.store.deliveryObservation(taskId, revision, target.phase);
      const publish = () => {
        const scope = this.scope(taskId);
        this.requireDeliveryIdle(taskId, scope);
        const version = this.store.submitDelivery(taskId, revision, control, { ...submission!, evidence: batch.evidence, provenance: batch.provenance }, observation);
        scope.endDeliveryTurn = true;
        scope.mainWait = undefined;
        scope.integrationBlock = undefined;
        scope.wake?.();
        return version;
      };
      if (submission) return await this.delivery.verifier.withPassed(ctx, this.store.task(taskId).verification, () => {
        const snapshot = this.delivery.snapshot(target);
        return { ...snapshot, evidence: batch.evidence, provenance: batch.provenance };
      }, publish);
      await ctx.guard();
      signal.throwIfAborted();
      return this.store.appendDeliveryEvidence(taskId, revision, control, batch, target.phase);
    } catch (error) {
      await batch.discard();
      throw error;
    }
  }
  private async requestChangesFromChat(taskId: string, userMessageId: string) {
    const review = this.reviewTurn.getStore();
    if (!review || review.taskId !== taskId || review.kind !== "message" || review.userMessageId !== userMessageId)
      throw deliveryChanged("只有本次验收调用中真实的用户消息可以交回退改");
    const record = this.requireReviewCall(review);
    const message = this.store.messages(review.sessionId).find(item => item.id === userMessageId && item.role === "user" && !item.replyToQuestionId);
    if (!message?.content.trim() || message.taskId !== taskId) throw deliveryChanged("找不到本次验收的用户反馈");
    const scope = this.scope(taskId);
    return scope.workerJobs.exclusive(async () => {
      this.requireReviewCall(review);
      if (this.store.session(review.sessionId).pendingQuestionId) throw reviewBusy();
      this.store.decideDelivery(taskId, record.revision, review.controlRevision, {
        decision: "request_changes", source: "task_chat", feedback: message.content,
      });
      scope.endDeliveryTurn = true;
      scope.deliveryContinuation = { revision: record.revision, event: "delivery_changes_requested", feedback: message.content };
      await this.releaseCandidate(record.prepared);
      return { revision: record.revision, phase: "changes_requested" };
    });
  }
  private leadTools(
    sessionId: string,
    taskId: string,
    control?: GoalControl,
  ) {
    // New work can justify a follow-up turn. Keep the handoff until delivery
    // actually advances so a subsequent idle turn can still settle.
    const checkWork = async <T extends { check: Check }>(action: () => Promise<T>) => {
      const scope = this.scope(taskId), wait = scope.mainWait;
      const result = await action();
      if (wait?.rechecking && scope.mainWait === wait && this.addsPassingEvidence(result.check))
        wait.advanced = true;
      return result;
    };
    const gateResult = (error: unknown) => {
      if (error instanceof WorkersActive) {
        const call = this.scheduledLead.getStore();
        if (call?.taskId === taskId) call.waitingForWorkers = true;
        return { ok: false, code: error.code, blockedBy: error.blockedBy, action: "wait_for_events" };
      }
      if (error instanceof IntegrationBlocked && error.code !== "TODOS_UNFINISHED")
        return { blocked: true, code: error.code, reason: error.message, ...error.details, nextStep: error.nextStep, diagnostic: error.diagnostic };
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
          const review = this.reviewTurn.getStore();
          if (review) this.requireReviewCall(review);
          else this.requireWork(taskId, control);
          if (!control && !review && args.waitForDecision !== false && this.isScheduledLead(taskId, sessionId)) {
            const request = args.message;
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
          const review = this.reviewTurn.getStore();
          if (review) this.requireReviewCall(review);
          else this.requireWork(taskId, control);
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
        "普通进展只传 summary。首次实施用一次调用提交 executionStrategy、goalRevision、公开理由 summary 和 firstAction（name 及原工具参数 args）。Single 直接实施，Multi 使用 delegate_worker。禁止并列或重复发出首动作。",
        z.strictObject({
          summary: z.string().trim().min(1).max(1000),
          executionStrategy: executionStrategySchema.nullish(),
          goalRevision: z.number().int().positive().nullish(),
          firstAction: z.strictObject({
            name: z.enum(["write", "edit", "bash", "powershell", "delegate_worker"]),
            args: z.record(z.string(), z.unknown()).describe("与原工具调用相同的参数对象"),
          }).nullish(),
        }),
        async (args, signal, ctx) => {
          const { scope, task } = this.requireWork(taskId, control);
          const first = args.firstAction;
          if (args.executionStrategy != null || args.goalRevision != null || first != null) {
            if (!args.executionStrategy || args.goalRevision == null || !first ||
                (first.name === "delegate_worker") !== (args.executionStrategy === "multi"))
              throw new AppError(400, "INVALID_STRATEGY", "需要执行策略、目标版本和匹配的首个动作");
            if (control || scope.control || !scope.lead || this.scheduledLead.getStore()?.taskId !== taskId ||
                !this.isScheduledLead(taskId, sessionId) || args.goalRevision !== task.goalRevision)
              throw new AppError(409, "STALE_GOAL", "仅可为当前后台实施目标声明策略");
            const strategyReason = modelDiagnostic(args.summary, ...this.factory.modelSettingsStore.savedKeysForExport());
            const lead = scope.lead.record;
            const decision = { executionStrategy: args.executionStrategy, strategyReason, goalRevision: args.goalRevision };
            this.store.recordStrategy(taskId, lead, decision);
            const started = this.store.strategyAction(taskId, task.goalRevision);
            if (started || this.store.latestWorkItemAdmission(taskId, task.goalRevision) !== null)
              return { recorded: true, executionStrategy: args.executionStrategy, alreadyStarted: true,
                action: started?.action ?? "delegate_worker" };
            // Execute through Pi so argument validation, extensions, cancellation,
            // and Worker admission all follow the original tool's contract.
            const outcome = await ctx.executeTool(first.name, first.args, { signal });
            const output = outcome.result.content.map(part => part.type === "text" ? part.text : "").join("\n");
            if (outcome.isError) throw new AppError(409, "FIRST_ACTION_FAILED", output || "首个动作失败");
            // Wait for the actual admission receipt. A rejected delegation can
            // be corrected without replaying an already registered assignment.
            if (args.executionStrategy === "multi")
              this.store.beginStrategyAction(taskId, lead, decision, first.name, true);
            return { recorded: true, executionStrategy: args.executionStrategy, action: first.name, output };
          }
          if (!control && scope.integrationBlock && !scope.integrationBlock.retry) scope.integrationBlock.plan = args.summary;
          this.store.patchTask(taskId, { phase: args.summary });
          return { recorded: true };
        },
      ),
    ];
    if (control) return planningTools;
    return [
      ...planningTools,
      {
        ...tool(
          "delegate_worker",
          "单项只传 name、objective、assignment、thinkingLevel 和可选 skillIds。若有 id、dependencies、ownedPaths、acceptanceCriteria 或 expectedArtifacts，即使一项也须放入 workItems，顶层只传 workItems。可引用同目标已受理的结构化分工，就绪项按受理顺序占槽。回执含分工 ID 和目标版本，结算见 read_scope。",
          delegationInput,
          (params, signal) => {
            const review = this.reviewTurn.getStore();
            const args = prepareDelegation(params);
            return review ? this.delegateReview(review, taskId, args, signal) : this.delegate(taskId, args, signal);
          },
        ),
        prepareArguments: prepareDelegation,
      },
      tool(
        "cancel_work_item",
        "请求撤销当前目标的单个分工。使用 delegate_worker 或 read_scope 提供的分工 ID 与目标版本，并从 read_scope 确认结算后再安排接手。",
        z.strictObject({ assignmentId: z.string().trim().min(1), goalRevision: z.number().int().min(1) }),
        ({ assignmentId, goalRevision }) => {
          const { task, scope } = this.requireRunning(taskId);
          return scope.workerJobs.cancel(task, this.store, assignmentId, goalRevision);
        },
      ),
      {
        ...tool("run_delivery", "后台交付按当前阶段执行。首次核对计划、验证来源和隔离候选。checks 是过程记录，submissionRefs 提供当前阶段可选的提交引用。获授权且同步后再次调用可独立复验正式版本。Web 提供预览命令和可选的浏览器断言。遇到阻塞后查看回执，用单步工具续办。",
          deliveryInput, (args, signal) => this.runDelivery(taskId, sessionId, args, signal).catch(gateResult)),
        prepareArguments: (params: unknown) => deliveryInput.parse(params),
      },
      tool("run_check", "正式验证当前阶段。来源检查自动提交快照；候选和合入后固定版本。outputs 只能列出本次命令写入 PIDONE_DELIVERY_OUTPUT_DIR 的相对路径（仅候选及合入后）", commandInput,
        (args, signal) => checkWork(async () => {
          const review = this.reviewTurn.getStore();
          const record = this.store.currentVerification(taskId);
          if (args.phase === "source" || !record && !args.phase && !review) {
            if (args.outputs?.length || review) throw notReady("此操作不能执行来源检查或登记来源命令输出");
            return { check: await this.runCheck(taskId, args.name, args.command, signal), materialIds: [] as string[] };
          }
          return this.withVerification(taskId, signal, (ctx, control) => this.runVersionCheck(ctx, control, args), args.phase);
        }).then(({ check: { id, phase, exitCode, output }, materialIds }) => ({ id, phase, exitCode, output, materialIds })).catch(gateResult)),
      tool("prepare_delivery", "准备并登记真实隔离候选，不写目标分支。若在正式复验后修改成果，先用 run_check phase:source 重新检查。",
        z.strictObject({ message: z.string().superRefine((message, context) => {
          const problem = mergeCommitMessageProblem(message);
          if (problem) context.addIssue({ code: "custom", message: problem });
        }) }),
        ({ message }, signal) => this.prepareDelivery(taskId, message, signal).catch(gateResult)),
      tool("register_delivery_material", "登记当前候选或正式合入提交中的真实 tracked 文件；路径必须是仓库相对路径。命令输出用 run_check.outputs。",
        z.strictObject({ path: z.string().min(1).max(1000) }), ({ path }, signal) => this.withVerification(taskId, signal, async (ctx, control, record) => {
          const checked = ctx.scope.phase === "candidate" && record.prepared ? await this.engineering.verifyPreparedDelivery(record.prepared, ctx.signal)
            : await this.delivery.integratedWorkspace(this.store.task(taskId), record, ctx.signal);
          const material = await this.delivery.files.registerTracked(ctx.scope, checked.project, path, ctx.signal);
          try {
            await ctx.guard();
            ctx.signal.throwIfAborted();
            this.store.registerDeliveryMaterial(material.record, control);
            return { materialId: material.record.id, phase: ctx.scope.phase };
          } catch (error) {
            await material.discard().catch(() => {});
            throw error;
          }
        }).catch(gateResult)),
      tool("submit_delivery", "首次提交须提供 summary、usage、limitations、unverified 和本候选 evidence。可用 submissionRefs 中的引用，逐项附 title 和 description。source 测试不能作为候选证据。待审补证或正式合入后只传 evidence 追加，不能批准。",
        submitOrAppendDeliveryInput, (args, signal) => this.withVerification(taskId, signal, async (ctx, control, record) => {
          const review = this.reviewTurn.getStore();
          const submission = record.version ? undefined : submitDeliveryInputSchema.parse(args);
          if (!submission && Object.keys(args).length !== 1) throw notReady("此版本只能追加证据");
          if (ctx.scope.phase === "candidate" && record.version && !review) throw notReady("仅当前用户验收请求可追加候选证据");
          const version = await this.freezeEvidence(ctx, control, record, args.evidence, submission);
          return { revision: version.revision, phase: version.phase, evidenceCount: version.evidenceCount };
        }).catch(gateResult)),
      tool("task_chat_feedback", "仅当前用户消息明确要求修改已确认范围内实现时，引用本次 userMessageId 交回原文。仅询问、通用问题回答或要求合并不得使用。",
        z.strictObject({ userMessageId: z.string().min(1).max(128) }), ({ userMessageId }) => this.requestChangesFromChat(taskId, userMessageId)),
      tool("start_preview", "在当前隔离候选或已同步正式版本启动真实前台服务，使用 PORT/HOST", z.strictObject({ command: z.string().min(1).max(4000) }),
        ({ command }, signal) => this.withVerification(taskId, signal, async ctx => {
          return this.startVersionPreview(ctx, command);
        }).catch(gateResult)),
      tool("inspect_preview", "读取当前版本受管页面中的真实文本和控件", z.strictObject({}),
        (_args, signal) => this.withVerification(taskId, signal, async ctx => {
          const preview = this.previews.get(taskId);
          if (!preview?.ready || !matchesDeliveryScope(ctx.scope, preview)) throw notReady("当前阶段没有运行实例");
          const verification = this.inPreviewWorkspace(ctx, preview.workspace);
          await verification.guard();
          const found = await this.previews.inspect(taskId, ctx.signal, preview.instanceId);
          await verification.guard();
          return found;
        }).catch(gateResult)),
      {
        ...tool("browser_check", "在当前阶段实际受管运行实例中执行交互及断言", browserCheckInput,
          (args, signal) => checkWork(() => this.withVerification(taskId, signal, async (ctx, control) =>
            ({ check: await this.runVersionBrowserCheck(ctx, control, args) })))
            .then(({ check: { id, instanceId, phase, exitCode, output } }) => ({ id, instanceId, phase, exitCode, output })).catch(gateResult)),
        prepareArguments: (params: unknown) => browserCheckInput.parse(params),
      },
      tool("finish_task", "仅以正式合入后最新独立验证完成当前交付；不准备、不授权、不合并",
        z.strictObject({ summary: z.string().trim().min(1).max(8000) }), ({ summary }) => this.finish(taskId, summary).catch(gateResult)),
    ];
  }
  private acquireLead(task: Task, validate?: (model: ModelResolution["model"]) => void) {
    return this.prepareActor(`lead:${task.id}`, async () => {
      const scope = this.scope(task.id);
      let slot = scope.leadSlot;
      const cwd = task.worktree ?? this.config.project;
      const model = () => this.taskModel(task.id, "taskLead");
      const resources = () => this.taskResources(task.id, "taskLead");
      if (scope.lead && slot?.actor !== scope.lead) {
        slot = {
          prepared: scope.lead.preparedModel ?? scope.leadPrepared ?? await model(),
          resources: scope.lead.resources ?? scope.leadResources ?? await resources(),
          cwd: scope.leadCwd ?? cwd,
          users: 0, actor: scope.lead, promise: Promise.resolve(scope.lead), control: scope.control,
        };
      } else if (!slot && scope.leadPromise) {
        slot = {
          prepared: scope.leadPrepared ?? await model(),
          resources: scope.leadResources ?? await resources(), cwd: scope.leadCwd ?? cwd, users: 0, promise: scope.leadPromise, control: scope.control,
        };
        const pending = slot;
        void scope.leadPromise.then((actor) => { pending.actor = actor; }, () => { pending.failed = true; });
      }
      if (slot && !slot.failed && (scope.control || this.pinned(slot))) validate?.(slot.prepared.model);
      else {
        const prepared = await model();
        validate?.(prepared.model);
        const fresh = await resources();
        if (!slot || slot.failed || prepared.key !== slot.prepared.key || prepared.profile.harness !== slot.prepared.profile.harness ||
            !!slot.control || slot.cwd !== cwd || fresh.key !== slot.resources.key) {
          slot?.actor?.dispose(); scope.lead = undefined;
          slot = { prepared, resources: fresh, cwd, users: 0 };
        }
      }
      scope.leadSlot = slot;
      const selected = slot;
      return this.lease(selected, () => { if (scope.leadSlot === selected) scope.leadSlot = undefined; });
    });
  }
  private async startStrategyAction(taskId: string, sessionId: string, action: string, signal?: AbortSignal, file?: string) {
    const { task, scope } = this.requireRunning(taskId);
    if (file && task.changeRoot && file.startsWith(task.changeRoot + sep))
      throw new AppError(400, "INVALID_STRATEGY", "规划工件修订应在实施前完成，不作为首个实施动作");
    const decision = this.store.strategy(taskId, task.goalRevision);
    if (!decision || this.store.strategyAction(taskId, task.goalRevision))
      throw new AppError(409, "STRATEGY_CONFLICT", "当前目标无法再次启动首个动作");
    const lead = scope.lead;
    const run = scope.controller.signal;
    const check = () => {
      signal?.throwIfAborted();
      run.throwIfAborted();
      if (!lead || scope.lead !== lead || scope.controller.signal !== run || scope.control ||
          this.scheduledLead.getStore()?.taskId !== taskId || !this.isScheduledLead(taskId, sessionId) ||
          this.requireRunning(taskId).task.goalRevision !== task.goalRevision)
        throw new AppError(409, "STALE_GOAL", "实施动作不属于当前后台目标");
      return lead.record;
    };
    check();
    if ((action === "delegate_worker") !== (decision.executionStrategy === "multi"))
      throw new AppError(409, "STRATEGY_CONFLICT", "当前策略与首个动作不符");
    if (action === "delegate_worker") return;
    await this.engineering.requirePlan(task, signal ? AbortSignal.any([run, signal]) : run);
    this.store.beginStrategyAction(taskId, check(), decision, action, true);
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
      startStrategyAction: (name, signal, file) => this.startStrategyAction(task.id, session.id, name, signal, file),
      endWorkerWaitTurn: () => {
        if (scope.endDeliveryTurn) { scope.endDeliveryTurn = false; return true; }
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
      const existing = this.taskLayer.scopes.get(task.id);
      if (this.removals.has(task.id) || task.status !== "queued" &&
          (task.status !== "running" || !existing?.deliveryContinuation)) continue;
      const scope = this.scope(task.id);
      const session = this.store.sessions().find(item => item.taskId === task.id);
      if (scope.job || this.reviewCalls.has(task.id) || this.decidingReviews.has(task.id) ||
          session && this.conversations.has(session.id)) continue;
      const controller = new AbortController();
      scope.controller = controller;
      if (scope.workerJobs.closing) scope.workerJobs = new WorkerPool(this.workerSlots);
      scope.stopping = false;
      scope.workerContinuation = 0;
      scope.endDeliveryTurn = false;
      // Install the job before runTask publishes any state or accepts a stop.
      scope.job = Promise.resolve().then(() => {
        if (!controller.signal.aborted) return this.runTask(task.id);
      }).finally(() => {
        scope.job = undefined;
        this.schedule();
      });
    }
  }
  private async advanceDelivery(taskId: string, signal: AbortSignal) {
    const { scope } = this.requireRunning(taskId);
    const first = this.store.currentDelivery(taskId);
    if (!first?.version || first.version.decision?.kind !== "approved" || first.version.synchronization) return;
    const { prepared, revision } = first;
    return scope.workerJobs.exclusive(async () => {
      this.requireDeliveryIdle(taskId, scope);
      const control = this.store.deliveryControlRevision(taskId);
      const assertCurrent = () => {
        signal.throwIfAborted();
        const task = this.requireRunning(taskId).task;
        this.requireDeliveryIdle(taskId, scope);
        const record = this.store.currentDelivery(taskId);
        if (this.store.deliveryControlRevision(taskId) !== control || record?.revision !== revision ||
            record.candidateId !== first.candidateId || record.prepared.locator !== prepared.locator ||
            record.prepared.integration.goalRevision !== task.goalRevision || record.version?.decision?.kind !== "approved" ||
            record.version.decision.source !== (task.deliveryPolicy?.approval === "human" ? "workbench" : "policy")) throw deliveryChanged();
        return record;
      };
      try {
        let record = assertCurrent();
        if (record.applicationIntent?.state === "pending") {
          const intent = record.applicationIntent;
          const observed = await this.engineering.inspectPreparedApplication(prepared, signal, "pending");
          assertCurrent();
          if (observed.status === "unknown") {
            this.store.recordDeliveryBlocked(taskId, revision, control, observed.diagnostic, true);
            throw new IntegrationBlocked("INTEGRATION_UNCONFIRMED", observed.diagnostic, "先核对实际目标分支及未决应用记录");
          }
          if (observed.status === "applied") this.store.recordDeliveryApplied(taskId, revision, control, intent.id, observed.mergeSha);
          else this.store.recordDeliveryNotApplied(taskId, revision, control, intent.id);
          record = assertCurrent();
        }
        if (record.version?.application?.status !== "applied") {
          const target = deliveryTarget(record, "candidate");
          const ctx = await this.deliveryContext(taskId, record, "candidate", control, signal, assertCurrent);
          const read = () => this.delivery.snapshot(target);
          const observation = this.store.deliveryObservation(taskId, revision);
          const intent = await this.delivery.verifier.withPassed(ctx, this.store.task(taskId).verification, read,
            () => this.store.beginDeliveryApplication(taskId, revision, control, observation));
          const authorize = () => {
            assertCurrent();
            return this.store.requireDeliveryApplication(taskId, revision, control, intent.id);
          };
          const applied = await this.engineering.applyPreparedDelivery(prepared, signal, {
            assertCanWrite: authorize,
            beforeApply: async () => {
              const proof = await this.delivery.verifier.requirePassed(ctx, this.store.task(taskId).verification, read);
              authorize();
              if (proof.kind === "web") await this.previews.stop(taskId, proof.instanceId);
              authorize();
            },
          });
          assertCurrent();
          if (applied.status === "unknown") {
            this.store.recordDeliveryBlocked(taskId, revision, control, applied.diagnostic, true);
            throw new IntegrationBlocked("INTEGRATION_UNCONFIRMED", applied.diagnostic, "先核对实际目标分支及未决应用记录");
          }
          if (applied.status === "not_applied") {
            this.store.recordDeliveryNotApplied(taskId, revision, control, intent.id);
            throw applied.problem ?? new IntegrationBlocked("INTEGRATION_APPLY_BLOCKED", "已核实目标分支未应用", "核对实际整合阻塞后继续");
          }
          this.store.recordDeliveryApplied(taskId, revision, control, intent.id, applied.mergeSha);
          record = assertCurrent();
        }
        const application = record.version?.application;
        if (application?.status !== "applied") throw notReady("尚未核实实际应用");
        const paths = await this.engineering.syncPreparedDelivery(prepared, signal, () => {
          const current = assertCurrent();
          const fact = current.version?.application;
          if (fact?.status !== "applied" || fact.mergeSha !== application.mergeSha) throw deliveryChanged();
          return current.prepared;
        });
        assertCurrent();
        this.store.recordDeliverySynchronized(taskId, revision, control, application.mergeSha, paths);
        scope.integrationBlock = undefined;
        scope.mainWait = undefined;
        return { event: "delivery_synchronized", revision };
      } catch (error) {
        const current = assertCurrent();
        const pending = current.applicationIntent?.state === "pending";
        const applied = current.version?.application?.status === "applied";
        if (!pending && !applied && isDeliveryDrift(error)) {
          this.store.invalidateDelivery(taskId, revision, control, errorText(error));
          await this.releaseCandidate(prepared);
          return { event: "delivery_invalidated", revision, reason: errorText(error) };
        }
        if (current.version?.phase !== "blocked")
          this.store.recordDeliveryBlocked(taskId, revision, control, errorText(error), pending);
        if (!pending && !applied && error instanceof AppError &&
            ["DELIVERY_NOT_READY", "DELIVERY_EVIDENCE_UNAVAILABLE"].includes(error.code))
          return { event: "delivery_candidate_recheck_required", revision, reason: error.message };
        throw error;
      }
    });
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
    while (scope.leadTurn || this.conversations.has(sessionId) || this.leadInputs.has(scope.taskId)) await this.waitForTaskChange(scope, signal);
    signal.throwIfAborted();
  }
  private async runScheduledLead(scope: Scope, actor: Actor, prompt: string | (() => string | undefined), signal: AbortSignal, images?: ImageContent[], accepted?: () => void) {
    const sessionId = actor.record.sessionId;
    do {
      await this.waitForLeadConversation(scope, sessionId, signal);
      if (!actor.sdk.isIdle) await actor.sdk.waitForIdle();
    } while (scope.leadTurn || this.conversations.has(sessionId) || this.leadInputs.has(scope.taskId) || !actor.sdk.isIdle);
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
    let failedLead: Task | undefined;
    let answerLease: ActorLease | undefined;
    try {
      this.ensureNotRemoving(taskId);
      const deliveryStart = scope.deliveryContinuation;
      const explicitResume = scope.explicitResume;
      scope.deliveryContinuation = undefined;
      scope.explicitResume = undefined;
      if (this.store.task(taskId).status === "queued") {
        const phase = this.store.currentVerification(taskId)?.version?.phase;
        this.store.patchTask(taskId, {
          status: "running", phase: phase === "verifying" ? "已合并并同步，等待正式复验" : "正在准备工程工作区", pauseReason: null,
        });
      }
      let task = this.requireRunning(taskId).task;
      const legacyRecovery = await this.recoverLegacyDelivery(taskId, signal, explicitResume === true);
      task = this.requireRunning(taskId).task;
      if (!task.worktree || !task.changeRoot)
        task = await this.engineering.prepare(task, scope.controller.signal);
      scope.controller.signal.throwIfAborted();
      scope.endDeliveryTurn = false;
      if (scope.lead) {
        await scope.lead.abort();
        scope.lead.dispose();
        scope.lead = undefined;
      }
      scope.leadSlot = undefined;
      scope.leadResources = undefined;
      const resumeDelivery = this.deliveryCheckCursor(taskId) ? await this.advanceDelivery(taskId, signal) : undefined;
      task = this.store.task(taskId);
      const historical = !this.store.currentDelivery(taskId) ? this.store.deliveryList(taskId).versions[0] : undefined;
      const decision = historical?.phase === "changes_requested" ? this.store.deliveryVersion(taskId, historical.revision).decision : undefined;
      const restartFeedback = decision?.kind === "changes_requested" ? { revision: historical!.revision, event: "delivery_changes_requested", feedback: decision.feedback } : undefined;
      const deliveryEvent = legacyRecovery ?? resumeDelivery ?? deliveryStart ?? restartFeedback;
      const handoff = scope.mainWait;
      const mainDecision = handoff?.rechecking ? { request: [...handoff.requests].join("\n"), decision: handoff.decision } : undefined;
      const initialScope = await this.scopeWithTodos(taskId, scope.controller.signal);
      if (!deliveryEvent && !this.store.currentDelivery(taskId)?.version) this.store.patchTask(taskId, { phase: task.implementationStarted === false
        ? initialScope.todos.length ? "计划就绪，等待实施" : "制定计划中"
        : "TaskLead 正在组织交付" });
      let input: string | undefined;
      let cursor: { actor: Actor; seq: number } | undefined;
      let continuation = false;
      let attemptedEvidence = resumeDelivery?.event === "delivery_candidate_recheck_required" ? this.deliveryCheckCursor(taskId) : undefined;
      const isCurrentRun = () => {
        const current = this.store.task(taskId);
        return !signal.aborted && scope.controller.signal === signal &&
          current.status === "running" && current.goalRevision === task.goalRevision;
      };
      while (isCurrentRun()) {
        const lease = answerLease ?? await this.acquireLead(task);
        answerLease = undefined;
        let lead: Actor;
        try {
          signal.throwIfAborted();
          lead = await this.startLead(lease.slot, task);
          const sessionId = lead.record.sessionId;
          const compact = !lease.slot.prepared.profile.harness;
          // Discovery is a hint, never a lease. Admission still checks the live selection.
          const workerSkills = compact && !continuation && !input
            ? await this.workerSkillIndex(taskId).catch(() => null) : undefined;
          if (!isCurrentRun()) break;
          let accepted: (() => void) | undefined;
          let prompt: string | (() => string | undefined) = input ?? (() => {
            const seq = this.store.lastSeq;
            const start = compact ? this.compactScope(taskId, true) : initialScope;
            const facts = { ...start, task: { ...start.task, artifacts: initialScope.task.artifacts },
              todos: initialScope.todos, workerSkills };
            accepted = () => { cursor = { actor: lead, seq }; };
            return JSON.stringify({ event: "task_start", scope: facts, mainDecision, delivery: deliveryEvent });
          });
          if (continuation) {
            // A foreground conversation may have started while we acquired the Actor.
            const lateAnswer = await this.waitForTaskAdvance(scope, sessionId, signal);
            if (lateAnswer) {
              // This turn already holds the same task slot while waiting.
              lateAnswer.lease?.release();
              prompt = this.taskAnswerPrompt(scope, lateAnswer);
            } else prompt = () => {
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
                scope: compact ? this.compactScope(taskId, true, changes) : this.readScope(taskId),
                changedWorkItemIds: changes, ...(workerReviews.length ? { workerReviews } : {}) });
            };
          }
          if (!isCurrentRun()) break;
          if (handoff) handoff.decision = undefined;
          try {
            await this.runScheduledLead(scope, lead, prompt, signal, undefined, () => accepted?.());
          } catch (error) {
            if (error instanceof BackgroundModelFailure && isCurrentRun() && !scope.stopping &&
                !this.closed && !this.removals.has(taskId) && !scope.integrationBlock &&
                !scope.workerJobs.hasWorktreeOperation && lead.sdk.isIdle) {
              failedLead = task;
              scope.workerJobs.closeAdmissions();
            }
            throw error;
          }
        } finally { lease.release(); }
        scope.endDeliveryTurn = false;
        if (!isCurrentRun()) break;
        const answer = await this.waitForTaskAdvance(scope, lead.record.sessionId, signal);
        answerLease = answer?.lease;
        if (!isCurrentRun()) break;
        if (!answer && !scope.workerJobs.size) {
          const cursor = this.deliveryCheckCursor(taskId);
          if (cursor !== undefined && cursor !== attemptedEvidence && !this.leadInputs.has(taskId) && (!scope.mainWait || scope.mainWait.rechecking)) {
            const event = await this.advanceDelivery(taskId, signal).catch(error => {
              if (error instanceof WorkersActive || error instanceof AppError &&
                  (error.code === "WORKTREE_BUSY" || error.code === "DELIVERY_NOT_READY" && this.leadInputs.has(taskId))) return undefined;
              throw error;
            });
            if (event) attemptedEvidence = cursor;
            if (event) {
              if (event.event === "delivery_candidate_recheck_required") attemptedEvidence = this.deliveryCheckCursor(taskId);
              input = JSON.stringify({ ...event, scope: this.readScope(taskId) });
              continuation = false;
              continue;
            }
          }
          const block = scope.integrationBlock;
          if (scope.mainWait?.rechecking && block && !block.retry) scope.mainWait = undefined;
          if (!block && (!scope.mainWait || scope.mainWait.rechecking)) {
            try {
              const summary = this.store.currentVerification(taskId)?.version?.summary ?? this.store.task(taskId).title;
              await this.finish(taskId, summary,
                () => !scope.leadTurn && !this.conversations.has(lead.record.sessionId));
              break;
            } catch (error) {
              if (!(error instanceof AppError) ||
                !["DELIVERY_NOT_READY", "WORKERS_ACTIVE", "WORKTREE_BUSY"].includes(error.code)) throw error;
              const recorded = this.store.currentVerification(taskId)?.version;
              if (recorded?.phase === "blocked" && recorded.blockedReason && error.code === "DELIVERY_NOT_READY")
                throw new AppError(409, "DELIVERY_NOT_READY", recorded.blockedReason);
              if (legacyRecovery && error.code === "DELIVERY_NOT_READY")
                throw new AppError(409, "DELIVERY_NOT_READY", `已合并，旧版正式复验尚未完成：${error.message}`);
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
        this.store.task(taskId).status === "running"
      ) {
        if (failedLead) {
          this.store.patchTask(taskId, { phase: "TaskLead 调用失败，等待已开工的 Worker 收尾", pauseReason: errorText(error) });
          // Answers already accepted by this run have no more background
          // consumer. Later answers follow the normal conversation path.
          for (const waiter of [...this.questionWaiters.values()]) {
            if (waiter.taskId !== taskId || waiter.owner !== "task-run") continue;
            const answer = this.store.answerForQuestion(waiter.questionId);
            const lease = answer ? waiter.acceptedLease : undefined;
            if (lease) waiter.acceptedLease = undefined;
            this.resolveQuestionWait(waiter.questionId, answer ?? null);
            if (answer) this.deliverAnswer(waiter.sessionId, answer,
              this.store.messages(waiter.sessionId).find(m => m.id === waiter.questionId), lease);
          }
          if (scope.workerJobs.size) {
            try {
              await this.engineering.taskTip(failedLead, signal);
            } catch (unsafe) {
              scope.controller.abort();
              error = unsafe;
            }
          }
        } else scope.controller.abort();
        await scope.workerJobs.drain();
        const current = this.store.task(taskId);
        if (scope.stopping || this.closed || this.removals.has(taskId) || scope.controller.signal !== signal ||
            current.deletedAt || current.status !== "running" ||
            (failedLead && current.goalRevision !== failedLead.goalRevision)) return;
        const delivery = this.store.currentVerification(taskId)?.version;
        const applied = delivery?.application?.status === "applied";
        this.store.patchTask(taskId, {
          status: "failed",
          phase: applied ? "已合并，交付受阻" : delivery?.phase === "blocked" ? "整合受阻" : "执行需要处理",
          pauseReason: errorText(error),
        });
        if (scope.mainWait && !scope.mainWait.notified) this.forwardMainRequest(taskId, scope.mainWait);
        else this.notify(taskId, "task_failed", { error: errorText(error) });
      }
    } finally {
      answerLease?.release();
      // A run that ends unexpectedly must not leave an owner-only waiter
      // behind; a later answer then falls back to the normal conversation path.
      this.cancelQuestionWaitsForTask(taskId);
      await this.takePreparedPreview(scope)?.workspace.release();
    }
  }
  private async inspectUnversionedDelivery(taskId: string, signal: AbortSignal) {
    const metadata = this.store.legacyDeliveryMetadata(taskId);
    if (metadata) return this.engineering.classifyLegacyDelivery(metadata.task, metadata.integration, signal);
  }
  private async recoverLegacyDelivery(taskId: string, signal: AbortSignal, explicitResume: boolean) {
    const old = this.store.currentVerification(taskId);
    if (old?.prepared || !old && !this.store.legacyDeliveryMetadata(taskId)) return;
    const { scope } = this.requireRunning(taskId);
    return scope.workerJobs.exclusive(async () => {
      const control = this.store.deliveryControlRevision(taskId);
      const assertRunning = () => {
        signal.throwIfAborted();
        const task = this.requireRunning(taskId).task;
        if (this.store.deliveryControlRevision(taskId) !== control || scope.controller.signal !== signal) throw deliveryChanged();
        this.requireDeliveryIdle(taskId, scope);
        return task;
      };
      assertRunning();
      const identity = old?.legacy ?? await this.inspectUnversionedDelivery(taskId, signal);
      const task = assertRunning();
      if (!identity) return; // Proven not applied: use the entirely new candidate path.
      if (!explicitResume) throw notReady("确认要继续后，才能补办旧版合入的同步和正式复验");
      const record = old?.legacy ? old : this.store.recordLegacyApplication(identity, control);
      const assertCurrent = () => {
        const currentTask = assertRunning();
        const current = this.store.currentVerification(taskId);
        if (!current?.legacy || current.revision !== record.revision || current.candidateId !== record.candidateId ||
            currentTask.mergeSha !== identity.mergeSha || currentTask.goalRevision !== identity.goalRevision ||
            currentTask.worktree !== identity.sourceWorktree || currentTask.baseBranch !== identity.baseBranch) throw deliveryChanged();
      };
      try {
        if (!record.version.synchronization) {
          const paths = await this.engineering.syncLegacyDelivery(task, identity, signal, assertCurrent);
          assertCurrent();
          this.store.recordDeliverySynchronized(taskId, record.revision, control, identity.mergeSha, paths);
        }
        // Check the same identity again even for a previously synchronized Task.
        const current = this.store.currentVerification(taskId)!;
        await this.delivery.integratedWorkspace(this.store.task(taskId), current, signal);
        assertCurrent();
        scope.integrationBlock = undefined;
        scope.mainWait = undefined;
        return { event: "delivery_synchronized", revision: record.revision, legacyRecovery: true,
          instruction: "旧版已合入，仅对同一正式版本重新验证并追加正式复验证据；不准备候选、不合并，不复用旧检查。" };
      } catch (error) {
        assertCurrent();
        this.store.recordDeliveryBlocked(taskId, record.revision, control, errorText(error));
        throw error;
      }
    });
  }
  private deliveryCheckCursor(taskId: string) {
    const record = this.store.currentDelivery(taskId);
    if (!record?.version || record.version.decision?.kind !== "approved" || record.version.synchronization) return;
    const preview = this.previews.get(taskId);
    return JSON.stringify([record.revision, this.store.deliveryObservation(taskId, record.revision), preview?.instanceId, preview?.ready]);
  }
  private taskAnswerPrompt(scope: Scope, { answer, question }: { answer: Message; question?: Message }) {
    const block = scope.integrationBlock;
    if (block?.questionId && block.questionId === answer.replyToQuestionId) {
      block.questionId = undefined;
      block.retry = "once";
    }
    return this.answerPrompt(answer, question);
  }
  private async delegateReview(review: ReviewCall, taskId: string, args: Delegation, toolSignal?: AbortSignal) {
    if (review.taskId !== taskId) throw deliveryChanged();
    const record = this.requireReviewCall(review);
    // No implementation work items or write claims in a one-off review. The
    // controlled operation waits for settlement before returning to its owner.
    if ("workItems" in args || args.skillIds?.length)
      throw new AppError(400, "DELIVERY_REVIEW_WORKER", "验收期间仅可委派不声明写入或 Skill 的单项临时检查");
    const scope = this.scope(taskId);
    const signal = AbortSignal.any([review.controller.signal, ...(toolSignal ? [toolSignal] : [])]);
    const { worktree } = await this.engineering.verifyPreparedDelivery(record.prepared, signal);
    const task = this.store.task(taskId);
    const checkCurrent = () => { signal.throwIfAborted(); this.requireReviewCall(review); };
    let model: ModelResolution | undefined;
    let lease: RoleResourcesLease | undefined;
    const release = () => lease?.release();
    const boundTeam = this.store.taskExecutionTeam(taskId) !== undefined;
    const admission = await scope.workerJobs.dispatch({
      task: { ...task, worktree }, args, store: this.store, taskSignal: signal,
      prepare: async admissionSignal => {
        await this.engineering.verifyPreparedDelivery(record.prepared, admissionSignal);
        if (boundTeam) {
          model = await this.taskModel(taskId, "worker");
          lease = await this.taskResources(taskId, "worker", true);
        }
      }, checkCurrent,
      execute: async (assignment, workerSignal, started) => {
        checkCurrent();
        const actor = await this.factory.createActor({ role: "worker", name: assignment.name, taskId, sessionId: review.sessionId,
          cwd: worktree, publicAssignment: assignment.objective, thinkingLevel: assignment.thinkingLevel,
          preparedModel: model, resources: lease, tools: [this.scopeTool(taskId, "worker", checkCurrent)] });
        const cancel = () => { void actor.abort().catch(() => {}); };
        workerSignal.addEventListener("abort", cancel, { once: true });
        scope.workers.set(actor.record.id, actor);
        try {
          workerSignal.throwIfAborted();
          checkCurrent();
          started(actor.record.id)();
          const result = await actor.run(JSON.stringify({ event: "delivery_review_worker", revision: review.revision,
            assignment: assignment.assignment, scope: this.compactScope(taskId, false) }));
          await this.engineering.verifyPreparedDelivery(record.prepared, workerSignal);
          checkCurrent();
          return { workerId: actor.record.id, result };
        } finally {
          workerSignal.removeEventListener("abort", cancel);
          scope.workers.delete(actor.record.id);
          await actor.dispose();
        }
      },
      onSettled: release,
      onChange: () => {},
    }, signal).catch(error => { release(); throw error; });
    await scope.workerJobs.drain();
    checkCurrent();
    await this.engineering.verifyPreparedDelivery(record.prepared, signal);
    checkCurrent();
    const ids = new Set(admission.assignmentIds);
    return { ...admission, outcomes: scope.workerJobs.outcomes(task, this.store).filter(item => ids.has(item.id)) };
  }
  private delegate(taskId: string, args: Delegation, signal?: AbortSignal) {
    const { task, scope } = this.requireRunning(taskId);
    if (this.store.strategy(taskId, task.goalRevision)?.executionStrategy === "single")
      throw new AppError(409, "STRATEGY_CONFLICT", "Single 不允许实施委派");
    if (!task.worktree) throw new Error("Missing workspace");
    const taskSignal = scope.controller.signal;
    const wait = scope.mainWait;
    const checkCurrent = () => {
      taskSignal.throwIfAborted();
      if (scope.controller.signal !== taskSignal || this.requireActiveExecution(taskId).task.goalRevision !== task.goalRevision)
        throw new AppError(409, "STALE_GOAL", "实施委派的目标版本已变化");
    };
    const assignments = "workItems" in args ? args.workItems : [args];
    const skillIds = new Set(assignments.flatMap(assignment => assignment.skillIds ?? []));
    const materialsById = new Map<string, Awaited<ReturnType<typeof readSkillMaterial>>>();
    // Bound tasks reserve the whole catalog and connection on admission even
    // without skillIds; legacy tasks keep the original per-job behavior.
    const boundTeam = this.store.taskExecutionTeam(taskId) !== undefined;
    let pendingPreloads = boundTeam ? assignments.length : assignments.filter(assignment => assignment.skillIds?.length).length;
    let skillResources: RoleResourcesLease | undefined;
    let workerModel: ModelResolution | undefined;
    let workerHarness: string | undefined;
    const releaseSkills = () => skillResources?.release();
    const admission = scope.workerJobs.dispatch({
      task: { ...task, worktree: task.worktree }, args, store: this.store, taskSignal,
      prepare: async admissionSignal => {
        await this.engineering.requirePlan(task, admissionSignal);
        workerHarness = (await loadSettings(this.config)).roles.worker.harness;
        if (!pendingPreloads) return;
        admissionSignal.throwIfAborted();
        skillResources = await this.taskResources(taskId, "worker", true);
        for (const id of skillIds) {
          admissionSignal.throwIfAborted();
          materialsById.set(id, await readSkillMaterial(skillResources, id));
        }
        if (boundTeam) workerModel = await this.taskModel(taskId, "worker");
      },
      checkCurrent,
      execute: (assignment, workerSignal, bind, work) => {
        const materials = [...new Set(assignment.skillIds)].map(id => materialsById.get(id)!);
        return this.runWorker(taskId, assignment.name, assignment.objective, assignment.assignment, assignment.thinkingLevel,
          workerSignal, bind, workerHarness, work,
          boundTeam || materials.length ? { resources: skillResources!, materials, model: workerModel } : undefined);
      },
      onSettled: assignment => {
        if ((boundTeam || assignment.skillIds?.length) && --pendingPreloads === 0) releaseSkills();
      },
      onChange: (continues, outcome) => {
        if (this.closed || taskSignal.aborted || scope.workerJobs.closing || scope.controller.signal !== taskSignal ||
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
    objective: string,
    assignment: string,
    thinkingLevel: ThinkingLevel,
    signal: AbortSignal,
    bind: (id: string) => () => void,
    workerHarness: string | undefined,
    work?: { item: WorkItem; prerequisites: { id: string; result?: string; workerId?: string }[]; onWrite(path: string): void },
    preload?: { resources: RoleResources; materials: Awaited<ReturnType<typeof readSkillMaterial>>[]; model?: ModelResolution },
  ) {
    const { task, scope } = this.requireRunning(taskId);
    if (!task.worktree) throw new Error("Missing workspace");
    let actor: Actor | undefined;
    let resources: RoleResourcesLease | undefined;
    const ensureCurrent = () => {
      signal.throwIfAborted();
      if (this.requireActiveExecution(taskId).task.goalRevision !== task.goalRevision)
        throw new AppError(409, "STALE_GOAL", "实施委派的目标版本已变化");
    };
    try {
      ensureCurrent();
      if (this.store.task(taskId).implementationStarted === false)
        this.store.patchTask(taskId, { phase: "计划就绪，等待实施" });
      if (!preload) resources = await this.taskResources(taskId, "worker", true);
      signal.throwIfAborted();
      const materials = preload?.materials ?? [];
      // Admission pins the content and role selection, but a queued item's
      // external path may have been redirected before its invocation begins.
      // Revalidate through the accepted lease without replacing pinned content.
      if (preload) for (const material of materials) {
        if (material.id.startsWith("S-x")) {
          try {
            if (!preload.resources.resolveAcceptedExternalFile) throw new Error("Missing accepted external resolver");
            await preload.resources.resolveAcceptedExternalFile(material.id, "SKILL.md");
          } catch {
            throw new AppError(400, "INVALID_REFERENCE", `${material.id}：Skill 已不可用`);
          }
        }
      }
      const selected = materials.map(({ id, name }) => ({ id, name }));
      const model = preload?.model ?? await this.taskModel(taskId, "worker");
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
        publicAssignment: objective,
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
      const started = bind(actor.record.id);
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
        const compact = !preparedModel.profile.harness;
        const text = JSON.stringify({
          event: "worker_assignment", scope: compact ? this.compactScope(taskId, false) : this.readScope(taskId), assignment,
          ...(work && { workItem: compact ? { ...work.item, assignment: undefined } : work.item, prerequisites: work.prerequisites, resultSchema: workItemResultJsonSchema }),
          ...(materials.length ? { skills: materials } : {}),
        });
        if (selected.length) actor.trackSkillPrompt(text, selected, "delegation");
        const result = await actor.run(text, undefined, undefined, { started }).catch((error: unknown) => {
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
        const sharedResult = result.slice(0, 16_000);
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
        if (current.status === "running" && !scope.workerJobs.closing && current.implementationStarted === false &&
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
  private async runDelivery(taskId: string, sessionId: string, args: z.infer<typeof deliveryInput>, signal?: AbortSignal) {
    const { scope } = this.requireRunning(taskId);
    const taskSignal = scope.controller.signal;
    const combined = AbortSignal.any([taskSignal, ...(signal ? [signal] : [])]);
    const current = () => {
      combined.throwIfAborted();
      const { task } = this.requireRunning(taskId);
      if (this.scheduledLead.getStore()?.taskId !== taskId || !this.isScheduledLead(taskId, sessionId) ||
          scope.control || scope.controller.signal !== taskSignal)
        throw notReady("仅限当前后台交付调用");
      if (task.goalRevision !== args.goalRevision)
        throw new AppError(409, "STALE_GOAL", "目标已变化，请重新核对");
      this.requireDeliveryIdle(taskId, scope);
      return task;
    };
    const task = current();
    return scope.workerJobs.exclusive(async () => {
      const record = this.store.currentVerification(taskId);
      const phase = record?.version?.synchronization ? "integrated" : "candidate";
      const completed: DeliveryStage[] = [];
      const checks: Pick<Check, "id" | "codeSha" | "kind" | "phase" | "exitCode" | "instanceId">[] = [];
      const facts = { goalRevision: args.goalRevision, phase, completed, checks };
      let revision = record?.revision;
      let stage: DeliveryStage = phase === "candidate" ? "plan" : "mergedCheck";
      let url: string | undefined;
      let instanceId: string | undefined;
      const receipt = () => ({ ...facts, revision, mergeSha: this.store.task(taskId).mergeSha, url, instanceId });
      const success = (target: DeliveryEvidenceTarget, next: "browser_check" | "submit_delivery" | "finish_task") => {
        const { checkIds } = this.store.deliveryObservation(taskId, target.deliveryRevision, target.phase);
        const submissionRefs: { kind: "test" | "run"; checkRef: string; instanceId?: string }[] = [];
        for (const check of checks) {
          if (check.phase !== target.phase || check.exitCode !== 0 || !checkIds.includes(check.id)) continue;
          if (check.kind === "test") submissionRefs.push({ kind: "test", checkRef: check.id });
          if (check.kind === "browser" && check.instanceId && check.instanceId === instanceId) {
            const preview = this.previews.get(taskId);
            if (preview?.ready && preview.instanceId === instanceId && matchesDeliveryScope(target, preview))
              submissionRefs.push({ kind: "run", checkRef: check.id, instanceId });
          }
        }
        return { ...receipt(), ok: true, next, submissionRefs };
      };
      const stop = (code: string, reason: string) => ({ ...receipt(), ok: false, stage, code, reason });
      const wait = scope.mainWait;
      const checked = (check: Check) => {
        const { id, kind, codeSha, phase: checkPhase, exitCode, instanceId: checkInstance } = check;
        checks.push({ id, kind, codeSha, phase: checkPhase, exitCode, instanceId: checkInstance });
        current();
        if (exitCode !== 0) return false;
        if (wait?.rechecking && scope.mainWait === wait && this.addsPassingEvidence(check)) wait.advanced = true;
        completed.push(stage);
        return true;
      };
      try {
        current();
        if (scope.integrationBlock && !scope.integrationBlock.retry) {
          const blocked = this.preparationBlocked(scope.integrationBlock, true);
          return { ...receipt(), ...blocked, ok: false, stage: blocked.stage ?? stage };
        }
        if (record?.legacy || !record && (task.mergeSha || this.store.latestIntegration(taskId, task.goalRevision)))
          return stop("INTEGRATION_EXISTS", "已有旧版整合记录，请核实实际状态并用单步工具继续");
        if (record && phase === "candidate")
          return stop("INTEGRATION_EXISTS", "已有候选，请按其实际状态核对证据、提交或等待授权与同步");
        const web = task.verification !== "non_application";
        if (web && !args.preview) throw new AppError(400, "PREVIEW_REQUIRED", "Web 交付需要预览命令");
        if (!web && args.preview) throw new AppError(400, "PREVIEW_NOT_APPLICABLE", "非应用交付应验证实际文件或命令结果");
        if (phase === "candidate") {
          await this.engineering.checkIntegrationPlan(task, combined, { persist: false });
          current();
          completed.push(stage);
          stage = "source";
          const source = await this.runSourceCheckLocked(taskId, args.candidateCheck.name, args.candidateCheck.command, combined);
          if (!checked(source)) return stop("CHECK_FAILED", "来源检查未通过");
          stage = "prepare";
          const prepared = await this.prepareDeliveryLocked(taskId, args.message, combined, source.codeSha);
          current();
          if ("blocked" in prepared) return { ...receipt(), ...prepared, ok: false, stage: prepared.stage ?? stage };
          revision = prepared.revision;
          completed.push(stage);
        }
        return await this.withVerificationLocked(taskId, combined, async (ctx, control) => {
          const verification = { ...ctx, guard: async () => { await ctx.guard(); current(); } };
          stage = phase === "candidate" ? "candidateCheck" : "mergedCheck";
          const { check } = await this.runVersionCheck(verification, control,
            phase === "candidate" ? args.candidateCheck : args.mergedCheck);
          if (!checked(check)) return stop("CHECK_FAILED", "当前阶段的正式检查未通过");
          if (!args.preview) return success(ctx.scope, "submit_delivery");
          stage = "preview";
          const preview = await this.startVersionPreview(verification, args.preview.command);
          current();
          ({ url, instanceId } = preview);
          completed.push(stage);
          if (!args.browser) return success(ctx.scope, "browser_check");
          stage = "browser";
          const browser = await this.runVersionBrowserCheck(verification, control, args.browser);
          if (!checked(browser)) return stop("BROWSER_FAILED", "浏览器检查未通过");
          return success(ctx.scope, phase === "candidate" ? "submit_delivery" : "finish_task");
        }, phase);
      } catch (error) {
        combined.throwIfAborted();
        if (stage === "plan" && (error instanceof IntegrationBlocked ||
            error instanceof AppError && ["PLAN_NOT_READY", "TODOS_UNFINISHED"].includes(error.code))) {
          const block = this.rememberIntegrationBlock(taskId, deliveryBlock(error, "核对交付计划"), undefined, stage);
          return { ...receipt(), ok: false, ...this.preparationBlocked(block, true) };
        }
        if (error instanceof IntegrationBlocked)
          return { ...stop(error.code, error.message), blocked: true, ...error.details, nextStep: error.nextStep };
        if (error instanceof AppError) {
          if (error.status === 400) throw error;
          if (["PREVIEW_EXITED", "PREVIEW_NOT_READY"].includes(error.code))
            return stop(error.code, "成果应用未就绪，请查看当前 Task 的运行日志");
          return stop(error.code, error.message);
        }
        return stop("DELIVERY_UNCONFIRMED", "操作未确认，请核对实际状态后继续");
      }
    });
  }
  private takePreparedPreview(scope: Scope) {
    const prepared = scope.preparedPreview;
    scope.preparedPreview = undefined;
    return prepared;
  }
  private async acquirePreviewWorkspace(target: Readonly<DeliveryEvidenceTarget>, signal: AbortSignal) {
    const prepared = this.takePreparedPreview(this.scope(target.taskId));
    if (prepared && matchesDeliveryScope(target, prepared.target)) return prepared.workspace;
    await prepared?.workspace.release();
    return this.engineering.preparePreviewWorkspace(this.store.task(target.taskId), target.codeSha, signal);
  }
  private inPreviewWorkspace(ctx: DeliveryVerificationContext<DeliveryEvidenceTarget>, workspace?: PreviewWorkspace) {
    if (!workspace) return ctx;
    const { taskId, codeSha } = ctx.scope;
    const guard = async () => {
      await ctx.guard();
      const env = { GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" };
      const [head, dirty] = await Promise.all([
        this.engineering.git(taskId, workspace.path, ["rev-parse", "HEAD"], ctx.signal, env),
        this.engineering.git(taskId, workspace.path, ["-c", "core.fsmonitor=false", "status", "--porcelain", "--untracked-files=no", "--ignore-submodules=none"], ctx.signal, env),
      ]);
      ctx.signal.throwIfAborted();
      if (head !== codeSha || dirty) throw new AppError(409, "PREVIEW_STALE", "预览检出的源码与正式合入版本不一致");
    };
    return { ...ctx, cwd: workspace.path, guard };
  }
  private async runVersionCheck(ctx: DeliveryVerificationContext<DeliveryEvidenceTarget>, control: number,
    args: Pick<z.infer<typeof commandInput>, "name" | "command" | "outputs">) {
    const target = ctx.scope;
    let workspace: PreviewWorkspace | undefined;
    try {
      if (target.phase === "integrated" && this.store.task(target.taskId).verification !== "non_application")
        workspace = await this.acquirePreviewWorkspace(target, ctx.signal);
      const { check, materials } = await this.delivery.verifier.runCheck(this.inPreviewWorkspace(ctx, workspace), args, this.delivery.writer(control));
      if (target.phase === "integrated" && check.exitCode !== 0)
        this.store.recordDeliveryBlocked(target.taskId, target.deliveryRevision, control, "已合并，正式测试未通过");
      if (workspace && check.exitCode === 0) {
        this.scope(target.taskId).preparedPreview = { workspace, target };
        workspace = undefined;
      }
      return { check, materialIds: materials.map(material => material.id) };
    } finally { await workspace?.release(); }
  }
  private async startVersionPreview(ctx: DeliveryVerificationContext<DeliveryEvidenceTarget>, command: string) {
    const target = ctx.scope;
    const task = this.store.task(target.taskId);
    const options = target.phase === "integrated" && task.verification !== "non_application" ? {
      prepare: (signal: AbortSignal) => this.acquirePreviewWorkspace(target, signal),
      validateReady: (workspace: PreviewWorkspace) => this.inPreviewWorkspace(ctx, workspace).guard(),
    } : undefined;
    const { instanceId, url } = await this.delivery.verifier.startPreview(ctx, task, command, options);
    return { instanceId, url, phase: target.phase };
  }
  private async runVersionBrowserCheck(ctx: DeliveryVerificationContext<DeliveryEvidenceTarget>, control: number,
    args: z.infer<typeof browserCheckInput>) {
    const { taskId, phase, deliveryRevision } = ctx.scope;
    const preview = this.previews.get(taskId);
    if (!preview?.ready || !matchesDeliveryScope(ctx.scope, preview)) throw notReady("当前阶段没有运行实例");
    const check = await this.delivery.verifier.browserCheck(this.inPreviewWorkspace(ctx, preview.workspace),
      { ...args, instanceId: preview.instanceId }, this.delivery.writer(control));
    if (phase === "integrated" && check.exitCode !== 0)
      this.store.recordDeliveryBlocked(taskId, deliveryRevision, control, "已合并，正式浏览器行为复验未通过");
    return check;
  }
  async runCheck(taskId: string, name: string, command: string, signal?: AbortSignal) {
    const { scope } = this.requireRunning(taskId);
    return scope.workerJobs.exclusive(() => this.runSourceCheckLocked(taskId, name, command, signal));
  }
  private async runSourceCheckLocked(taskId: string, name: string, command: string, signal?: AbortSignal) {
    const { task, scope } = this.requireRunning(taskId);
    const combined = AbortSignal.any([
      scope.controller.signal,
      ...(signal ? [signal] : []),
    ]);
    const control = this.store.deliveryControlRevision(taskId);
    const old = this.store.currentVerification(taskId);
    if (old?.legacy || await this.inspectUnversionedDelivery(taskId, combined)) throw notReady("旧版已合入成果只接受正式复验");
    if (old?.version && !old.version.synchronization && old.version.decision?.kind === "approved")
      throw notReady("当前候选已授权，请核对应用或失效后再修改来源");
    await this.takePreparedPreview(scope)?.workspace.release();
    const gitOptions = { GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" };
    // Record source-ownership refusals both before and after the command,
    // while this check still holds the worktree reservation.
    const rejectSource = (error: unknown): never => {
      combined.throwIfAborted();
      if (error instanceof IntegrationBlocked && (!scope.integrationBlock || scope.integrationBlock.retry))
        this.rememberIntegrationBlock(taskId, error, undefined, "source");
      throw error;
    };
    const codeSha = await this.engineering.checkpoint(task, "Checkpoint for verification", combined).catch(rejectSource);
    const result = await this.runner.run(taskId, task.worktree!, command, {
      signal: combined,
      actor: scope.lead?.record,
    });
    const [currentSha, dirty, index] = await Promise.all([
      this.engineering.taskTip(task, combined),
      this.engineering.git(taskId, task.worktree!, ["-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none"], combined, gitOptions),
      this.engineering.git(taskId, task.worktree!, ["ls-files", "-v", "-z"], combined, gitOptions),
    ]).catch(rejectSource);
    if (
      currentSha !== codeSha ||
      dirty || index.split("\0").some(entry => /^[a-zS] /.test(entry)) ||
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
    combined.throwIfAborted();
    this.requireRunning(taskId);
    const evidence = this.store.check({
      id: newId("check"), taskId, name, kind: "test", phase: "source", command, codeSha,
      goalRevision: task.goalRevision, exitCode: result.exitCode, output: result.output.slice(-32_000),
      outputTruncated: result.truncated === true || result.output.length > 32_000, createdAt: now(),
    }, control);
    if (old && !old.version && old.prepared.integration.verifiedSha !== codeSha) {
      this.store.invalidateDelivery(taskId, old.revision, control, "已验证来源已变化，须重新准备候选");
      await this.releaseCandidate(old.prepared);
    }
    const block = scope.integrationBlock;
    if (evidence.exitCode === 0 && block) {
      let resolved = block.error.code === "CHECK_REQUIRED" || block.error.code === "TASK_SOURCE_CHANGED" ||
        (block.error.repair === "task-source" && codeSha !== block.sourceSha);
      if (block.error.code === "TODOS_UNFINISHED" || block.error.code === "PLAN_NOT_READY") {
        try {
          await this.engineering.checkIntegrationPlan(this.store.task(taskId), combined, { persist: false });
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
  }
  async finish(taskId: string, summary: string, canComplete: () => boolean = () => true) {
    const { scope } = this.requireRunning(taskId);
    return this.withVerification(taskId, undefined, async (ctx, control, record) => {
      const task = this.store.task(taskId);
      const target = ctx.scope;
      const assertFinish = () => {
        ctx.signal.throwIfAborted();
        this.requireDeliveryIdle(taskId, scope);
        if (!canComplete()) throw notReady("当前会话还有在途输入");
      };
      assertFinish();
      const todos = await this.engineering.todos(task, ctx.signal);
      if (!todos.some(item => item.text) || todos.some(item => !item.done)) throw notReady("OpenSpec 检查项尚未全部完成");
      if (record.legacy && !record.version.evidence.some(item => item.phase === "integrated"))
        throw notReady("请追加本次正式复验的可查证据；旧检查不计入");
      const observation = this.store.deliveryObservation(taskId, record.revision, target.phase);
      const preview = this.previews.get(taskId);
      const verification = this.inPreviewWorkspace(ctx, preview?.ready && matchesDeliveryScope(target, preview) ? preview.workspace : undefined);
      return this.delivery.verifier.withPassed(verification, task.verification, () => this.delivery.snapshot(target), proof => {
        assertFinish();
        const base = { summary, commitSha: target.codeSha, mergeSha: target.codeSha, checks: proof.checks,
          deliveryRevision: record.revision, deliveredAt: now() };
        const result: Delivery = proof.kind === "web" ? { ...base, kind: "web", url: proof.url, previewStatus: "running" }
          : { ...base, kind: "materials" };
        this.store.completeTask(taskId, result, control, observation);
        scope.mainWait = undefined;
        scope.endDeliveryTurn = true;
        scope.wake?.();
        if (record.prepared) this.trackOperation(this.releaseCandidate(record.prepared));
        this.notify(taskId, "task_delivered", { result });
        return result;
      });
    }, "integrated");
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
    this.reviewCalls.get(taskId)?.controller.abort();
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
    await this.takePreparedPreview(scope)?.workspace.release();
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
      for (const prepared of this.store.deliveryPreparedCandidates(taskId)) await this.releaseCandidate(prepared);
      this.store.purgeTaskRecords(taskId);
      this.taskSkillWarnings.delete(`${taskId}:taskLead`);
      this.taskSkillWarnings.delete(`${taskId}:worker`);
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
    const review = this.store.currentDelivery(taskId);
    if (task.status === "paused" && review?.version?.phase === "pending_review" && !decision) {
      this.ensureNotRemoving(taskId);
      if (task.deletedAt) this.store.setTaskDeleted(taskId, null);
      this.store.resumeDeliveryReview(taskId, review.revision, this.store.deliveryControlRevision(taskId));
      scope.controller = new AbortController();
      scope.stopping = false;
      return { taskId, accepted: true };
    }
    const wait = scope.mainWait?.goalRevision === task.goalRevision ? scope.mainWait : undefined;
    const wasWaiting = task.phase === mainDecisionPhase || task.phase === mainDecisionReceivedPhase;
    const requests = wait?.requests ?? (wasWaiting && task.pauseReason ? new Set([task.pauseReason]) : undefined);
    if (decision && !requests)
      throw new AppError(409, "NO_MAIN_REQUEST", "此 Task 当前没有等待交回的 Main 决定");
    const pendingDecision = decision || wait?.decision;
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
    return this.queueTask(taskId, true);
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
  private queueTask(taskId: string, explicitResume?: true) {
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
    scope.explicitResume = explicitResume;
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
    const releaseMain = this.reserveMainOperation(sessionId);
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
        const currentVerification = deliveryVerificationSchema.parse(task.verification);
        const verification = card ? deliveryVerificationSchema.parse(card.verification) : currentVerification;
        // An old approved card may be rebased for a compatible goal, not used
        // to change the current verification requirement without a new review.
        if (card && !authorize && verification !== currentVerification)
          throw new AppError(409, "VERIFICATION_CHANGED", "验证约束与当前目标不一致，请提交新提案并重新确认");
        const reviewedGoal = { ...goal, verification };
        const materials = this.goalMaterials(sessionId, goal, taskId);
        const prototypeRefs = card ? (card.prototypes ?? []) : this.goalPrototypes(sessionId, goal, taskId);
        const digests =
          (goal as Proposal).prototypeDigests ??
          this.prototypeDigests(prototypeRefs);
        this.ensureNotRemoving(taskId);
        // A user-approved goal change restores the task before execution
        // starts; it still follows the original authorization and artifacts.
        if (task.deletedAt) this.store.setTaskDeleted(taskId, null);
        const oldDelivery = this.store.currentDelivery(taskId);
        await this.pauseExecution(taskId, "Main 已明确目标变更，正在整理工件");
        signal.throwIfAborted();
        if (this.store.currentDelivery(taskId)?.applicationIntent?.state === "pending")
          throw new AppError(409, "DELIVERY_APPLICATION_UNKNOWN", "请先继续原交付并核实实际合入结果，再修改目标");
        if (this.store.currentVerification(taskId)?.legacy || await this.inspectUnversionedDelivery(taskId, signal))
          throw notReady("旧版已合入，请先继续原交付的同步及正式复验；不要修改旧合入，范围变更应另开 Task");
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
        goalResources = await this.taskResources(taskId, "taskLead", true);
        signal.throwIfAborted();
        // Model selection can finish after a pause. Only the lookup may keep
        // running; removal and shutdown already drain actor preparations.
        const preparedModel = await this.selectGoalModels(taskId, signal, () => this.taskModel(taskId, "taskLead"));
        signal.throwIfAborted();
        this.ensureNotRemoving(taskId);
        const turn = new AbortController();
        const control: GoalControl = {
          signal: AbortSignal.any([signal, turn.signal]), goal: reviewedGoal,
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
              goal: reviewedGoal,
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
                  verification,
                  mergeSha: null,
                  result: null,
                  phase: "目标工件已更新",
                  pauseReason: null,
                },
                beforeWrite,
              ),
          );
          updating = false;
          if (oldDelivery) await this.releaseCandidate(oldDelivery.prepared);
          scope.deliveryContinuation = undefined;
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
      releaseMain();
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
    this.mainSkillActions.close();
    this.titleAbort.abort();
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
    try { await this.previews.close(); }
    finally { this.stopPreviewListener(); }
    await Promise.all([...this.taskLayer.scopes.values()].map(scope => this.takePreparedPreview(scope)?.workspace.release()));
    await this.factory.resources.close();
    await this.factory.modelTransport.close();
    this.factory.modelSettingsStore.close();
    this.memory.close();
  }
}
