import { currentProjectId } from "./project-context";

export const messageReadKey = (projectId: string) => `pidone-message-read-v1:${projectId}`;

export function readAcknowledged(projectId = currentProjectId): Set<string> {
  if (!projectId) return new Set();
  try {
    const value: unknown = JSON.parse(localStorage.getItem(messageReadKey(projectId)) ?? "null");
    return new Set(Array.isArray(value) && value.every(id => typeof id === "string") ? value : []);
  } catch {
    return new Set();
  }
}

export function acknowledgePending(acknowledged: Set<string>, pending: string[], projectId = currentProjectId): { ids: Set<string>; saved: boolean } {
  const ids = new Set([...acknowledged, ...pending]);
  if (!projectId) return { ids, saved: false };
  try {
    localStorage.setItem(messageReadKey(projectId), JSON.stringify([...ids]));
    return { ids, saved: true };
  } catch {
    return { ids, saved: false };
  }
}
