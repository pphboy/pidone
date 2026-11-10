import type { AgentSession } from "@earendil-works/pi-coding-agent";
import {
  AgentFactory,
  type Actor,
  type ActorInput,
} from "../src/server/agents.js";
import type { ServerConfig } from "../src/server/config.js";
import { Store, newId, now } from "../src/server/store.js";
export type Behavior = (
  input: ActorInput,
  text: string,
  signal: AbortSignal,
) => Promise<string>;
export function controlledFactory(
  config: ServerConfig,
  store: Store,
  behavior: Behavior,
) {
  const factory = new AgentFactory(config, store),
    inputs: ActorInput[] = [];
  factory.createActor = async (input) => {
    inputs.push(input);
    let busy = false,
      controller = new AbortController(),
      pending: Promise<string> | undefined;
    const queued: string[] = [];
    const record = {
      id: newId(
        input.role === "worker" ? "W" : input.role === "main" ? "M" : "L",
      ),
      taskId: input.taskId,
      sessionId: input.sessionId,
      role: input.role,
      name: input.name,
      model: "fixture/controlled",
      thinkingLevel: input.thinkingLevel ?? null,
      status: "running" as const,
      assignment: "",
      result: null,
      createdAt: now(),
      updatedAt: now(),
    };
    const actor: Actor = {
      record,
      sdk: {
        get isStreaming() {
          return busy;
        },
        isIdle: true,
        setActiveToolsByName: () => {},
        followUp: async (text: string) => {
          queued.push(text);
          return "queued";
        },
        steer: async (text: string) => {
          queued.push(text);
          return "queued";
        },
      } as unknown as AgentSession,
      run: async (text) => {
        controller = new AbortController();
        busy = true;
        actor.record.status = "running";
        store.putExecution(actor.record);
        const signal = controller.signal;
        pending = (async () => {
          let result = "";
          let next: string | undefined = text;
          try {
            while (next !== undefined) {
              input.onTurn?.();
              signal.throwIfAborted();
              result = await Promise.race([
                behavior(input, next, signal),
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
            actor.record.result = result;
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
      abort: async () => {
        controller.abort();
        await pending?.catch(() => {});
      },
      dispose: () => {},
    };
    store.putExecution(actor.record);
    return actor;
  };
  return { factory, inputs };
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
export async function waitFor(condition: () => boolean, timeout = 5000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeout)
      throw new Error("Condition did not become true");
    await new Promise((r) => setTimeout(r, 15));
  }
}
