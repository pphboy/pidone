import { prototypePath } from "../../shared/prototype";
import { projectPage } from "../project-context";
import { readPreviewView, type PreviewView } from "./preview-frame";

export function previewWindowUrl(params: Record<string, string>, view?: PreviewView): string {
  const search = new URLSearchParams(params);
  const position = readPreviewView(view);
  const hash = position && Object.keys(position).length
    ? "#" + encodeURIComponent(JSON.stringify(position))
    : "";
  return `${projectPage()}/preview?${search}${hash}`;
}

export function readPreviewWindowView(hash: string): PreviewView | undefined {
  if (!hash || hash.length > 10000) return undefined;
  try {
    return readPreviewView(JSON.parse(decodeURIComponent(hash.slice(1))));
  } catch {
    return undefined;
  }
}

type WindowSource =
  | { kind: "message"; session: string; message: string; revision: string; variant: string }
  | { kind: "task"; task: string; prototype: string };

export function readPreviewWindowSource(search: string): WindowSource | undefined {
  const params = new URLSearchParams(search);
  const messageKeys = ["session", "message", "revision", "variant"];
  const taskKeys = ["task", "prototype"];
  const keys = Array.from(params.keys());
  const hasExactly = (expected: string[]) =>
    keys.length === expected.length && expected.every(key => params.getAll(key).length === 1);
  if (hasExactly(messageKeys)) {
    const session = params.get("session")!, message = params.get("message")!;
    const revision = params.get("revision")!, variant = params.get("variant")!;
    if (/^S-[a-zA-Z0-9-]+$/.test(session) && /^msg-[a-f0-9]+$/.test(message) &&
        /^[1-9]\d*$/.test(revision) && /^[a-zA-Z0-9_-]{1,80}$/.test(variant))
      return { kind: "message", session, message, revision, variant };
  } else if (hasExactly(taskKeys)) {
    const task = params.get("task")!, prototype = params.get("prototype")!;
    if (/^T-[a-zA-Z0-9-]+$/.test(task) && prototypePath.safeParse(prototype).success)
      return { kind: "task", task, prototype };
  }
  return undefined;
}
