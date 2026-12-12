import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { prototypePath } from "../shared/prototype.js";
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

// Interpret the path spellings accepted by the SDK's native file tools.
export function sdkToolPath(cwd: string, input: unknown): string | undefined {
  if (typeof input !== "string" || !input) return;
  let path = input.replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ").replace(/^@/, "");
  if (process.platform === "win32" && !path.includes("\\"))
    path = path.replace(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/|$)/i, "$1:/");
  if (path === "~") path = homedir();
  if (path.startsWith("~/") || (process.platform === "win32" && path.startsWith("~\\")))
    path = join(homedir(), path.slice(2));
  if (path.startsWith("file://")) {
    try { path = fileURLToPath(path); } catch { return; }
  }
  return resolve(cwd, path);
}

// Only the public activity stream needs filtering; the SDK still returns
// the original file to the agent. Resolve aliases to the managed directory.
export function readsPrototypeFile(dataDir: string, cwd: string, input: unknown): boolean {
  const absolute = sdkToolPath(cwd, input);
  if (!absolute) return false;
  const isManaged = (root: string, file: string) => {
    const parts = relative(root, file).split(sep);
    if (parts.length < 5 || parts[2] !== "attachments") return false;
    const directory = parts[3]!.replace(/^\.edit-/, "");
    return prototypePath.safeParse(parts.slice(0, 3).join("/") + "/" + directory + "/").success;
  };
  if (isManaged(dataDir, absolute)) return true;
  try { return isManaged(realpathSync.native(dataDir), realpathSync.native(absolute)); }
  catch { return false; }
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
  if (name === "submit_work_item_result") return "提交分工结果";
  if (name === "delegate_worker") return `委派 ${args.name ?? "Worker"}`;
  return `${name} · ${JSON.stringify(args).slice(0, 600)}`;
}
