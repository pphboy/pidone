export const MESSAGE_READ_KEY = "pidone-message-read-v1";

export function readAcknowledged(): Set<string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(MESSAGE_READ_KEY) ?? "null");
    return new Set(Array.isArray(value) && value.every(id => typeof id === "string") ? value : []);
  } catch {
    return new Set();
  }
}

export function acknowledgePending(acknowledged: Set<string>, pending: string[]): { ids: Set<string>; saved: boolean } {
  const ids = new Set([...acknowledged, ...pending]);
  try {
    localStorage.setItem(MESSAGE_READ_KEY, JSON.stringify([...ids]));
    return { ids, saved: true };
  } catch {
    return { ids, saved: false };
  }
}
