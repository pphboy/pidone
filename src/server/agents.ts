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
import { Type } from "typebox";
import type { Api, ImageContent, Model, UserMessage } from "@earendil-works/pi-ai";
import {
  clampThinkingLevel,
  getSupportedThinkingLevels,
} from "@earendil-works/pi-ai/compat";
import { z } from "zod";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { AsyncLocalStorage } from "node:async_hooks";
import { roleConfig, loadSettings, type ServerConfig, type RoleConfig } from "./config.js";
import { AppError, newId, now, redactText, errorText, Store } from "./store.js";
import { ModelSettingsStore, type ModelConfiguration } from "./model-settings.js";
import { createManagedModelRuntime, mainManagedModel, managedProviderId, modelConnectionKey, supportedModelApis } from "./model-runtime.js";
import type { ModelSettings } from "../shared/model-settings.js";
import { ActivityOutput, readsPrototypeFile, toolAction, toolText } from "./activity.js";
import { ExecutionMonitorCollector } from "./monitor.js";
import { ProjectUsageCollector } from "./model-usage.js";
import type { Execution, Role, MainSettings, TaskLeadSettings, ThinkingLevel, ReplyActivity, ReplyActivityKind, ReplySegment, ReplyTool } from "../shared/contracts.js";
import { exists } from "./engineering.js";
import { AgentResources, type RoleResources } from "./agent-resources.js";
import { resolveGitRuntime } from "./git-runtime.js";
import { bundledOpenSpecBashPrefix, bundledOpenSpecPowerShellPrefix } from "./openspec-runtime.js";
import { gitDiagnostic } from "./git-executor.js";
import type { MemoryService } from "./memory.js";
import { memoryCreateSchema } from "../shared/memory.js";
import { modelRetryFetch, type ModelAvailability } from "./model-retry.js";

export interface Actor {
  preparedModel?: ModelResolution;
  resources?: RoleResources;
  record: Execution;
  sdk: AgentSession;
  run(
    text: string,
    behavior?: "steer" | "followUp",
    images?: ImageContent[],
    handoff?: { started(): void; userMessageId?: string; cancelled?(): boolean; supplement?: boolean },
  ): Promise<string>;
  readonly hasHeldInputs?: boolean;
  trackSkillPrompt(text: string, skills: { id: string; name: string }[]): void;
  abort(): Promise<void>;
  dispose(): void;
}
export interface ActorInput {
  /** This Worker will run an admitted implementation assignment. */
  implementationWorker?: boolean;
  onModelAvailability?: (state: ModelAvailability) => void;
  preparedModel?: ModelResolution;
  role: Role;
  taskId: string | null;
  sessionId: string;
  name: string;
  cwd: string;
  tools: ToolDefinition[];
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
}

