import type { ActivityData, TaskEvent } from "../shared/contracts.js";
import { publicChunk, Store } from "./store.js";

type Context = Pick<TaskEvent, "taskId"> &
  Partial<Pick<TaskEvent, "sessionId" | "actorId" | "role" | "model">>;

// A short buffer of actual output, shared by SDK tools and managed commands.
// It emits existing TaskEvents and owns no execution or persistence lifecycle.
export class ActivityOutput {
  private pending = "";
  private previous = "";
  private timer?: ReturnType<typeof setTimeout>;
  emitted = false;
  received = false;
  constructor(
    private store: Store,
    private context: Context,
    private kind: "tool" | "message",
    private summary: string,
    private data: ActivityData,
  ) {}
  append(text: string) {
    if (!text) return;
    this.received = true;
    this.pending += text;
    if (this.pending.length >= 16_000) {
      this.flush(false);
      return;
    }
    if (!this.timer) this.timer = setTimeout(() => this.flush(false), 150);
  }
  snapshot(text: string) {
    if (text === this.previous) return;
    const addition = text.startsWith(this.previous)
      ? text.slice(this.previous.length)
      : text;
    this.previous = text;
    this.append(addition);
  }
  complete(text: string) {
    // Some SDK tools deliver their last bytes only with the final result.
    if (this.received && text.startsWith(this.previous))
      this.append(text.slice(this.previous.length));
    this.flush();
  }
  flush(final = true) {
    clearTimeout(this.timer);
    this.timer = undefined;
    const { text, rest } = publicChunk(this.pending, final);
    this.pending = rest;
    if (!text) return;
    this.emitted = true;
    this.store.event({
      ...this.context,
      kind: this.kind,
      summary: this.summary,
      data: {
        ...this.data,
        phase: "update",
        output:
          text.length > 16_000
            ? `（仅显示最近输出）\n${text.slice(-16_000)}`
            : text,
      },
    });
  }
}

export function toolText(result: unknown): string {
  if (
    !result ||
    typeof result !== "object" ||
    !("content" in result) ||
    !Array.isArray(result.content)
  )
    return "";
  return result.content
    .filter(
      (part): part is { type: "text"; text: string } =>
        part?.type === "text" && typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("\n");
}

export function toolAction(name: string, args: Record<string, unknown>) {
  const path = args.path ?? args.file_path ?? "";
  const actions: Record<string, string> = {
    read: "读取",
    write: "写入",
    edit: "修改",
    ls: "列出目录",
    find: "查找文件",
    grep: "搜索内容",
  };
  if (actions[name])
    return `${actions[name]} ${path}${args.pattern ? ` · ${args.pattern}` : ""}`.trim();
  if (name === "bash" || name === "run_check")
    return `执行 ${args.command ?? name}`;
  if (name === "publish_preview") return "发布或修订会话预览";
  if (name === "delegate_worker") return `委派 ${args.name ?? "Worker"}`;
  return `${name} · ${JSON.stringify(args).slice(0, 600)}`;
}
