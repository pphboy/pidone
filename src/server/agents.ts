import {
  createAgentSession,
  DefaultResourceLoader,
  DefaultPackageManager,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type AgentSessionEvent,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { ImageContent } from "@earendil-works/pi-ai";
import {
  clampThinkingLevel,
  getSupportedThinkingLevels,
} from "@earendil-works/pi-ai/compat";
import { z } from "zod";
import { mkdir, readFile } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { roleConfig, loadSettings, type ServerConfig } from "./config.js";
import { AppError, newId, now, redactText, Store } from "./store.js";
import { ActivityOutput, toolAction, toolText } from "./activity.js";
import type { Execution, Role, MainSettings, ThinkingLevel } from "../shared/contracts.js";
import { exists } from "./engineering.js";

export interface Actor {
  record: Execution;
  sdk: AgentSession;
  run(
    text: string,
    behavior?: "steer" | "followUp",
    images?: ImageContent[],
  ): Promise<string>;
  abort(): Promise<void>;
  dispose(): void;
}
export interface ActorInput {
  role: Role;
  taskId: string | null;
  sessionId: string;
  name: string;
  cwd: string;
  prompt: string;
  tools: ToolDefinition[];
  readonly?: boolean;
  profile?: string;
  thinkingLevel?: ThinkingLevel;
  onTurn?: () => void;
  persistConversation?: boolean;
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

export class AgentFactory {
  private modelRuntime?: Promise<ModelRuntime>;
  constructor(
    readonly config: ServerConfig,
    readonly store: Store,
    private create: typeof createAgentSession = createAgentSession,
    private override?: {
      models: ModelRuntime;
      provider: string;
      model: string;
    },
  ) {}
  models() {
    return (this.modelRuntime ??= this.override
      ? Promise.resolve(this.override.models)
      : ModelRuntime.create({
          authPath: join(this.config.piDir, "auth.json"),
          modelsPath: join(this.config.piDir, "models.json"),
        }));
  }
  async resolveModel(profileName: string) {
    const profile = await roleConfig(this.config, profileName);
    let defaults: { defaultProvider?: string; defaultModel?: string } = {};
    try {
      defaults = JSON.parse(
        await readFile(join(this.config.piDir, "settings.json"), "utf8"),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const modelRuntime = await this.models();
    const provider =
      profile.provider ?? this.override?.provider ?? defaults.defaultProvider;
    const modelId =
      profile.model ?? this.override?.model ?? defaults.defaultModel;
    const available =
      provider && modelId ? [] : await modelRuntime.getAvailable();
    const model =
      provider && modelId
        ? modelRuntime.getModel(provider, modelId)
        : available.find(
            (item) =>
              (!provider || item.provider === provider) &&
              (!modelId || item.id === modelId),
          );
    if (!model)
      throw new AppError(
        400,
        "MODEL_NOT_FOUND",
        provider && modelId
          ? `Pi 没有找到已配置模型 ${provider}/${modelId}`
          : "请先在 Pi 中配置可用模型",
      );
    return { profile, defaults, modelRuntime, model };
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
  async createActor(input: ActorInput): Promise<Actor> {
    const profile = await roleConfig(this.config, input.profile ?? input.role);
    const localPath = (source: string) =>
      source.startsWith(".")
        ? resolve(dirname(this.config.settingsFile), source)
        : source;
    let defaults: { defaultProvider?: string; defaultModel?: string } = {};
    try {
      defaults = JSON.parse(
        await readFile(join(this.config.piDir, "settings.json"), "utf8"),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const sharedAgentDir = join(this.config.dataDir, "agent");
    await mkdir(sharedAgentDir, { recursive: true });
    const roleSettings = SettingsManager.inMemory({
      defaultProvider:
        profile.provider ?? this.override?.provider ?? defaults.defaultProvider,
      defaultModel:
        profile.model ?? this.override?.model ?? defaults.defaultModel,
      packages: profile.packages.map((pkg) =>
        typeof pkg === "string"
          ? localPath(pkg)
          : { ...pkg, source: localPath(pkg.source) },
      ),
      cacheWarming: "off",
    });
    // Pi resolves selected packages. Ignore implicit global/project resources;
    // role selection uses the SDK's filtered package paths, not copied installs.
    const manager = new DefaultPackageManager({
      cwd: input.cwd,
      agentDir: sharedAgentDir,
      settingsManager: roleSettings,
    });
    const resources = await manager.resolve(async () => "install");
    const selected = (items: typeof resources.extensions) =>
      items
        .filter((item) => item.enabled && item.metadata.origin === "package")
        .map((item) => item.path);
    const settingsManager = SettingsManager.inMemory({
      defaultProvider:
        profile.provider ?? this.override?.provider ?? defaults.defaultProvider,
      defaultModel:
        profile.model ?? this.override?.model ?? defaults.defaultModel,
      packages: [],
      cacheWarming: "off",
      retry: { enabled: true, maxRetries: 2, baseDelayMs: 1000 },
    });
    const loader = new DefaultResourceLoader({
      cwd: input.cwd,
      agentDir: sharedAgentDir,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      additionalExtensionPaths: selected(resources.extensions),
      additionalSkillPaths: [
        ...selected(resources.skills),
        ...profile.skillPaths.map(localPath),
      ],
      additionalPromptTemplatePaths: selected(resources.prompts),
      systemPrompt:
        input.prompt +
        (profile.prompt ? "\n\nRole customization:\n" + profile.prompt : ""),
    });
    await loader.reload();
    if (loader.getExtensions().errors.length)
      throw new AppError(
        400,
        "PACKAGE_LOAD_FAILED",
        loader
          .getExtensions()
          .errors.map((e) => e.error)
          .join("\n"),
      );
    const { modelRuntime, model } = await this.resolveModel(
      input.profile ?? input.role,
    );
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
    const extensionTools = loader
      .getExtensions()
      .extensions.flatMap((extension) => [...extension.tools.keys()]);
    const builtin = input.readonly
      ? ["read", "grep", "find", "ls"]
      : ["read", "bash", "edit", "write", "grep", "find", "ls"];
    const { session } = await this.create({
      cwd: input.cwd,
      agentDir: this.config.piDir,
      modelRuntime,
      model,
      thinkingLevel:
        input.role === "main"
          ? (await loadSettings(this.config)).roles.main.thinkingLevel
          : (input.thinkingLevel ?? "low"),
      sessionManager,
      settingsManager,
      resourceLoader: loader,
      tools: [...builtin, ...input.tools.map((t) => t.name), ...extensionTools],
      customTools: input.tools,
    });
    await session.bindExtensions({});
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
    const onEvent = (event: AgentSessionEvent) => {
      saveSession();
      if (event.type === "turn_start") input.onTurn?.();
      if (event.type === "message_start" && event.message.role === "assistant")
        startMessage();
      if (
        event.type === "message_update" &&
        event.assistantMessageEvent.type === "text_delta"
      ) {
        if (input.taskId && !messageOutput) startMessage();
        messageOutput?.append(event.assistantMessageEvent.delta);
        if (input.role !== "worker")
          this.store.delta({
            sessionId: input.sessionId,
            actorId: record.id,
            text: event.assistantMessageEvent.delta,
          });
      }
      if (event.type === "tool_execution_start") {
        messageOutput?.flush();
        const action = redactText(toolAction(event.toolName, event.args));
        if (!hiddenTools.has(event.toolName))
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
            ...(!hiddenTools.has(event.toolName)
              ? { output: redactText(toolText(event.result)).slice(-16_000) }
              : {}),
          },
        });
      }
      if (event.type === "message_end" && event.message.role === "assistant") {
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
        if (text && input.role !== "worker")
          this.store.message(
            input.sessionId,
            "assistant",
            text,
            {
              taskId: input.taskId,
            },
            {
              actorId: record.id,
              role: input.role,
              model: record.model,
              hideFromLog,
            },
          );
      }
    };
    const unsubscribe = session.subscribe(onEvent);
    const actor: Actor = {
      record,
      sdk: session,
      run: async (text, behavior = "followUp", images) => {
        record.assignment = text.slice(0, 3000);
        record.status = "running";
        record.updatedAt = now();
        try {
          if (input.role === "main") {
            const level = (await loadSettings(this.config)).roles.main
              .thinkingLevel;
            if (session.isIdle)
              session.setThinkingLevel(level, { persist: false });
          }
          record.thinkingLevel = session.thinkingLevel;
          this.store.putExecution(record);
          await session.prompt(text, { streamingBehavior: behavior, images });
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
          record.status =
            error instanceof Error && error.name === "AbortError"
              ? "paused"
              : "failed";
          throw error;
        } finally {
          flushOutputs();
          saveSession();
          record.updatedAt = now();
          this.store.putExecution(record);
        }
      },
      abort: async () => {
        try {
          await session.abort();
        } finally {
          flushOutputs();
        }
      },
      dispose: () => {
        flushOutputs();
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