export function tool<T extends z.ZodType>(
  name: string,
  description: string,
  schema: T,
  action: (
    args: z.output<T>,
    signal: AbortSignal | undefined,
  ) => Promise<unknown> | unknown,
): ToolDefinition {
  return {
    name,
    label: name,
    description,
    promptSnippet: description,
    parameters: Type.Unsafe(z.toJSONSchema(schema)),
    executionMode: "sequential",
    execute: async (_callId, params, signal) => {
      signal?.throwIfAborted();
      const value = await action(schema.parse(params), signal);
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

  override async reload(...args: Parameters<DefaultResourceLoader["reload"]>) {
    resolveGitRuntime();
    await super.reload(...args);
    // SDK reloads discard in-memory settings overrides. MinGit provides
    // GNU Bash as sh.exe; an explicitly selected shell takes precedence.
    this.roleSettings.applyOverrides({
      shellCommandPrefix: [bundledOpenSpecBashPrefix(), this.roleSettings.getShellCommandPrefix()]
        .filter(Boolean).join("\n"),
    });
    if (process.platform === "win32" && !this.roleSettings.getShellPath()) {
      this.roleSettings.applyOverrides({ shellPath: join(resolveGitRuntime().root, "usr", "bin", "sh.exe") });
    }
  }
}

export class AgentFactory {
  private modelRuntime?: Promise<ModelRuntime>;
  private managedRuntime?: { revision: number; value: Promise<ModelRuntime> };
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
  ) {
    this.modelSettingsStore = new ModelSettingsStore(config.globalModelSettingsFile);
    this.resources = new AgentResources(config);
  }
  models() {
    return (this.modelRuntime ??= this.override
      ? Promise.resolve(this.override.models)
      : ModelRuntime.create({
          authPath: join(this.config.piDir, "auth.json"),
          modelsPath: join(this.config.piDir, "models.json"),
        }));
  }
  private managedModels(config: ModelConfiguration) {
    if (this.managedRuntime?.revision !== config.revision)
      this.managedRuntime = { revision: config.revision, value: createManagedModelRuntime(config.models) };
    return this.managedRuntime.value;
  }
  async resolveModel(profileName: string, role?: Role, configuration?: ModelConfiguration): Promise<ModelResolution> {
    const modelRole = role ?? (profileName === "main" || profileName === "taskLead" ? profileName : "worker");
    const roleName = { main: "Main", taskLead: "TaskLead", worker: "Worker" }[modelRole];
    const profile = await roleConfig(this.config, profileName);
    let global: ModelConfiguration;
    try {
      global = configuration ?? this.modelSettingsStore.read();
    } catch (error) {
      if (error instanceof AppError)
        throw new AppError(error.status, error.code, `${roleName}：${errorText(error)}`);
      throw error;
    }
    if (global.defaultModelId) {
      const connection = global.models.find((item) => item.id === (global.roles[modelRole] ?? global.defaultModelId))!;
      const modelRuntime = await this.managedModels(global);
      const model = modelRuntime.getModel(managedProviderId(connection), connection.modelId)!;
      return { profile, defaults: {}, modelRuntime, model: modelRole !== "worker" ? mainManagedModel(model) : model, key: modelConnectionKey(connection) };
    }
    let defaults: { defaultProvider?: string; defaultModel?: string } = {};
    try {
      defaults = JSON.parse(
        await readFile(join(this.config.piDir, "settings.json"), "utf8"),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        throw new AppError(503, "MODEL_SETTINGS_UNAVAILABLE", `${roleName}：无法读取既有 Pi 模型设置，请检查本机配置`);
    }
    const modelRuntime = await this.models();
    const provider =
      profile.provider ?? this.override?.provider ?? defaults.defaultProvider;
    const modelId =
      profile.model ?? this.override?.model ?? defaults.defaultModel;
    const model =
      provider && modelId
        ? modelRuntime.getModel(provider, modelId)
        : undefined;
    if (!model)
      throw new AppError(
        400,
        "MODEL_CONFIGURATION_REQUIRED",
        provider && modelId
          ? `${roleName}：Pi 没有找到已配置模型 ${provider}/${modelId}`
          : `${roleName}：请先配置默认模型`,
      );
    if (!supportedModelApis.has(model.api))
      throw new AppError(400, "MODEL_INTERFACE_UNSUPPORTED", `${roleName}：仅支持 Anthropic 和 OpenAI 兼容接口，请打开模型设置`);
    if (!await modelRuntime.checkAuth(model.provider))
      throw new AppError(400, "MODEL_CONFIGURATION_REQUIRED", `${roleName}：模型缺少认证配置，请打开模型设置`);
    return { profile, defaults, modelRuntime, model, key: `legacy:${model.provider}/${model.id}:${JSON.stringify(model)}` };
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
    resolveGitRuntime();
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
    const selectedSkills = () =>
      roleResources.skillDirs.length
        ? loadSkills({
            cwd: input.cwd,
            agentDir: this.config.piDir,
            skillPaths: roleResources.skillDirs,
            includeDefaults: false,
          })
        : { skills: [], diagnostics: [] };
    const loader = new RoleResourceLoader(settingsManager, {
      cwd: input.cwd,
      agentDir: this.config.piDir,
      // An established SDK session keeps its PATH. Refuse dispatch if Git's
      // installed binary disappeared between model turns.
      extensionFactories: [pi => {
        pi.on("tool_call", (event) => {
          try {
            resolveGitRuntime();
            if (event.toolName === "powershell" && typeof event.input.command === "string") {
              event.input.command = `${bundledOpenSpecPowerShellPrefix()}\n${event.input.command}`;
            }
          } catch (error) { return { block: true, reason: errorText(error) }; }
        });
      }],
      additionalExtensionPaths: supplemental(resources.extensions),
      additionalPromptTemplatePaths: supplemental(resources.prompts),
      additionalThemePaths: supplemental(resources.themes),
      // Only the role's explicit project selection is discoverable. Normal
      // user, project and package skills no longer bypass that selection.
      skillsOverride: () => selectedSkills(),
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
    const { modelRuntime, model } = prepared;
    const uiSession = this.store.session(input.sessionId);
    const sessionDir = join(this.config.dataDir, "sessions");
    await mkdir(sessionDir, { recursive: true });
    const saved =
      input.persistConversation &&
      uiSession.sdkSessionFile &&
      (await exists(uiSession.sdkSessionFile));
    const sessionManager = saved
      ? SessionManager.open(uiSession.sdkSessionFile!, sessionDir, input.cwd)
      : SessionManager.create(input.cwd, sessionDir);
    const { session } = await this.create({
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
      customTools: input.tools,
    });
    await session.bindExtensions({});
    // Wrap this session only, preserving SDK request preparation and provider routing.
    const streamFunction = session.agent.streamFunction;
    let transportAbort = new AbortController();
    let transportActive = false;
    session.agent.streamFunction = (model, context, options) => {
      const controller = transportAbort;
      const signal = options?.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
      return streamFunction(model, context, {
        ...options,
        signal,
        // Provider client timeouts cover the entire fetch, including our 503
        // waits. Keep that outer timer from ending a long outage; cancellation
        // remains controlled by the execution signal.
        timeoutMs: 2_147_483_647,
        fetch: modelRetryFetch((state) => {
          if (transportActive && !signal.aborted) input.onModelAvailability?.(state);
        }, options?.fetch, options?.timeoutMs),
      });
    };
    // AgentSession expands references and constructs new SDK user objects.
    // Bind the actual object at dispatch; identical prompts remain distinct.
    const submission = new AsyncLocalStorage<{
      userId?: string; started?: boolean; cancelled?(): boolean; supplement?: boolean;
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
    // Main is not part of any task ledger. TaskLead/Worker usage is captured
    // from the entries appended after the saved-session baseline.
    const usageModel = session.model ?? model;
    const projectUsage = new ProjectUsageCollector(this.store, record.id, input.taskId,
      { provider: usageModel.provider, modelId: usageModel.id, api: usageModel.api, baseUrl: usageModel.baseUrl },
      { getEntries: () => session.sessionManager.getEntries(), getSessionId: () => session.sessionManager.getSessionId() });
    const monitor = input.taskId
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
    const chatDelta = (text: string, final = false) => {
      if (input.role !== "worker")
        this.store.delta({ sessionId: input.sessionId, actorId: record.id, segment, text }, final);
    };
    const beginReply = () => {
      replyMessageId = undefined;
      textStarted = false;
      reply = { id: newId("reply"), sessionId: input.sessionId, thinkingLevel: session.thinkingLevel ?? null, status: "running", events: [] };
      addReplyEvent("started");
    };
    const finishReply = (status: "completed" | "failed" | "paused") => {
      if (!reply) return;
      chatDelta("", true);
      // A stopped stream may have produced public text before message_end.
      const live = segment && this.store.currentChatText(input.sessionId);
      const unfinished = live && live.segment?.id === segment?.id ? live.text : "";
      let messageId = replyMessageId;
      if (!messageId || unfinished) {
        messageId = this.store.message(input.sessionId, "assistant", unfinished, {
          taskId: input.taskId, ...(segment && { id: segment.id, anchorUserMessageId: segment.anchorUserMessageId }),
        }, { actorId: record.id, role: input.role, model: record.model }).id;
      }
      const final = { ...reply, status, events: [...reply.events, { kind: status }] };
      const message = this.store.attachReplyActivity(messageId, input.sessionId, final);
      this.store.replyActivity({ ...final, message });
      reply = undefined;
    };
    const beginSegment = () => {
      if (reply && (reply.segment || replyMessageId) && reply.segment?.anchorUserMessageId !== anchorUserMessageId) {
        if (replyMessageId) {
          finishReply("completed");
          beginReply();
        } else {
          // A tool-only turn can continue with new input without inventing a
          // completed assistant text message at the previous placeholder.
          reply = { ...reply, segment: undefined };
          if (!anchorUserMessageId) this.store.replyActivity(reply);
        }
        segment = undefined;
      }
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
    const toolCategory = (name: string): ReplyTool => {
      if (["read", "read_scope"].includes(name)) return "read";
      if (["write", "edit"].includes(name)) return "write";
      if (["bash"].includes(name)) return "command";
      if (["grep", "find", "ls"].includes(name)) return "search";
      return "other";
    };
    let messageOutput: ActivityOutput | undefined;
    const outputs = new Map<string, ActivityOutput>();
    const hiddenTools = new Set(["read_scope", "get_task", "list_tasks"]);
    const startMessage = () => {
      messageOutput?.flush();
      messageOutput = input.taskId
        ? new ActivityOutput(this.store, context, "message", "公开消息", {
            activityId: newId("msg"),
            logOnly: true,
          })
        : undefined;
    };
    const flushOutputs = () => {
      messageOutput?.flush();
      messageOutput = undefined;
      for (const output of outputs.values()) output.flush();
      outputs.clear();
    };
    const skillReadCalls = new Map<string, string>();
    const skillPrompts = new Map<string, { id: string; name: string }[]>();
    const onEvent = (event: AgentSessionEvent) => {
      if (input.role === "main" && event.type === "message_start" && event.message.role === "user") {
        anchorUserMessageId = inputIds.get(event.message);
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
          const skills = skillPrompts.get(text);
          if (skills) queueMicrotask(() => {
            const entry = session.sessionManager.getEntries().find(entry => entry.type === "message" && entry.message === message);
            if (skillPrompts.get(text) === skills) skillPrompts.delete(text);
            if (!entry) return;
            for (const skill of skills) this.store.recordSkillUsage(input.taskId!, `prompt:${input.sessionId}:${entry.id}`, skill, "prompt", record);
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
              const loaded = selectedSkills().skills;
              for (let i = 0; i < roleResources.skillDirs.length; i++) {
                const main = join(roleResources.skillDirs[i]!, "SKILL.md");
                if (await realpath(main).catch(() => undefined) !== actual) continue;
                const skill = loaded.find(item => item.filePath === main);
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
      if (event.type === "message_end" && event.message.role === "toolResult" && event.message.toolName === "read_memory" && !event.message.isError && input.taskId && input.role !== "main") {
        const message = event.message;
        queueMicrotask(() => {
          try {
            const accepted = session.sessionManager.getEntries().some(entry => entry.type === "message" && entry.message === message);
            if (!accepted) return;
            const text = message.content.filter(part => part.type === "text").map(part => part.text).join("");
            const raw = JSON.parse(text);
            const fields = memoryCreateSchema.parse({ role: raw.role, scope: raw.scope, type: raw.type, title: raw.title, content: raw.content });
            if (fields.role !== input.role || typeof raw.id !== "string" || !Number.isInteger(raw.version) || typeof raw.createdAt !== "string" || typeof raw.updatedAt !== "string") return;
            this.memory?.recordRead(input.taskId!, input.sessionId, message.toolCallId, { ...fields, id: raw.id, version: raw.version, createdAt: raw.createdAt, updatedAt: raw.updatedAt });
          } catch (error) { console.error("Memory snapshot failed:", error); }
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
        addReplyEvent("tool_start", toolCategory(event.toolName));
        messageOutput?.flush();
        const action = redactText(toolAction(event.toolName, event.args));
        const prototypeRead = event.toolName === "read" &&
          readsPrototypeFile(this.config.dataDir, input.cwd, event.args.path ?? event.args.file_path);
        if (!prototypeRead && !hiddenTools.has(event.toolName))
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
              ? { output: redactText(toolText(event.result)).slice(-16_000) }
              : {}),
          },
        });
      }
      if (event.type === "message_end" && event.message.role === "assistant") {
        chatDelta("", true);
        const text = redactText(
          event.message.content
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join("\n"),
        );
        if (input.taskId && text && !messageOutput?.received) {
          if (!messageOutput) startMessage();
          messageOutput?.append(text);
        }
        messageOutput?.flush();
        const hideFromLog = messageOutput?.emitted;
        messageOutput = undefined;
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
      session.agent.prepareRequest = (request, signal) => {
        // All queued user events have now arrived. Allocate one position for
        // this request, even when the provider takes time to emit a first token.
        if (!replyMessageId || reply?.segment?.anchorUserMessageId !== anchorUserMessageId) beginSegment();
        return prepareRequest?.(request, signal);
      };
    }
    const unsubscribe = session.subscribe(onEvent);
    let abortRevision = 0;
    // Serialize only startup/preflight, not the lifetime of an SDK run. The
    // SDK itself queues subsequent prompts once preflight has started it.
    let starting: Promise<void> | undefined;
    const actor: Actor = {
      preparedModel: prepared,
      resources: roleResources,
      record,
      sdk: session,
      get hasHeldInputs() { return heldInputs.length > 0; },
      trackSkillPrompt: (text, skills) => { if (skills.length) skillPrompts.set(text, skills); else skillPrompts.delete(text); },
      run: async (text, behavior = "followUp", images, handoff) => {
        const revision = abortRevision;
        while (input.role === "taskLead" && starting) await starting;
        if (revision !== abortRevision)
          throw new DOMException("Agent execution aborted", "AbortError");
        if (input.role === "taskLead" && !session.isIdle) {
          if (behavior === "steer") await session.steer(text, images);
          else await session.followUp(text, images);
          return "";
        }
        let releaseStart: (() => void) | undefined;
        if (input.role === "taskLead" && session.isIdle) {
          starting = new Promise<void>((resolve) => { releaseStart = resolve; });
        }
        const release = () => { if (releaseStart) { starting = undefined; releaseStart(); releaseStart = undefined; } };
        const checkAbort = () => {
          if (revision !== abortRevision)
            throw new DOMException("Agent execution aborted", "AbortError");
        };
        const ordinary = !!handoff?.userMessageId;
        let ownsRun = false;
        let releaseRun: (() => void) | undefined;
        const startRun = () => {
          ownsRun = true;
          if (transportAbort.signal.aborted) transportAbort = new AbortController();
          transportActive = true;
          if (input.role === "main") mainRunFinished = new Promise(resolve => { releaseRun = resolve; });
          record.assignment = text.slice(0, 3000);
          record.status = "running";
          record.updatedAt = now();
          monitor?.startRun();
          record.thinkingLevel = session.thinkingLevel;
          segment = undefined;
          anchorUserMessageId = undefined;
          if (input.role !== "worker") {
            beginReply();
          }
          this.store.putExecution(record, input.implementationWorker);
        };
        try {
          if (ordinary && session.isCompacting && !session.isStreaming) await session.waitForIdle();
          if ((input.role === "main" && session.isIdle) || (input.role === "taskLead" && releaseStart)) {
            const level = (await loadSettings(this.config)).roles[input.role].thinkingLevel;
            if (session.isIdle) session.setThinkingLevel(level, { persist: false });
          }
          // The SDK reports idle while its settled event is still running.
          // Wait for our previous execution to finish publishing its reply.
          if (mainRunFinished && (session.isIdle || session.agent.signal?.aborted)) await mainRunFinished;
          const cancelled = () => revision !== abortRevision || !!handoff?.cancelled?.();
          const dispatch = { userId: handoff?.userMessageId, started: false, cancelled, supplement: handoff?.supplement,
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
          if (!ordinary || session.isIdle) startRun();
          // The SDK decides whether to enqueue or start *after* processing
          // input extensions. Only a started request owns execution lifecycle.
          await submission.run(dispatch, () => session.prompt(text, {
            streamingBehavior: behavior, images,
            ...(handoff || releaseStart ? { preflightResult: disposition => {
              dispatch.started = disposition === "started";
              handoff?.started();
              if (releaseStart) {
                if (dispatch.started) {
                  record.thinkingLevel = session.thinkingLevel;
                  this.store.putExecution(record, input.implementationWorker);
                  if (reply) {
                    reply = { ...reply, thinkingLevel: session.thinkingLevel ?? null };
                    this.store.replyActivity(reply);
                  }
                }
                release();
              }
            } } : {}),
          }));
          if (!ownsRun) return "";
          checkAbort();
          const last = session.messages.findLast(
            (message) => message.role === "assistant",
          );
          if (last?.role === "assistant" && last.stopReason === "error")
            throw new AppError(
              502,
              "MODEL_FAILED",
              last.errorMessage ?? "模型调用失败",
            );
          if (last?.role === "assistant" && last.stopReason === "aborted")
            throw new DOMException("Agent execution aborted", "AbortError");
          const result = session.getLastAssistantText() ?? "";
          record.status = "completed";
          record.result = result;
          return result;
        } catch (error) {
          const failure = revision !== abortRevision
            ? new DOMException("Agent execution aborted", "AbortError")
            : error;
          if (ownsRun) record.status =
            failure instanceof Error && failure.name === "AbortError"
              ? "paused"
              : "failed";
          throw failure;
        } finally {
          release();
          if (ownsRun) {
            transportActive = false;
            try {
              if (reply) finishReply(record.status === "running" ? "failed" : record.status);
              flushOutputs();
              monitor?.finishRun();
              sampleProjectUsage();
              saveSession();
              record.updatedAt = now();
              this.store.putExecution(record);
            } finally {
              if (releaseRun) { mainRunFinished = undefined; releaseRun(); }
            }
          }
        }
      },
      abort: async () => {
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
        transportActive = false;
        transportAbort.abort();
        abortRevision++;
        chatDelta("", true);
        skillPrompts.clear();
        skillReadCalls.clear();
        flushOutputs();
        if (record.status === "running") monitor?.finishRun();
        sampleProjectUsage();
        monitor?.stop();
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
