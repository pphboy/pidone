import {
  createAgentSession,
  DefaultResourceLoader,
  DefaultPackageManager,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  loadSkills,
  type AgentSession,
  type AgentSessionEvent,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { WorkItemSubmission } from "./work-item-result.js";
import { Type } from "typebox";
import type { Api, AssistantMessage, ImageContent, Model, UserMessage } from "@earendil-works/pi-ai";
import {
  clampThinkingLevel,
  getSupportedThinkingLevels,
} from "@earendil-works/pi-ai/compat";
import { z } from "zod";
import { mkdir, realpath, stat } from "node:fs/promises";
import { join, resolve, dirname, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { AsyncLocalStorage } from "node:async_hooks";
import { roleConfig, loadSettings, type ServerConfig, type RoleConfig } from "./config.js";
import { AppError, newId, now, errorText, Store } from "./store.js";
import { isManagedKeyError, modelDiagnostic } from "./model-credentials.js";
import { executionModelFingerprint, managedExecutionModel, ModelSettingsStore, type ModelConfiguration, type StoredModel } from "./model-settings.js";
import type { ExecutionModel } from "../shared/execution-presets.js";
import { executionModelsEqual } from "../shared/execution-presets.js";
import { createManagedModelRuntimeFromSnapshots, mainManagedModel, managedProviderId, modelConnectionKey,
  snapshotManagedConnection, type ManagedConnectionSnapshot } from "./model-runtime.js";
import { piModelPaths, readPiModelDefaults, resolveLegacyModel } from "./legacy-models.js";
import { createModelTransport, type ModelTransport } from "./model-transport.js";
import { defaultContext, type ModelSettings, type ContextSettings } from "../shared/model-settings.js";
import { ActivityOutput, readsPrototypeFile, sdkToolPath, toolAction, toolText } from "./activity.js";
import { ExecutionMonitorCollector } from "./monitor.js";
import { ProjectUsageCollector } from "./model-usage.js";
import { compactionLabels, type CompactionActivity, OVERSIZED_TEXT_LENGTH, type Execution, type Role, type MainSettings, type TaskLeadSettings, type ThinkingLevel, type ReplyActivity, type ReplyActivityKind, type ReplyFailureReason, type ReplySegment, type ReplyTool } from "../shared/contracts.js";
import { exists, existingWithin, within } from "./engineering.js";
import { AgentResources, type RoleResources } from "./agent-resources.js";
import type { MainSkillRequest } from "./main-skill-action-store.js";
import type { readSkillMaterial } from "./chat-candidates.js";
import { bundledOpenSpecBashPrefix, bundledOpenSpecPowerShellPrefix } from "./openspec-runtime.js";
import { gitDiagnostic } from "./git-executor.js";
import type { MemoryService } from "./memory.js";
import { MemoryContext, observeMemory } from "./memory-context.js";
import { memoryCreateSchema } from "../shared/memory.js";
import { modelRetryFetch, type ModelAvailability, type ModelTransportProgress } from "./model-retry.js";
import { ModelActivityCollector } from "./model-activity.js";
import { WorkerActivityCollector } from "./worker-activity.js";
import { configureCompaction, hasCompactableHistory, localOverflow, preservePendingInput, requestBudget } from "./context-budget.js";
import { localModelError, blockedModelStream, observeModelStream, modelStreamDiagnostics, protectModelStream, type ModelStreamFailure } from "./model-stream.js";
import type { ModelAttemptPurpose } from "../shared/contracts.js";

const queuedInputWake = "pidone-queued-input";
export const mainSkillWake = "<!--pidone-main-skill-continuation-->";
function isMainSkillWake(message: { role: string; content?: unknown }) {
  if (message.role !== "user") return false;
  const { content } = message;
  return content === mainSkillWake || Array.isArray(content) && content.length === 1 &&
    content[0]?.type === "text" && content[0].text === mainSkillWake;
}

type PromptSource = "prompt" | "delegation";

interface MainRequest {
  model: Model<Api>;
  apiKey?: string;
  fetch?: typeof fetch;
  sdkSessionId: string;
  executionId: string;
}
export interface RunHandoff {
  started(): void;
  onMainResponseHeaders?(request: MainRequest): void;
  userMessageId?: string;
  cancelled?(): boolean;
  supplement?: boolean;
  background?: boolean;
  mainSkill?: { request: MainSkillRequest; material: Awaited<ReturnType<typeof readSkillMaterial>> };
}
interface SkillPrompt {
  skills: { id: string; name: string }[];
  source: PromptSource;
}

export interface Actor {
  preparedModel?: ModelResolution;
  resources?: RoleResources;
  record: Execution;
  sdk: AgentSession;
  run(
    text: string,
    behavior?: "steer" | "followUp",
    images?: ImageContent[],
    handoff?: RunHandoff,
  ): Promise<string>;
  resumeQueuedInput(): Promise<string>;
  readonly hasHeldInputs?: boolean;
  trackSkillPrompt(text: string, skills: SkillPrompt["skills"], source?: PromptSource): void;
  abort(): Promise<void>;
  dispose(): void;
}
export interface ActorInput {
  /** This Worker will run an admitted implementation assignment. */
  implementationWorker?: boolean;
  submission?: WorkItemSubmission;
  goalUpdate?: boolean;
  onWorkerWrite?: (path: string) => void;
  startStrategyAction?: (action: string, signal?: AbortSignal, file?: string) => Promise<void>;
  endWorkerWaitTurn?: () => boolean;
  onModelAvailability?: (state: ModelAvailability) => void;
  /** Public summary for a Worker assignment carrying private Skill materials. */
  publicAssignment?: string;
  preparedModel?: ModelResolution;
  role: Role;
  taskId: string | null;
  sessionId: string;
  name: string;
  cwd: string;
  tools: ToolDefinition[];
  mainSkillTools?: (accepted: RoleResources, origin: (signal?: AbortSignal) => MainSkillRequest | undefined) => ToolDefinition[];
  thinkingLevel?: ThinkingLevel;
  persistConversation?: boolean;
  /** Resources accepted for this call; omitted callers snapshot the role now. */
  resources?: RoleResources;
}
export interface ModelResolution {
  profile: RoleConfig;
  defaults: { defaultProvider?: string; defaultModel?: string };
  modelRuntime: ModelRuntime;
  model: Model<Api>;
  key?: string;
  /** Stored connection backing a managed model, used for its transport policy. */
  connection?: StoredModel;
  /** Actual managed credential pinned for the actor and all accepted continuations. */
  requestKey?: string;
  context?: ContextSettings;
}

/** Public/persistent identity, not the internal actor cache key. */
export function executionModelReference(resolution: ModelResolution): ExecutionModel {
  if (resolution.connection) return managedExecutionModel(resolution.connection);
  const { provider, id: modelId, api, baseUrl } = resolution.model;
  return { source: "legacy", provider, modelId, fingerprint: executionModelFingerprint([provider, modelId, api], baseUrl) };
}

export function tool<T extends z.ZodType>(
  name: string,
  description: string,
  schema: T,
  action: (
    args: z.output<T>,
    signal: AbortSignal | undefined,
    context: Parameters<ToolDefinition["execute"]>[4],
  ) => Promise<unknown> | unknown,
): ToolDefinition {
  return {
    name,
    label: name,
    description,
    promptSnippet: description,
    parameters: Type.Unsafe(z.toJSONSchema(schema)),
    executionMode: "sequential",
    execute: async (_callId, params, signal, _update, context) => {
      signal?.throwIfAborted();
      const value = await action(schema.parse(params), signal, context);
      return {
        content: [
          {
            type: "text",
            text: typeof value === "string" ? value : JSON.stringify(value),
          },
        ],
        details: {},
      };
    },
  };
}

class RoleResourceLoader extends DefaultResourceLoader {
  constructor(private readonly roleSettings: SettingsManager, options: ConstructorParameters<typeof DefaultResourceLoader>[0]) {
    super({ ...options, settingsManager: roleSettings });
  }

  override extendResources(paths: Parameters<DefaultResourceLoader["extendResources"]>[0]) {
    // Extension resources must not expand the role's explicitly selected Skills.
    super.extendResources({ ...paths, skillPaths: [] });
  }

  override async reload(...args: Parameters<DefaultResourceLoader["reload"]>) {
    await super.reload(...args);
    // SDK reloads discard in-memory settings overrides.
    this.roleSettings.applyOverrides({
      shellCommandPrefix: [bundledOpenSpecBashPrefix(), this.roleSettings.getShellCommandPrefix()]
        .filter(Boolean).join("\n"),
    });
  }
}

// Only a settled SDK model outcome can take the isolated background path.
// Setup, extension and tool exceptions may also surface as MODEL_FAILED.
export class BackgroundModelFailure extends AppError {
  constructor(message: string) { super(502, "MODEL_FAILED", message); }
}

export class AgentFactory {
  private legacyRuntime?: { revision: string; value: Promise<ModelRuntime> };
  private managedRevision?: number;
  private managedRuntimes = new Map<string, { key: string; value: Promise<ModelRuntime> }>();
  public readonly modelTransport: ModelTransport = createModelTransport();
  readonly modelSettingsStore: ModelSettingsStore;
  readonly resources: AgentResources;
  memory?: MemoryService;
  constructor(
    readonly config: ServerConfig,
    readonly store: Store,
    private create: typeof createAgentSession = createAgentSession,
    private override?: {
      models: ModelRuntime;
      provider: string;
      model: string;
    },
    private readonly streamIntervention = true,
  ) {
    this.modelSettingsStore = new ModelSettingsStore(config.globalModelSettingsFile);
    this.resources = new AgentResources(config);
  }
  async models() {
    if (this.override) return this.override.models;
    const paths = piModelPaths(this.config.piDir);
    const info = await stat(paths.modelsPath, { bigint: true }).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
    const revision = info ? [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":") : "absent";
    // Do not refresh a registry already held by an accepted call. Only new
    // resolutions see changes to the on-disk catalog; auth remains SDK-owned.
    if (this.legacyRuntime?.revision !== revision)
      this.legacyRuntime = { revision, value: ModelRuntime.create(paths) };
    return this.legacyRuntime.value;
  }
  private managedModel(config: ModelConfiguration, snapshot: ManagedConnectionSnapshot, key: string) {
    if (this.managedRevision !== config.revision) {
      this.managedRuntimes.clear();
      this.managedRevision = config.revision;
    }
    const id = snapshot.record.id;
    const cached = this.managedRuntimes.get(id);
    if (cached?.key === key) return cached.value;
    // Never update credentials in a runtime held by an accepted actor.
    const value = createManagedModelRuntimeFromSnapshots([snapshot], config.context.defaultWindow).catch(() => {
      throw new AppError(503, "MODEL_SETTINGS_UNAVAILABLE", "无法初始化模型连接，请检查模型配置");
    });
    this.managedRuntimes.set(id, { key, value });
    return value;
  }
  async resolveModel(profileName: string, role?: Role, configuration?: ModelConfiguration, selected?: ExecutionModel, signal?: AbortSignal): Promise<ModelResolution> {
    signal?.throwIfAborted();
    const modelRole = role ?? (profileName === "main" || profileName === "taskLead" ? profileName : "worker");
    const roleName = { main: "Main", taskLead: "TaskLead", worker: "Worker" }[modelRole];
    const profile = await roleConfig(this.config, profileName);
    signal?.throwIfAborted();
    let global: ModelConfiguration;
    try {
      global = configuration ?? this.modelSettingsStore.read();
    } catch (error) {
      if (error instanceof AppError)
        throw new AppError(error.status, error.code, `${roleName}：${errorText(error)}`);
      throw error;
    }
    const context = global.context;
    const policyKey = context.autoCompact ? context.thresholdPercent : "off";
    const unavailable = () => new AppError(409, "EXECUTION_MODEL_UNAVAILABLE",
      `${roleName}：所选模型连接不可用或身份已改变，请检查连接配置`);
    if (selected?.source === "managed" || (!selected && global.defaultModelId)) {
      const id = selected?.connectionId ?? global.roles[modelRole] ?? global.defaultModelId;
      const connection = global.models.find(item => item.id === id);
      if (!connection || (selected && !executionModelsEqual(selected, managedExecutionModel(connection)))) throw unavailable();
      try {
        const snapshot = snapshotManagedConnection(connection);
        const key = modelConnectionKey(snapshot);
        const modelRuntime = await this.managedModel(global, snapshot, key);
        signal?.throwIfAborted();
        const model = modelRuntime.getModel(managedProviderId(connection), connection.modelId);
        if (!model) throw unavailable();
        return {
          profile, defaults: {}, modelRuntime, model: modelRole !== "worker" ? mainManagedModel(model) : model,
          key: [key, model.contextWindow, policyKey].join(":"), connection, requestKey: snapshot.requestKey, context,
        };
      } catch (error) {
        if (isManagedKeyError(error)) throw new AppError(error.status, error.code, `${roleName}：${error.message}`);
        if (selected) throw unavailable();
        throw error;
      }
    }
    // A stored Pi choice names the original provider/model. Do not consult
    // the role's current defaults or fall through to a managed connection.
    try {
      const defaults = selected ? {} : await readPiModelDefaults(this.config.piDir, `${roleName}：`);
      signal?.throwIfAborted();
      const provider = selected?.provider ?? profile.provider ?? this.override?.provider ?? defaults.defaultProvider;
      const modelId = selected?.modelId ?? profile.model ?? this.override?.model ?? defaults.defaultModel;
      const { model: original, modelRuntime } = await resolveLegacyModel(() => this.models(), provider, modelId, `${roleName}：`, signal);
      const model = original.contextWindow > 0 ? original : { ...original, contextWindow: context.defaultWindow };
      const resolution = { profile, defaults, modelRuntime, model, context,
        key: `legacy:${this.legacyRuntime?.revision ?? "external"}:${policyKey}:${model.provider}/${model.id}:${JSON.stringify(model)}` };
      if (selected && (modelRuntime.getError() || !executionModelsEqual(selected, executionModelReference(resolution)))) throw unavailable();
      return resolution;
    } catch (error) {
      if (selected) throw unavailable();
      throw error;
    }
  }
  async modelSettings(): Promise<ModelSettings> {
    const configuration = this.modelSettingsStore.read();
    const settings = this.modelSettingsStore.public(configuration);
    if (settings.source === "global") return settings;
    const effective = { ...settings.effective };
    await Promise.all((["main", "taskLead", "worker"] as const).map(async (role) => {
      try {
        const { model } = await this.resolveModel(role, role, configuration);
        effective[role] = { configured: true, model: `${model.provider}/${model.id}`, reason: null };
      } catch (error) { effective[role] = { configured: false, model: null, reason: errorText(error) }; }
    }));
    return { ...settings, effective, source: Object.values(effective).some((value) => value.configured) ? "legacy" : "unconfigured" };
  }
  async mainSettings(): Promise<MainSettings> {
    const thinkingLevel = (await loadSettings(this.config)).roles.main
      .thinkingLevel;
    try {
      const { model } = await this.resolveModel("main");
      const availableThinkingLevels = getSupportedThinkingLevels(model);
      const effectiveThinkingLevel = clampThinkingLevel(model, thinkingLevel);
      return {
        thinkingLevel,
        effectiveThinkingLevel,
        availableThinkingLevels,
        model: `${model.provider}/${model.id}`,
        reason: !model.reasoning
          ? "当前模型不支持调整思考强度"
          : effectiveThinkingLevel !== thinkingLevel
            ? `已保存 ${thinkingLevel}，当前模型实际使用 ${effectiveThinkingLevel}`
            : null,
      };
    } catch (error) {
      return {
        thinkingLevel,
        effectiveThinkingLevel: "off",
        availableThinkingLevels: [],
        model: null,
        reason:
          error instanceof AppError
            ? error.message
            : "无法读取模型能力，请检查服务端配置",
      };
    }
  }
  async taskLeadSettings(): Promise<TaskLeadSettings> {
    const thinkingLevel = (await loadSettings(this.config)).roles.taskLead.thinkingLevel;
    try {
      const { model } = await this.resolveModel("taskLead", "taskLead");
      const availableThinkingLevels = getSupportedThinkingLevels(model);
      const effectiveThinkingLevel = clampThinkingLevel(model, thinkingLevel);
      return {
        thinkingLevel, effectiveThinkingLevel, availableThinkingLevels,
        model: `${model.provider}/${model.id}`,
        reason: !model.reasoning ? "当前模型不支持调整思考强度"
          : effectiveThinkingLevel !== thinkingLevel
            ? `已保存 ${thinkingLevel}，当前模型实际使用 ${effectiveThinkingLevel}` : null,
      };
    } catch (error) {
      return { thinkingLevel, effectiveThinkingLevel: null, availableThinkingLevels: [], model: null,
        reason: error instanceof AppError ? error.message : "无法读取模型能力，请检查服务端配置" };
    }
  }
  async createActor(input: ActorInput): Promise<Actor> {
    const prepared = input.preparedModel ?? await this.resolveModel(input.role, input.role);
    const roleResources = input.resources ?? await this.resources.snapshot(input.role);
    const profile = prepared.profile;
    const localPath = (source: string) =>
      source.startsWith(".")
        ? resolve(dirname(this.config.settingsFile), source)
        : source;
    const settingsManager = SettingsManager.create(input.cwd, this.config.piDir);
    const harness = profile.harness
      ? localPath(profile.harness)
      : fileURLToPath(new URL(
          `../harness/${input.role === "taskLead" ? "task-lead" : input.role}/`,
          import.meta.url,
        ));
    const sharedAgentDir = join(this.config.dataDir, "agent");
    await mkdir(sharedAgentDir, { recursive: true });
    const manager = new DefaultPackageManager({
      cwd: input.cwd,
      agentDir: sharedAgentDir,
      settingsManager: SettingsManager.inMemory({
        packages: [
          harness,
          ...profile.packages.map((pkg) => typeof pkg === "string"
            ? localPath(pkg)
            : { ...pkg, source: localPath(pkg.source) }),
        ],
      }),
    });
    let resources: Awaited<ReturnType<typeof manager.resolve>>;
    try {
      resources = await manager.resolve(async () => "install");
      if (!resources.extensions.some(
        (item) => item.enabled && item.metadata.source === harness,
      ))
        throw new Error("主 Harness package 没有可加载的常驻认知 extension");
    } catch (error) {
      throw new AppError(
        400, "HARNESS_LOAD_FAILED",
        gitDiagnostic(`${input.role} Harness ${harness}: ${errorText(error)}`),
      );
    }
    // The selected Harness and explicit supplements join normal SDK discovery.
    const supplemental = (items: typeof resources.extensions) =>
      items
        .filter((item) => item.enabled && item.metadata.origin === "package")
        .map((item) => item.path);
    const selectedTargets = await Promise.all(roleResources.skillDirs.map(async (dir, i) => {
      const main = join(dir, "SKILL.md");
      const actual = await realpath(main).catch(() => undefined);
      if (!actual) return undefined;
      if (roleResources.skillIds[i]?.startsWith("S-x")) {
        const checked = await roleResources.resolveAcceptedExternalFile?.(roleResources.skillIds[i]!, "SKILL.md").catch(() => undefined);
        if (!checked || checked !== actual) return undefined;
      }
      return actual;
    }));
    const selectedSkills = loadSkills({
      cwd: input.cwd,
      agentDir: this.config.piDir,
      skillPaths: roleResources.skillDirs.flatMap((dir, i) => selectedTargets[i] ? [join(dir, "SKILL.md")] : []),
      includeDefaults: false,
    });
    const policy = prepared.context ?? defaultContext;
    let summaryReserve: number;
    let compacted = false;
    // SDK recovery can remove an attempt from the projection. Keep its
    // outcome until the corresponding reply has been settled.
    let lastAttempt: { message: AssistantMessage; retrying: boolean } | undefined;
    // One retry per input or real tool boundary, shared by the core tool
    // loop and AgentSession's post-turn compaction recovery.
    let consecutiveTruncations = 0;
    const recoveryExhausted = () => consecutiveTruncations >= 2;
    let compressionFailed = false;
    let budgetError: string | undefined;
    const memoryContext = this.memory && new MemoryContext(this.memory, input.role);
    let strategyParent: string | undefined;
    const loader = new RoleResourceLoader(settingsManager, {
      cwd: input.cwd,
      agentDir: this.config.piDir,
      extensionFactories: [pi => {
        // The SDK uses reserveTokens for two jobs. Only the trigger depends on
        // the percentage. Keep both regular and split summaries at their old cap.
        pi.on("session_before_compact", event => {
          const { preparation } = event;
          preparation.settings = { ...preparation.settings, reserveTokens: summaryReserve };
          if (event.reason !== "manual") {
            if (compacted || recoveryExhausted()) return { cancel: true };
            compacted = true;
            if (budgetError && !preservePendingInput(event)) return { cancel: true };
          }
        });
        if (memoryContext) pi.on("context", (event, ctx) => memoryContext.prepare(event, ctx.signal));
        pi.on("tool_call", async (event, ctx) => {
          // Nested calls enter this hook only after Pi validates the native
          // tool arguments. The earlier tool_execution_start can still fail.
          if (event.parentToolCallId && event.toolName === "report_progress" &&
              (event.input.firstAction != null || event.input.executionStrategy != null))
            return { block: true, reason: "实施策略须由 TaskLead 直接声明" };
          if (strategyParent && event.parentToolCallId === strategyParent && input.startStrategyAction) {
            const file = event.toolName === "edit" || event.toolName === "write"
              ? sdkToolPath(input.cwd, event.input.path) : undefined;
            await input.startStrategyAction(event.toolName, ctx.signal, file);
          }
          if (event.toolName === "powershell" && typeof event.input.command === "string") {
            event.input.command = `${bundledOpenSpecPowerShellPrefix()}\n${event.input.command}`;
          }
        });
      }],
      additionalExtensionPaths: supplemental(resources.extensions),
      additionalPromptTemplatePaths: supplemental(resources.prompts),
      additionalThemePaths: supplemental(resources.themes),
      // Only the role's explicit project selection is discoverable. Normal
      // user, project and package skills no longer bypass that selection.
      noSkills: true,
      skillsOverride: () => selectedSkills,
      agentsFilesOverride: (base) => {
        if (!roleResources.instruction.trim()) return base;
        const path = join(
          this.resources.root,
          "instructions",
          input.role,
          "AGENTS.md",
        );
        return {
          agentsFiles: [
            ...base.agentsFiles.filter((file) => file.path !== path),
            { path, content: roleResources.instruction },
          ],
        };
      },
    });
    await loader.reload();
    if (loader.getExtensions().errors.length)
      throw new AppError(
        400,
        "PACKAGE_LOAD_FAILED",
        gitDiagnostic(`${input.role} Harness ${harness}: ` + loader
          .getExtensions()
          .errors.map((e) => e.error)
          .join("\n")),
      );
    const { modelRuntime, model, requestKey } = prepared;
    summaryReserve = configureCompaction(settingsManager, model, policy);
    // A queued prompt can overlap the current turn. Keep its diagnostics separate.
    type CallDiagnostics = { key?: string; started: boolean };
    const diagnostics = new AsyncLocalStorage<CallDiagnostics>();
    const withModelErrors = async <T>(action: () => Promise<T>): Promise<T> => {
      const context: CallDiagnostics = { key: requestKey, started: false };
      try {
        return await diagnostics.run(context, action);
      } catch (error) {
        // Only setup and preflight failures have no request yet. Never refresh
        // OAuth or re-read a rotated key to format a completed request's error.
        let key = context.key;
        if (!context.started && !key && !modelRuntime.isUsingOAuth(model.provider)) {
          const legacy = await modelRuntime.getAuth(model).catch(() => undefined);
          key = legacy?.auth.apiKey;
        }
        const detail = key ? modelDiagnostic(errorText(error), key, prepared.connection?.apiKey) : "模型调用失败，请检查模型连接";
        // SDK errors may also carry request headers in a nested cause.
        if (error instanceof BackgroundModelFailure) throw new BackgroundModelFailure(detail);
        if (error instanceof AppError) throw new AppError(error.status, error.code, detail);
        if (error instanceof Error && error.name === "AbortError") throw new DOMException(detail, "AbortError");
        throw new AppError(502, "MODEL_FAILED", detail);
      } finally {
        context.started = false;
        context.key = undefined;
      }
    };
    const protectLegacyRequest = (headers: Headers) => {
      // The SDK may keep fetch callbacks for cache warming after the call ends.
      const context = diagnostics.getStore();
      if (!context?.started) return;
      context.key = headers.get("x-api-key") ?? headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    };
    const modelFetch = prepared.connection
      ? this.modelTransport.fetchFor(prepared.connection)
      : undefined;
    const uiSession = this.store.session(input.sessionId);
    const sessionDir = join(this.config.dataDir, "sessions");
    await mkdir(sessionDir, { recursive: true });
    if (input.persistConversation && uiSession.sdkSessionFile && this.config.projectId) {
      if (!isAbsolute(uiSession.sdkSessionFile)) throw new AppError(409, "SESSION_FILE_UNAVAILABLE", "会话文件不属于当前项目");
      within(sessionDir, uiSession.sdkSessionFile);
      if (await exists(uiSession.sdkSessionFile))
        await existingWithin(sessionDir, uiSession.sdkSessionFile);
    }
    const saved =
      input.persistConversation &&
      uiSession.sdkSessionFile &&
      (await exists(uiSession.sdkSessionFile));
    const sessionManager = saved
      ? SessionManager.open(uiSession.sdkSessionFile!, sessionDir, input.cwd)
      : SessionManager.create(input.cwd, sessionDir);
    let mainSkillOrigin: (signal?: AbortSignal) => MainSkillRequest | undefined = () => undefined;
    const sdkSkills = new Map(selectedSkills.skills.map(skill => [skill.filePath, skill]));
    const mainSkillSources: RoleResources["mainSkillSources"] = roleResources.mainSkillSources?.map(entry => {
      const sdkSkill = sdkSkills.get(join(entry.source.directory, "SKILL.md"));
      return { ...entry, indexed: !!sdkSkill && !sdkSkill.disableModelInvocation,
        invocation: sdkSkill ? (sdkSkill.disableModelInvocation ? "explicit_only" : "on_demand") : entry.invocation };
    });
    const { session } = await withModelErrors(async () => this.create({
      cwd: input.cwd,
      agentDir: this.config.piDir,
      modelRuntime,
      model,
      thinkingLevel:
        input.role === "main" || input.role === "taskLead"
          ? (await loadSettings(this.config)).roles[input.role].thinkingLevel
          : (input.thinkingLevel ?? "low"),
      sessionManager,
      settingsManager,
      resourceLoader: loader,
      customTools: input.role === "main" && input.mainSkillTools
        ? [...input.tools, ...input.mainSkillTools({ ...roleResources, mainSkillSources }, signal => mainSkillOrigin(signal))] : input.tools,
    }));
    await withModelErrors(() => session.bindExtensions({}));
    const finishTurn = session.agent.finishTurn;
    session.agent.finishTurn = async (turn, signal) => {
      const decision = await finishTurn?.(turn, signal);
      if (turn.message.stopReason === "length") {
        consecutiveTruncations++;
        if (recoveryExhausted()) return { action: "end" };
        // The SDK reissues truncated tool calls through the tool loop,
        // without an auto_retry_start event.
        if (lastAttempt && turn.toolResults.length && decision?.action !== "end")
          lastAttempt.retrying = true;
      }
      if (input.submission?.finishTurn(turn.toolResults)) {
        // This Worker owns one assignment. Do not start a post-run summary.
        session.settingsManager.applyOverrides({ compaction: { enabled: false } });
        return { action: "end" };
      }
      if (input.endWorkerWaitTurn?.()) {
        // The batch is already saved. Stop the outer SDK call as well as
        // the core turn. Runtime can resume any queued foreground input.
        void session.abort();
        return { action: "end" };
      }
      return decision || undefined;
    };
    if (input.submission) {
      // finishTurn ends the core loop. AgentSession separately honors queued
      // input and agent_before_settle. Let extensions finalize their entries
      // without re-opening this WorkItem or aborting its successful turn.
      const runner = session.extensionRunner;
      const emit = runner.emitBoundary.bind(runner);
      runner.emitBoundary = async (event, context) => {
        const result = await emit(event, context);
        if (event.type !== "agent_before_settle" || !input.submission?.closed) return result;
        session.clearQueue();
        return { ...result, continue: false };
      };
    }
    // Wrap this session only, preserving SDK request preparation and provider routing.
    const sdkStream = session.agent.streamFunction;
    // Keep authentication diagnostics out of SDK assistant entries as well as
    // public errors, without filtering the actual assistant message content.
    const cleanDiagnostics = requestKey ? modelStreamDiagnostics(requestKey, prepared.connection?.apiKey) : undefined;
    const streamFunction: typeof sdkStream = cleanDiagnostics ? (...args) =>
      protectModelStream(args[0], () => sdkStream(...args), cleanDiagnostics) : sdkStream;
    let transportAbort = new AbortController();
    let transportActive = false;
    let callPurpose: ModelAttemptPurpose = "unknown";
    if (input.startStrategyAction) {
      const before = session.agent.beforeToolCall;
      session.agent.beforeToolCall = async (context, signal) => {
        const calls = context.assistantMessage.content.filter(part => part.type === "toolCall");
        const declaration = calls.find(part => part.name === "report_progress" &&
          (part.arguments?.executionStrategy != null || part.arguments?.goalRevision != null || part.arguments?.firstAction != null));
        // Pi may reject malformed arguments before this hook and continue
        // with sibling calls. Only the nested action can accompany a decision.
        if (declaration && (calls.length !== 1 || callPurpose !== "background"))
          return { block: true, reason: "后台策略与首个动作须合为一次 report_progress 调用，不能并列调用" };
        const prior = await before?.(context, signal);
        if (prior?.block) return prior;
        strategyParent = declaration?.id;
        return prior;
      };
    }
    let failedStream: ModelStreamFailure | undefined;
    let modelActivity: ModelActivityCollector | undefined;
    let monitor: ExecutionMonitorCollector | undefined;
    let mainHandoff: RunHandoff | undefined;
    let currentMainUser: UserMessage | undefined;
    let skillWakeInput: UserMessage | undefined;
    let skillProjected = false;
    let skillContinuationContent: UserMessage["content"] | undefined;
    const requestHandoffs = new WeakMap<AbortSignal, RunHandoff>();
    session.agent.streamFunction = (model, context, options) => {
      input.submission?.checkGeneration();
      const controller = transportAbort;
      const signal = options?.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
      const sdkSignal = options?.signal;
      const turn = !!sdkSignal && sdkSignal === session.agent.signal;
      const handoff = turn ? requestHandoffs.get(sdkSignal) : undefined;
      if (turn) requestHandoffs.delete(sdkSignal);
      const requestFetch = modelFetch ?? options?.fetch;
      if (modelActivity && failedStream && (turn ? !modelActivity.willRetryTurn : transportActive)) {
        return blockedModelStream(model, failedStream, signal.aborted);
      }
      if (signal.aborted) return localModelError(model, "Model call cancelled", true);
      const skillContent = turn && currentMainUser && currentMainUser === skillWakeInput ? skillContinuationContent : undefined;
      if (skillContent) {
        const i = context.messages.findLastIndex(isMainSkillWake);
        const wake = context.messages[i];
        if (wake?.role !== "user") return localModelError(model, "Main Skill continuation input unavailable");
        // Only the provider projection carries the materials, including for
        // budget checks. SDK history and compaction never retain the body.
        context = { ...context, messages: context.messages.flatMap((message, index) => index === i
          ? [{ ...wake, content: skillContent }] : isMainSkillWake(message) ? [] : [message]) };
      } else if (input.role === "main" && context.messages.some(isMainSkillWake)) {
        context = { ...context, messages: context.messages.filter(message => !isMainSkillWake(message)) };
      }
      if (turn) {
        const { exhausted, reached } = requestBudget(model, context, policy.thresholdPercent);
        const enabled = settingsManager.getCompactionEnabled();
        // Threshold checks in the SDK can run before user/steering input joins
        // the request, and use a different estimate after a context edit.
        if (enabled && !compacted && (exhausted || (reached &&
          hasCompactableHistory(session.sessionManager, settingsManager.getCompactionKeepRecentTokens(model))))) {
          budgetError = exhausted ? "上下文空间不足，未能完成压缩" : "达到压缩阈值，上下文压缩未完成";
          return localModelError(model, localOverflow);
        }
        if (exhausted) {
          budgetError = !enabled ? "上下文空间不足，自动压缩已关闭"
            : compressionFailed ? "上下文空间不足，未能完成压缩" : "压缩后上下文空间仍不足";
          return localModelError(model, budgetError);
        }
        budgetError = undefined;
      }
      if (skillContent) skillProjected = true;
      // Legacy auth can change during a continuation or retry. Observe the
      // SDK's prepared auth without fetching credentials a second time.
      const diagnostic = prepared.connection ? undefined : diagnostics.getStore();
      if (diagnostic) {
        diagnostic.started = true;
        diagnostic.key = options?.apiKey;
      }
      const protectRequest = diagnostic && !modelRuntime.isUsingOAuth(model.provider) ? protectLegacyRequest : undefined;
      const requestMemory = turn && memoryContext?.take(sdkSignal);
      const delivery = requestMemory && observeMemory(requestMemory, evidence => this.store.memoryHistory.record(record, evidence));
      const observeMain = !!handoff?.onMainResponseHeaders;
      const sdkSessionId = observeMain ? session.sessionManager.getSessionId() : undefined;
      const run = (requestSignal: AbortSignal, progress?: (state: ModelTransportProgress) => void,
        providerEvent?: (data: unknown) => void) => streamFunction(model, context, {
        ...options,
        onPayload: delivery ? async (payload, currentModel) => {
          const result = await options?.onPayload?.(payload, currentModel);
          return delivery.prepare(result === undefined ? payload : result);
        } : options?.onPayload,
        onResponse: delivery ? (response, currentModel) => {
          if (response.status >= 200 && response.status < 300) delivery.confirm();
          return options?.onResponse?.(response, currentModel);
        } : options?.onResponse,
        onProviderStreamEvent: providerEvent || delivery || monitor ? (data, currentModel) => {
          if (delivery) delivery.confirm();
          monitor?.observeProviderEvent(model.api, data);
          providerEvent?.(data);
          return options?.onProviderStreamEvent?.(data, currentModel);
        } : options?.onProviderStreamEvent,
        signal: requestSignal,
        // Provider client timeouts cover the entire fetch, including our 503
        // waits. Keep that outer timer from ending a long outage; cancellation
        // remains controlled by the execution signal.
        timeoutMs: 2_147_483_647,
        fetch: modelRetryFetch((state) => {
          if (transportActive && !signal.aborted) input.onModelAvailability?.(state);
        }, requestFetch, options?.timeoutMs, observeMain ? state => {
          progress?.(state);
          if (state !== "response_headers" || !handoff?.onMainResponseHeaders || !transportActive || requestSignal.aborted) return;
          const notify = handoff.onMainResponseHeaders;
          handoff.onMainResponseHeaders = undefined;
          try {
            notify({ model, apiKey: requestKey ?? options?.apiKey, fetch: requestFetch,
              executionId: record.id, sdkSessionId: sdkSessionId! });
          } catch { /* Naming cannot affect the Main response stream. */ }
        } : progress, protectRequest),
      });
      if (!modelActivity) return run(signal);
      const purpose = turn ? callPurpose : session.isCompacting ? "compaction" : "summary";
      const intervene = this.streamIntervention && turn && (purpose === "background" || purpose === "delegation");
      return observeModelStream({
        model, parentSignal: signal, attempt: modelActivity.startAttempt(purpose, turn), intervene, run,
        submission: turn ? input.submission : undefined,
        settled: outcome => {
          if (!turn) return;
          failedStream = intervene && (outcome === "stalled" || outcome === "repeated" || outcome === "disconnect" || outcome === "invalid_arguments")
            ? outcome : undefined;
        },
      });
    };
    // AgentSession expands references and constructs new SDK user objects.
    // Bind the actual object at dispatch; identical prompts remain distinct.
    const submission = new AsyncLocalStorage<{
      userId?: string; started?: boolean; cancelled?(): boolean; supplement?: boolean; skillWake?: boolean;
      beforeStart(): Promise<void>;
    }>();
    let mainRunFinished: Promise<void> | undefined;
    const inputIds = new WeakMap<object, string>();
    const heldInputs: UserMessage[] = [];
    // SDK peek returns the selected steering batch, or the follow-up batch
    // when steering is empty. Only tagged ordinary inputs belong to this stop.
    const holdQueuedInputs = () => {
      const batch = session.agent.peekQueuedMessages();
      if (!batch.some(message => inputIds.has(message))) return;
      session.agent.clearSteeringQueue();
      for (const message of batch) {
        if (message.role === "user" && inputIds.has(message)) heldInputs.push(message);
        else session.agent.steer(message);
      }
    };
    if (input.role === "main") {
      session.agent.steeringMode = "all";
      const prompt = session.agent.prompt.bind(session.agent);
      session.agent.prompt = async (message, images?: ImageContent[]) => {
        if (typeof message === "string") return prompt(message, images);
        const dispatch = submission.getStore();
        const batch = Array.isArray(message) ? message : [message];
        const index = batch.findIndex(row => row.role === "user");
        const user = batch[index];
        if (dispatch?.started && dispatch.skillWake && user?.role === "user") {
          if (dispatch.cancelled?.()) throw new DOMException("Main Skill continuation stopped", "AbortError");
          skillWakeInput = user;
        }
        if (dispatch?.started && dispatch.userId && user?.role === "user") {
          await dispatch.beforeStart();
          inputIds.set(user, dispatch.userId);
          if (dispatch.cancelled?.()) {
            if (dispatch.supplement) heldInputs.push(user);
            throw new DOMException("Main input stopped", "AbortError");
          }
          if (heldInputs.length) message = [...batch.slice(0, index), ...heldInputs.splice(0), ...batch.slice(index)];
        }
        return submission.exit(() => prompt(message));
      };
      mainSkillOrigin = signal => {
        const message = currentMainUser;
        const requestId = message && inputIds.get(message);
        if (!requestId || !transportActive || transportAbort.signal.aborted || signal?.aborted) return;
        const sdkSessionFile = session.sessionManager.getSessionFile();
        // Identity (not text or the latest UI message) binds the actual SDK entry.
        const source = session.sessionManager.getBranch().findLast(row => row.type === "message" && row.message === message);
        if (sdkSessionFile && source) return { requestId, sdkEntryId: source.id, sdkSessionFile };
      };
      const steer = session.agent.steer.bind(session.agent);
      session.agent.steer = message => {
        const dispatch = submission.getStore();
        if (dispatch?.userId && message.role === "user") {
          inputIds.set(message, dispatch.userId);
          if (dispatch.cancelled?.()) {
            if (dispatch.supplement) heldInputs.push(message);
            return;
          }
          for (const held of heldInputs.splice(0)) steer(held);
        }
        steer(message);
      };
    }
    const leadInput = new AsyncLocalStorage<{ foreground: boolean; start?: () => void }>();
    const foregroundInputs = new WeakSet<object>();
    if (input.role === "taskLead") {
      const convert = session.agent.convertToLlm.bind(session.agent);
      session.agent.convertToLlm = messages =>
        convert(messages.filter(message => message.role !== "custom" || message.customType !== queuedInputWake));
      const steer = session.agent.steer?.bind(session.agent);
      const followUp = session.agent.followUp?.bind(session.agent);
      if (steer) session.agent.steer = message => {
        if (leadInput.getStore()?.foreground && message.role === "user") foregroundInputs.add(message);
        steer(message);
      };
      if (followUp) session.agent.followUp = message => {
        if (leadInput.getStore()?.foreground && message.role === "user") foregroundInputs.add(message);
        followUp(message);
      };
    }
    const record: Execution = {
      id: newId(
        input.role === "worker" ? "W" : input.role === "main" ? "M" : "L",
      ),
      taskId: input.taskId,
      sessionId: input.sessionId,
      role: input.role,
      name: input.name,
      model: `${session.model?.provider ?? "unknown"}/${session.model?.id ?? "unknown"}`,
      thinkingLevel: session.thinkingLevel,
      status: "running",
      assignment: "",
      result: null,
      createdAt: now(),
      updatedAt: now(),
    };
    this.store.putExecution(record);
    let workerActivity: WorkerActivityCollector | undefined;
    if (input.taskId && input.role !== "main") {
      const owner = { taskId: input.taskId, executionId: record.id };
      workerActivity = new WorkerActivityCollector(this.store.modelActivity, owner,
        () => this.store.saveWorkerActivity(owner.taskId, owner.executionId, workerActivity!.read()));
      modelActivity = new ModelActivityCollector(this.store.modelActivity, owner,
        () => this.store.saveWorkerActivity(owner.taskId, owner.executionId, workerActivity!.read()));
    }
    // Main is not part of any task ledger. TaskLead/Worker usage is captured
    // from the entries appended after the saved-session baseline.
    const usageModel = session.model ?? model;
    const projectUsage = new ProjectUsageCollector(this.store, record.id, input.taskId,
      { provider: usageModel.provider, modelId: usageModel.id, api: usageModel.api, baseUrl: usageModel.baseUrl },
      { getEntries: () => session.sessionManager.getEntries(), getSessionId: () => session.sessionManager.getSessionId() });
    monitor = input.taskId
      ? new ExecutionMonitorCollector(this.store, record, {
          getEntries: () => session.sessionManager.getEntries(),
          getSessionId: () => session.sessionManager.getSessionId(),
          getContextUsage: () => session.getContextUsage(),
        })
      : undefined;
    // SDK setModel appends model_change directly to SessionManager (it does
    // not emit entry_appended for that entry). Capture the live endpoint at
    // that exact boundary, before subsequent calls can change it again.
    const appendModelChange = session.sessionManager.appendModelChange.bind(session.sessionManager);
    session.sessionManager.appendModelChange = (provider, modelId) => {
      const id = appendModelChange(provider, modelId);
      const current = session.model;
      if (current && current.provider === provider && current.id === modelId)
        projectUsage.modelChanged(id, { provider, modelId, api: current.api, baseUrl: current.baseUrl });
      return id;
    };
    const sampleProjectUsage = () => {
      try { projectUsage.sample(); }
      catch (error) { console.error("Project usage sampling failed:", error); }
    };
    const saveSession = () => {
      const file = session.sessionManager.getSessionFile();
      if (input.persistConversation && file)
        this.store.patchSession(input.sessionId, { sdkSessionFile: file });
    };
    const context = {
      taskId: input.taskId,
      sessionId: input.sessionId,
      actorId: record.id,
      role: input.role,
      model: record.model,
    };
    let reply: ReplyActivity | undefined;
    let replyMessageId: string | undefined;
    let anchorUserMessageId: string | undefined;
    let segment: ReplySegment | undefined;
    let textStarted = false;
    const chatDelta = (text: string) => {
      if (input.role !== "worker")
        this.store.delta({ sessionId: input.sessionId, actorId: record.id, segment, text });
    };
    const beginReply = () => {
      replyMessageId = undefined;
      textStarted = false;
      reply = { id: newId("reply"), sessionId: input.sessionId, thinkingLevel: session.thinkingLevel ?? null, status: "running", events: [] };
      addReplyEvent("started");
    };
    const finishReply = (status: "completed" | "failed" | "paused", reason?: ReplyFailureReason) => {
      if (!reply) return;
      // A stopped stream may have produced public text before message_end.
      const live = segment && this.store.currentChatText(input.sessionId);
      const unfinished = live && live.segment?.id === segment?.id ? live.text : "";
      let messageId = replyMessageId;
      if (!messageId || unfinished) {
        messageId = this.store.message(input.sessionId, "assistant", unfinished, {
          taskId: input.taskId, ...(segment && { id: segment.id, anchorUserMessageId: segment.anchorUserMessageId }),
        }, { actorId: record.id, role: input.role, model: record.model }).id;
      }
      const final = { ...reply, status, events: [...reply.events, { kind: status, ...(reason && { reason }) }] };
      const message = this.store.attachReplyActivity(messageId, input.sessionId, final);
      this.store.replyActivity({ ...final, message });
      reply = undefined;
    };
    const adoptMainInput = (nextId: string | undefined) => {
      if (nextId === anchorUserMessageId) return;
      const reason = lastAttempt?.message.stopReason;
      const failed = reason === "error" || reason === "length";
      if (reason === "aborted" || (!lastAttempt?.retrying && (failed || replyMessageId))) {
        if (failed) {
          const failedRecovery = reason === "error" && consecutiveTruncations > 0;
          finishReply("failed", failedRecovery ? "recovery_error" : reason);
        } else finishReply(reason === "aborted" ? "paused" : "completed");
        beginReply();
      } else if (reply) {
        // Keep one activity through recovery, but leave any saved partial
        // text on its original input. The new segment owns the final status.
        replyMessageId = undefined;
        textStarted = false;
        reply = { ...reply, segment: undefined };
        if (!nextId) this.store.replyActivity(reply);
      }
      lastAttempt = undefined;
      segment = undefined;
      anchorUserMessageId = nextId;
    };
    const beginSegment = () => {
      if (!anchorUserMessageId || segment || !reply) return;
      segment = { id: newId("msg"), anchorUserMessageId, createdAt: now() };
      reply = { ...reply, segment };
      this.store.replyActivity(reply);
    };
    const addReplyEvent = (kind: ReplyActivityKind, tool?: ReplyTool) => {
      if (!reply) return;
      reply = { ...reply, events: [...reply.events, { kind, ...(tool ? { tool } : {}) }] };
      this.store.replyActivity(reply);
    };
    const reportCompaction = (kind: CompactionActivity) => {
      if (!transportActive || transportAbort.signal.aborted) return;
      if (input.role === "worker") {
        this.store.event({ ...context, kind: "agent", summary: compactionLabels[kind], data: { compaction: kind } });
      } else addReplyEvent(kind);
    };
    const toolCategory = (name: string): ReplyTool => {
      if (["read", "read_scope"].includes(name)) return "read";
      if (["write", "edit"].includes(name)) return "write";
      if (["bash"].includes(name)) return "command";
      if (["grep", "find", "ls"].includes(name)) return "search";
      return "other";
    };
    let messageOutput: ActivityOutput | undefined;
    let messageActivityId: string | undefined;
    // A repeated message_end callback must not invent a second activity or a
    // second settled fact for the same assistant body.
    let settledBody: { activityId: string; text: string } | undefined;
    const settledActivityIds = new Set<string>();
    const outputs = new Map<string, ActivityOutput>();
    const leadToolsInFlight = new Set<string>();
    const writeCalls = new Map<string, string>();
    const hiddenTools = new Set(["read_scope", "get_task", "list_tasks", "read_memory", "propose_memory", "search_skills", "propose_skill_action"]);
    const startMessage = () => {
      messageOutput?.flush();
      messageActivityId = input.taskId ? newId("msg") : undefined;
      messageOutput = input.taskId && messageActivityId
        ? new ActivityOutput(this.store, context, "message", "公开消息", {
            activityId: messageActivityId,
            logOnly: true,
            messageStreaming: true,
          })
        : undefined;
      settledBody = undefined;
    };
    const flushOutputs = () => {
      messageOutput?.flush();
      messageOutput = undefined;
      for (const output of outputs.values()) output.flush();
      outputs.clear();
      writeCalls.clear();
    };
    const skillReadCalls = new Map<string, string>();
    const skillPrompts = new Map<string, SkillPrompt>();
    const onEvent = (event: AgentSessionEvent) => {
      switch (event.type) {
        case "agent_end":
          if (input.submission?.closed) session.clearQueue();
          break;
        case "compaction_start":
          // The SDK checks the previous turn after handling/queueing input,
          // but before it signals that this prompt has started.
          if (event.reason !== "manual") leadInput.getStore()?.start?.();
          if (recoveryExhausted() && event.reason !== "manual") break;
          modelActivity?.startCompaction();
          reportCompaction("compaction_start");
          break;
        case "compaction_end":
          if (recoveryExhausted() && event.reason !== "manual") break;
          // Summary failures can contain the full provider response. Publish
          // only the failure category, never the raw error or summary.
          if (!event.aborted) {
            compressionFailed = !event.result;
            if (lastAttempt && event.willRetry && event.result) lastAttempt.retrying = true;
            const incomplete = event.errorMessage?.endsWith("generation hit the token cap and the summary is incomplete");
            reportCompaction(event.result ? "compaction_done" : incomplete ? "compaction_limit" : "compaction_failed");
          }
          modelActivity?.finishCompaction(event.aborted ? "cancelled" : event.result ? "completed" : "failed");
          break;
        case "auto_retry_start":
          if (lastAttempt) lastAttempt.retrying = true;
          modelActivity?.scheduleRetry(false);
          break;
        case "auto_retry_end":
          if (lastAttempt) lastAttempt.retrying = false;
          modelActivity?.finishRetry(false);
          break;
        case "summarization_retry_scheduled": modelActivity?.scheduleRetry(true); break;
        case "summarization_retry_finished": modelActivity?.finishRetry(true); break;
        case "message_start":
          if (input.role === "main" && event.message.role === "user") {
            currentMainUser = event.message;
            adoptMainInput(event.message === skillWakeInput ? mainHandoff?.mainSkill?.request.requestId : inputIds.get(event.message));
          }
          // The SDK emits a synthetic failed result for every tool in a
          // length-truncated message. No tool actually ran in this case.
          if (event.message.role === "user" ||
              (event.message.role === "toolResult" && lastAttempt?.message.stopReason !== "length")) {
            consecutiveTruncations = 0;
            compacted = false;
            compressionFailed = false;
          }
          if (foregroundInputs.has(event.message)) callPurpose = "foreground";
          break;
      }
      if (event.type === "agent_settled") {
        skillPrompts.clear();
        skillReadCalls.clear();
      }
      if (input.taskId && input.role !== "main") {
        if (event.type === "tool_execution_start" && event.toolName === "read") {
          const path = event.args.path ?? event.args.file_path;
          if (typeof path === "string") skillReadCalls.set(event.toolCallId, path);
        }
        if (event.type === "message_end" && event.message.role === "user") {
          const message = event.message;
          const text = typeof message.content === "string" ? message.content : message.content.filter(part => part.type === "text").map(part => part.text).join("");
          const prompt = skillPrompts.get(text);
          if (prompt) queueMicrotask(() => {
            const entry = session.sessionManager.getEntries().find(entry => entry.type === "message" && entry.message === message);
            if (skillPrompts.get(text) === prompt) skillPrompts.delete(text);
            if (!entry) return;
            const eventKey = `${prompt.source}:${prompt.source === "delegation" ? record.id : input.sessionId}:${entry.id}`;
            for (const skill of prompt.skills) this.store.recordSkillUsage(input.taskId!, eventKey, skill, prompt.source, record);
          });
        }
        if (event.type === "message_end" && event.message.role === "toolResult" && event.message.toolName === "read") {
          const message = event.message;
          const path = skillReadCalls.get(message.toolCallId);
          skillReadCalls.delete(message.toolCallId);
          const text = message.content.filter(part => part.type === "text").map(part => part.text).join("");
          // The read tool can succeed while returning only a diagnostic for an
          // oversized first line, rather than any file content.
          if (path && !message.isError && text.trim() && !/^\[Line \d+ is .+ exceeds .+ limit\. Use bash:/.test(text)) queueMicrotask(() => {
            void (async () => {
              if (!session.sessionManager.getEntries().some(entry => entry.type === "message" && entry.message === message)) return;
              const actual = await realpath(resolve(input.cwd, path)).catch(() => undefined);
              if (!actual) return;
              for (let i = 0; i < roleResources.skillDirs.length; i++) {
                const main = join(roleResources.skillDirs[i]!, "SKILL.md");
                if (!selectedTargets[i] || selectedTargets[i] !== actual || await realpath(main).catch(() => undefined) !== actual) continue;
                const id = roleResources.skillIds[i]!;
                if (id.startsWith("S-x") && await roleResources.resolveAcceptedExternalFile?.(id, "SKILL.md").catch(() => undefined) !== actual) continue;
                const skill = selectedSkills.skills.find(item => item.filePath === main);
                if (skill) this.store.recordSkillUsage(input.taskId!, `read:${input.sessionId}:${message.toolCallId}`, { id: roleResources.skillIds[i]!, name: skill.name }, "read", record);
              }
            })().catch(error => console.error("Skill read recording failed:", error));
          });
        }
      }
      saveSession();
      // `message_end` is public before the SDK appends its entry, so sample on
      // a coalesced microtask that reads the final entry list.
      if (
        event.type === "message_end" ||
        event.type === "turn_end" ||
        event.type === "entry_appended" ||
        event.type === "compaction_end" ||
        event.type === "agent_settled"
      )
        {
          monitor?.schedule();
          queueMicrotask(sampleProjectUsage);
        }
      if (event.type === "message_end" && event.message.role === "toolResult" && event.message.toolName === "read_memory" && !event.message.isError && this.memory) {
        const message = event.message;
        queueMicrotask(() => {
          try {
            const accepted = session.sessionManager.getEntries().find(entry => entry.type === "message" && entry.message === message);
            if (!accepted) return;
            const text = message.content.filter(part => part.type === "text").map(part => part.text).join("");
            const raw = JSON.parse(text);
            const fields = memoryCreateSchema.parse({ role: raw.role, scope: raw.scope, type: raw.type, title: raw.title, content: raw.content });
            if ((input.role !== "main" && fields.role !== input.role) || typeof raw.id !== "string" || !Number.isInteger(raw.version) || typeof raw.createdAt !== "string" || typeof raw.updatedAt !== "string") return;
            this.store.memoryHistory.record(record, {
              status: "read", sdkEntryId: accepted.id, callId: message.toolCallId,
              entry: { ...fields, id: raw.id, version: raw.version, createdAt: raw.createdAt, updatedAt: raw.updatedAt },
            });
          } catch { console.error("Could not save memory read evidence"); }
        });
      }
      if (event.type === "message_start" && event.message.role === "assistant")
        startMessage();
      if (
        event.type === "message_update" &&
        event.assistantMessageEvent.type === "text_delta"
      ) {
        beginSegment();
        if (!textStarted && event.assistantMessageEvent.delta) {
          textStarted = true;
          addReplyEvent("text");
        }
        if (input.taskId && !messageOutput) startMessage();
        messageOutput?.append(event.assistantMessageEvent.delta);
        chatDelta(event.assistantMessageEvent.delta);
      }
      if (event.type === "tool_execution_start") {
        if (input.role === "taskLead") leadToolsInFlight.add(event.toolCallId);
        workerActivity?.toolStart(event.toolCallId, event.toolName);
        if (input.onWorkerWrite && (event.toolName === "edit" || event.toolName === "write") &&
            session.getAllTools().some(t => t.name === event.toolName && t.sourceInfo.source === "builtin")) {
          const path = sdkToolPath(input.cwd, event.args.path ?? event.args.file_path);
          if (path) writeCalls.set(event.toolCallId, path);
        }
        addReplyEvent("tool_start", toolCategory(event.toolName));
        messageOutput?.flush();
        const action = event.toolName === "propose_memory" ? event.toolName : toolAction(event.toolName, event.args);
        const prototypeRead = event.toolName === "read" &&
          readsPrototypeFile(this.config.dataDir, input.cwd, event.args.path ?? event.args.file_path);
        if (!prototypeRead && !hiddenTools.has(event.toolName) &&
            !(event.toolName === "report_progress" && event.args.firstAction != null))
          outputs.set(
            event.toolCallId,
            new ActivityOutput(
              this.store,
              context,
              "tool",
              `${event.toolName} · 输出`,
              { activityId: event.toolCallId, toolName: event.toolName },
            ),
          );
        this.store.event({
          ...context,
          kind: "tool",
          summary: action,
          data: {
            activityId: event.toolCallId,
            toolName: event.toolName,
            phase: "start",
          },
        });
      }
      if (event.type === "tool_execution_update")
        outputs.get(event.toolCallId)?.snapshot(toolText(event.partialResult));
      if (event.type === "tool_execution_end") {
        if (event.toolCallId === strategyParent) strategyParent = undefined;
        leadToolsInFlight.delete(event.toolCallId);
        workerActivity?.toolEnd(event.toolCallId);
        const written = writeCalls.get(event.toolCallId);
        writeCalls.delete(event.toolCallId);
        if (written && !event.isError) input.onWorkerWrite?.(written);
        addReplyEvent(event.isError ? "tool_error" : "tool_end", toolCategory(event.toolName));
        const output = outputs.get(event.toolCallId);
        output?.complete(toolText(event.result));
        outputs.delete(event.toolCallId);
        this.store.event({
          ...context,
          kind: event.isError ? "error" : "tool",
          summary: `${event.toolName} · ${event.isError ? "失败" : "完成"}`,
          data: {
            activityId: event.toolCallId,
            toolName: event.toolName,
            phase: "end",
            streamed: output?.emitted,
            ...(output
              ? { output: toolText(event.result).slice(-16_000) }
              : {}),
          },
        });
      }
      if (event.type === "message_end" && event.message.role === "assistant") {
        if (transportActive) lastAttempt = { message: event.message, retrying: false };
        const text = event.message.content
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n");
        // Ignore a repeated end callback for the same body (same text, no
        // message_start in between) so it cannot create a new activityId.
        if (
          input.taskId &&
          text &&
          !messageOutput &&
          settledBody?.text === text &&
          settledActivityIds.has(settledBody.activityId)
        )
          return;
        if (input.taskId && text && !messageOutput?.received) {
          if (!messageOutput) startMessage();
          messageOutput?.append(text);
        }
        messageOutput?.flush();
        const hideFromLog = messageOutput?.emitted;
        const activityId = messageOutput ? messageActivityId : undefined;
        messageOutput = undefined;
        // Record the classification fact once, after the final body chunk, so
        // readers can settle the existing activity in place. The fact carries
        // no copy of the body.
        if (input.taskId && text && activityId && !settledActivityIds.has(activityId)) {
          const messageSettled = event.message.content.some(
            (part) => part.type === "toolCall",
          )
            ? "narration" as const
            : "public" as const;
          const oversized =
            text.length > OVERSIZED_TEXT_LENGTH ||
            event.message.stopReason === "length";
          settledActivityIds.add(activityId);
          settledBody = { activityId, text };
          this.store.event({
            ...context,
            kind: "message",
            summary: "消息落定",
            data: {
              activityId,
              phase: "settled",
              messageSettled,
              textLength: text.length,
              oversized,
              hideFromLog: true,
              logOnly: true,
            },
          });
        }
        if (text && input.role !== "worker") {
          beginSegment();
          const message = this.store.message(
            input.sessionId,
            "assistant",
            text,
            {
              taskId: input.taskId,
              ...(segment && { id: segment.id, anchorUserMessageId: segment.anchorUserMessageId }),
            },
            {
              actorId: record.id,
              role: input.role,
              model: record.model,
              hideFromLog,
            },
          );
          replyMessageId = message.id;
          if (reply) this.store.replyActivity({ ...reply, message });
          segment = undefined;
        }
      }
    };
    if (input.role === "main") {
      const prepareRequest = session.agent.prepareRequest;
      session.agent.prepareRequest = async (request, signal) => {
        // All queued user events have now arrived. Allocate one position for
        // this request, even when the provider takes time to emit a first token.
        if (!replyMessageId || reply?.segment?.anchorUserMessageId !== anchorUserMessageId) beginSegment();
        const handoff = mainHandoff;
        const preparedRequest = await prepareRequest?.(request, signal);
        if (signal && handoff?.onMainResponseHeaders && handoff.userMessageId &&
            (preparedRequest?.context ?? request.context).messages.some(message => inputIds.get(message) === handoff.userMessageId)) {
          // The SDK's canonical request still has the actual user objects;
          // context extensions clone them before reaching streamFunction.
          requestHandoffs.set(signal, handoff);
        }
        return preparedRequest ?? undefined;
      };
    }
    const unsubscribe = session.subscribe(onEvent);
    let abortRevision = 0;
    let disposed = false;
    // Serialize only startup/preflight, not the lifetime of an SDK run. The
    // SDK itself queues subsequent prompts once preflight has started it.
    let starting: Promise<void> | undefined;
    let settleLeadTurn: (() => void) | undefined;
    const beginRun = (text: string, purpose: ModelAttemptPurpose) => {
      if (transportAbort.signal.aborted) transportAbort = new AbortController();
      transportActive = true;
      lastAttempt = undefined;
      budgetError = undefined;
      compacted = false;
      compressionFailed = false;
      record.result = null;
      callPurpose = purpose;
      failedStream = undefined;
      record.assignment = (input.publicAssignment ?? text).slice(0, 3000);
      record.status = "running";
      record.updatedAt = now();
      record.thinkingLevel = session.thinkingLevel;
      monitor?.startRun();
      workerActivity?.start();
      segment = undefined;
      anchorUserMessageId = undefined;
      currentMainUser = undefined;
      if (input.role !== "worker") beginReply();
      this.store.putExecution(record, input.implementationWorker);
    };
    const finishRun = () => {
      transportActive = false;
      consecutiveTruncations = 0;
      lastAttempt = undefined;
      if (reply) finishReply(record.status === "running" ? "failed" : record.status);
      flushOutputs();
      monitor?.finishRun();
      workerActivity?.finish();
      sampleProjectUsage();
      saveSession();
      record.updatedAt = now();
      this.store.putExecution(record);
    };
    const modelFailure = (message: string) => callPurpose === "background" && !leadToolsInFlight.size
      ? new BackgroundModelFailure(message) : new AppError(502, "MODEL_FAILED", message);
    const resultOfRun = () => {
      const last = lastAttempt?.message;
      if (last?.stopReason === "error")
        throw modelFailure(budgetError ?? last.errorMessage ?? "模型调用失败");
      if (last?.stopReason === "length" && recoveryExhausted())
        throw modelFailure("模型连续输出被截断，本轮未完成");
      if (last?.stopReason === "length")
        throw modelFailure(compressionFailed
          ? "模型回复被截断，上下文压缩失败" : "模型回复达到输出上限，本轮未完成");
      if (last?.stopReason === "aborted")
        throw new DOMException("Agent execution aborted", "AbortError");
      const result = last?.content.filter(part => part.type === "text")
        .map(part => part.text).join(input.submission ? "\n" : "") ?? "";
      record.status = "completed";
      if (!input.submission) record.result = result;
      return result;
    };
    const failedRun = (error: unknown) => {
      record.status = error instanceof Error && error.name === "AbortError" ? "paused" : "failed";
    };
    const runLead = async (
      text: string | undefined,
      behavior: "steer" | "followUp" = "followUp",
      images?: ImageContent[],
      handoff?: () => void,
      background?: boolean,
    ) => {
      const revision = abortRevision;
      const checkAbort = () => {
        if (revision !== abortRevision) throw new DOMException("Agent execution aborted", "AbortError");
      };
      while (starting) await starting;
      checkAbort();
      if (text === undefined && (!session.isIdle || !session.pendingMessageCount)) return "";
      const purpose = input.goalUpdate ? "goal_update" : background ? "background" : "foreground";
      if (text !== undefined && !handoff && !session.isIdle) {
        await leadInput.run({ foreground: purpose === "foreground" }, () => behavior === "steer"
          ? session.steer(text, images) : session.followUp(text, images));
        return "";
      }
      let releaseStart: (() => void) | undefined;
      if (session.isIdle) starting = new Promise<void>(resolve => { releaseStart = resolve; });
      const release = () => {
        if (!releaseStart) return;
        starting = undefined;
        releaseStart();
        releaseStart = undefined;
      };
      const assignment = text ?? session.getSteeringMessages()[0] ?? session.getFollowUpMessages()[0] ?? "";
      let started = false;
      let outcome: { result: string } | { error: unknown } | undefined;
      const settle = (failure?: { error: unknown }) => {
        if (!started || outcome) return;
        try {
          checkAbort();
          if (failure) throw failure.error;
          outcome = { result: resultOfRun() };
        } catch (error) {
          failedRun(error);
          outcome = { error };
        } finally {
          if (settleLeadTurn === settle) settleLeadTurn = undefined;
          finishRun();
        }
      };
      let failure: { error: unknown } | undefined;
      try {
        const { thinkingLevel } = (await loadSettings(this.config)).roles.taskLead;
        checkAbort();
        const appliedWhileIdle = session.isIdle;
        if (appliedWhileIdle) session.setThinkingLevel(thinkingLevel, { persist: false });
        const start = () => {
          if (started) return;
          checkAbort();
          // An input hook can finish after the previous turn goes idle.
          settleLeadTurn?.();
          if (!appliedWhileIdle) session.setThinkingLevel(thinkingLevel, { persist: false });
          started = true;
          settleLeadTurn = settle;
          beginRun(assignment, purpose);
        };
        if (text === undefined) {
          start();
          release();
          await session.sendCustomMessage({ customType: queuedInputWake, content: [], display: false }, { triggerTurn: true });
        } else {
          await leadInput.run({ foreground: purpose === "foreground", start }, () => session.prompt(text, { streamingBehavior: behavior, images, preflightResult: disposition => {
            checkAbort();
            if (disposition === "started") start();
            release();
            if (disposition !== "handled") handoff?.();
          } }));
        }
      } catch (error) {
        if (!started) { checkAbort(); throw error; }
        failure = { error };
      } finally {
        release();
      }
      settle(failure);
      if (outcome && "error" in outcome) throw outcome.error;
      return outcome?.result ?? "";
    };
    const actor: Actor = {
      preparedModel: prepared,
      resources: roleResources,
      record,
      sdk: session,
      get hasHeldInputs() { return heldInputs.length > 0; },
      trackSkillPrompt: (text, skills, source = "prompt") => {
        if (skills.length) skillPrompts.set(text, { skills, source });
        else skillPrompts.delete(text);
      },
      run: (text, behavior = "followUp", images, handoff) => withModelErrors(async () => {
        if (input.role === "taskLead") return runLead(text, behavior, images, handoff?.started, handoff?.background);
        const revision = abortRevision;
        const checkAbort = () => {
          if (revision !== abortRevision)
            throw new DOMException("Agent execution aborted", "AbortError");
        };
        const ordinary = !!handoff?.userMessageId;
        const continuation = input.role === "main" ? handoff?.mainSkill : undefined;
        let ownsRun = false;
        let releaseRun: (() => void) | undefined;
        const startRun = () => {
          ownsRun = true;
          if (input.role === "main") {
            mainHandoff = handoff;
            mainRunFinished = new Promise(resolve => { releaseRun = resolve; });
          }
          beginRun(text, input.implementationWorker ? "delegation" : "unknown");
        };
        try {
          if (ordinary && session.isCompacting && !session.isStreaming) await session.waitForIdle();
          if (input.role === "main" && session.isIdle) {
            const level = (await loadSettings(this.config)).roles.main.thinkingLevel;
            if (session.isIdle) session.setThinkingLevel(level, { persist: false });
          }
          // The SDK reports idle while its settled event is still running.
          // Wait for our previous execution to finish publishing its reply.
          if (mainRunFinished && (session.isIdle || session.agent.signal?.aborted)) await mainRunFinished;
          const cancelled = () => revision !== abortRevision || !!handoff?.cancelled?.();
          if (continuation) {
            if (cancelled() || !session.isIdle) throw new DOMException("Main Skill continuation unavailable", "AbortError");
            const { request, material } = continuation;
            const source = session.sessionManager.getSessionFile() === request.sdkSessionFile
              ? session.sessionManager.getBranch().find(entry => entry.id === request.sdkEntryId) : undefined;
            if (source?.type !== "message" || source.message.role !== "user")
              throw new AppError(409, "SKILL_REQUEST_UNAVAILABLE", "找不到原 Main 请求的会话记录");
            skillProjected = false;
            skillContinuationContent = [
              { type: "text", text: `用户已通过原会话操作卡确认使用以下 Skill，继续原请求；不需要再次确认。使用指定来源，不以同名项替换。\nSkill ${material.name}（ID ${material.id}，目录 ${JSON.stringify(material.directory)}）：\n${material.content}\n\n原用户请求和当时接受的参考资料：` },
              ...(typeof source.message.content === "string" ? [{ type: "text" as const, text: source.message.content }]
                : settingsManager.getBlockImages() ? source.message.content.map(part => part.type === "image"
                  ? { type: "text" as const, text: "Image reading is disabled." } : part) : source.message.content),
            ];
          }
          const dispatch = { userId: handoff?.userMessageId, started: false, cancelled, supplement: handoff?.supplement, skillWake: !!continuation,
            beforeStart: async () => {
              if (ownsRun) return;
              if (mainRunFinished) await mainRunFinished;
              if (!cancelled()) startRun();
            } };
          if (ordinary && dispatch.cancelled() && dispatch.supplement) {
            await submission.run(dispatch, () => session.steer(text, images));
            return "";
          }
          checkAbort();
          if (ordinary) session.agent.steeringMode = "all";
          const workerPreflight = input.implementationWorker && !!handoff;
          if (!workerPreflight && (!ordinary || session.isIdle)) startRun();
          // The SDK decides whether to enqueue or start *after* processing
          // input extensions. Only a started request owns execution lifecycle.
          await submission.run(dispatch, () => session.prompt(text, {
            streamingBehavior: behavior, images,
            ...(handoff ? { preflightResult: disposition => {
              dispatch.started = disposition === "started";
              if (workerPreflight) {
                checkAbort();
                if (!dispatch.started) throw new AppError(409, "WORKER_NOT_STARTED", "Worker 未开始执行分工");
                handoff.started();
                checkAbort();
                startRun();
                return;
              }
              handoff?.started();
            } } : {}),
          }));
          if (!ownsRun) return "";
          checkAbort();
          if (continuation && !skillProjected)
            throw new AppError(409, "SKILL_CONTINUATION_FAILED", "未向模型发送原请求的 Skill 材料");
          return resultOfRun();
        } catch (error) {
          const failure = revision !== abortRevision
            ? new DOMException("Agent execution aborted", "AbortError")
            : error;
          if (ownsRun) failedRun(failure);
          throw failure;
        } finally {
          if (continuation) {
            skillWakeInput = undefined;
            skillContinuationContent = undefined;
          }
          if (ownsRun) {
            try { finishRun(); }
            finally {
              if (releaseRun) {
                // The SDK may retain fetch options for cache warming. Its
                // later requests must not retain or reopen this opportunity.
                if (mainHandoff) mainHandoff.onMainResponseHeaders = undefined;
                mainHandoff = undefined;
                mainRunFinished = undefined;
                releaseRun();
              }
            }
          }
        }
      }),
      resumeQueuedInput: () => withModelErrors(() => runLead(undefined)),
      abort: async () => {
        if (disposed) return;
        skillPrompts.clear();
        skillReadCalls.clear();
        abortRevision++;
        transportActive = false;
        transportAbort.abort();
        if (input.role === "main") holdQueuedInputs();
        try {
          await session.abort();
          if (session.isIdle && record.status === "running") {
            record.status = "paused";
            record.updatedAt = now();
            this.store.putExecution(record);
          }
        } finally {
          flushOutputs();
          if (record.status === "running") monitor?.finishRun();
        }
      },
      dispose: () => {
        if (disposed) return;
        disposed = true;
        transportActive = false;
        transportAbort.abort();
        abortRevision++;
        skillPrompts.clear();
        skillReadCalls.clear();
        flushOutputs();
        if (record.status === "running") monitor?.finishRun();
        sampleProjectUsage();
        monitor?.stop();
        workerActivity?.finish();
        unsubscribe();
        session.dispose();
        if (record.status === "running") {
          record.status = "paused";
          record.updatedAt = now();
          this.store.putExecution(record);
        }
      },
    };
    return actor;
  }
}
