import {
  ModelRuntime,
  type AgentSession,
} from "@earendil-works/pi-coding-agent";
import type { ImageContent } from "@earendil-works/pi-ai";
import {
  AgentFactory,
  type Actor,
  type ActorInput,
} from "../src/server/agents.js";
import {
  roleConfig,
  loadSettings,
  type ServerConfig,
} from "../src/server/config.js";
import type { ThinkingLevel } from "../src/shared/contracts.js";
import { Store, newId, now } from "../src/server/store.js";
export type Behavior = (
  input: ActorInput,
  text: string,
  signal: AbortSignal,
  images: ImageContent[],
) => Promise<string>;
export function controlledFactory(
  config: ServerConfig,
  store: Store,
  behavior: Behavior,
) {
  const factory = new AgentFactory(config, store),
    inputs: ActorInput[] = [];
  const runs: {
    input: ActorInput;
    text: string;
    images: ImageContent[];
    thinkingLevel: ThinkingLevel;
  }[] = [];
  const models = ModelRuntime.create({ refreshOnCreate: false }).then(
    (runtime) => {
      runtime.registerProvider("fixture", {
        baseUrl: "http://127.0.0.1:9",
        apiKey: "offline-fixture",
        api: "anthropic-messages",
        models: [
          {
            id: "controlled",
            name: "Controlled",
            reasoning: true,
            input: ["text", "image"],
            contextWindow: 32000,
            maxTokens: 1000,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          },
        ],
      });
      return runtime;
    },
  );
  factory.resolveModel = async (name) => ({
    profile: await roleConfig(config, name),
    defaults: {},
    modelRuntime: await models,
    model: (await models).getModel("fixture", "controlled")!,
  });
  factory.createActor = async (input) => {
    inputs.push(input);
    const { model } = await factory.resolveModel(input.role);
    let thinkingLevel: ThinkingLevel =
      input.role === "main"
        ? (await loadSettings(config)).roles.main.thinkingLevel
        : (input.thinkingLevel ?? "low");
    let busy = false,
      controller = new AbortController(),
      pending: Promise<string> | undefined;
    const queued: { text: string; images: ImageContent[] }[] = [];
    const record = {
      id: newId(
        input.role === "worker" ? "W" : input.role === "main" ? "M" : "L",
      ),
      taskId: input.taskId,
      sessionId: input.sessionId,
      role: input.role,
      name: input.name,
      model: "fixture/controlled",
      thinkingLevel,
      status: "running" as const,
      assignment: "",
      result: null,
      createdAt: now(),
      updatedAt: now(),
    };
    const actor: Actor = {
      trackSkillPrompt: () => {},
      record,
      sdk: {
        get isStreaming() {
          return busy;
        },
        get isIdle() {
          return !busy;
        },
        get pendingMessageCount() {
          return queued.length;
        },
        async waitForIdle() {
          await pending?.catch(() => {});
        },
        model,
        get thinkingLevel() {
          return thinkingLevel;
        },
        setThinkingLevel: (level: ThinkingLevel) => {
          thinkingLevel = level;
        },
        followUp: async (text: string, images: ImageContent[] = []) => {
          queued.push({ text, images });
          return "queued";
        },
        steer: async (text: string, images: ImageContent[] = []) => {
          queued.push({ text, images });
          return "queued";
        },
      } as unknown as AgentSession,
      run: async (text, streamingBehavior, images = [], handoff) => {
        if (busy && (handoff?.userMessageId || (input.role === "taskLead" && streamingBehavior === "steer"))) {
          await actor.sdk.steer(text, images);
          handoff?.started();
          return "";
        }
        if (input.role === "main" && !busy)
          thinkingLevel = (await loadSettings(config)).roles.main.thinkingLevel;
        controller = new AbortController();
        busy = true;
        handoff?.started();
        actor.record.status = "running";
        actor.record.thinkingLevel = thinkingLevel;
        actor.record.assignment = text.slice(0, 3000);
        store.putExecution(actor.record, input.implementationWorker);
        const signal = controller.signal;
        pending = (async () => {
          let result = "";
          let next: { text: string; images: ImageContent[] } | undefined = {
            text,
            images,
          };
          try {
            while (next !== undefined) {
              signal.throwIfAborted();
              result = await Promise.race([
                (runs.push({
                  input,
                  text: next.text,
                  images: next.images,
                  thinkingLevel,
                }),
                behavior(input, next.text, signal, next.images)),
                new Promise<never>((_accept, reject) =>
                  signal.addEventListener(
                    "abort",
                    () => reject(new DOMException("Aborted", "AbortError")),
                    { once: true },
                  ),
                ),
              ]);
              if (input.role !== "worker" && result)
                store.message(input.sessionId, "assistant", result, {
                  taskId: input.taskId,
                });
              next = queued.shift();
            }
            actor.record.status = "completed";
            if (!input.submission) actor.record.result = result;
            return result;
          } catch (error) {
            actor.record.status = signal.aborted ? "paused" : "failed";
            throw error;
          } finally {
            busy = false;
            actor.record.updatedAt = now();
            store.putExecution(actor.record);
          }
        })();
        return pending;
      },
      resumeQueuedInput: async () => {
        const next = queued.shift();
        return next ? actor.run(next.text, undefined, next.images) : "";
      },
      abort: async () => {
        controller.abort();
        await pending?.catch(() => {});
      },
      dispose: () => {},
    };
    store.putExecution(actor.record);
    return actor;
  };
  return { factory, inputs, runs };
}
export async function invoke(
  input: ActorInput,
  name: string,
  args: unknown,
  signal?: AbortSignal,
) {
  const definition = input.tools.find((tool) => tool.name === name);
  if (!definition) throw new Error(`Tool not available: ${name}`);
  return definition.execute(
    "controlled-call",
    args,
    signal,
    undefined,
    {} as never,
  );
}

export function toolData<T = unknown>(result: Awaited<ReturnType<typeof invoke>>): T {
  const content = result.content[0];
  if (content?.type !== "text") throw new Error("Expected a JSON tool result");
  return JSON.parse(content.text) as T;
}

export async function waitFor(condition: () => boolean, timeout = 5000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeout)
      throw new Error("Condition did not become true");
    await new Promise((r) => setTimeout(r, 15));
  }
}

// Drive the same assistant-message and SDK acknowledgement boundaries as a
// structured Worker, without treating a direct tool invocation as a turn.
export async function submitReport(input: ActorInput, args: import("@earendil-works/pi-ai").ToolCall["arguments"]) {
  const name = "submit_work_item_result", id = "controlled-call";
  input.submission!.observe({ stopReason: "toolUse", content: [{ type: "toolCall", name, id, arguments: args }] });
  const receipt = await invoke(input, name, args);
  input.submission!.finishTurn([{ toolName: name, toolCallId: id, isError: false }]);
  return receipt;
}
