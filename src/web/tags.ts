import type { Task } from "../shared/contracts.js";
import { tagIdentity } from "../shared/tags.js";

export const TAG_TONES = 8;

// FNV-1a over the normalized identity keeps spelling variants on one tone and
// never depends on task ids, array positions, randomness or browser storage.
export function tagTone(name: string): number {
  let hash = 2166136261;
  for (const character of tagIdentity(name)) {
    hash ^= character.codePointAt(0)!;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % TAG_TONES;
}

export function taskMatchesSearch(
  task: Pick<Task, "title" | "id" | "tags">,
  search: string,
): boolean {
  const needle = tagIdentity(search);
  if (!needle) return true;
  return [task.title, task.id, ...(task.tags ?? [])].some((value) =>
    tagIdentity(value).includes(needle),
  );
}

export function taskMatchesTag(
  task: Pick<Task, "tags">,
  selectedTag: string | null,
): boolean {
  if (!selectedTag) return true;
  const selected = tagIdentity(selectedTag);
  return (task.tags ?? []).some((tag) => tagIdentity(tag) === selected);
}

export function filterTasks(
  tasks: Task[],
  search: string,
  selectedTag: string | null,
): Task[] {
  return tasks.filter(
    (task) =>
      taskMatchesSearch(task, search) && taskMatchesTag(task, selectedTag),
  );
}

// Reorders only this view: exact selection first, then text-search hits, while
// preserving the saved order inside each group.
export function prioritizeTags(
  tags: string[],
  search: string,
  selectedTag: string | null = null,
): string[] {
  const needle = tagIdentity(search),
    selected = selectedTag ? tagIdentity(selectedTag) : "";
  const rank = (tag: string) => {
    const identity = tagIdentity(tag);
    if (selected && identity === selected) return 0;
    if (needle && identity.includes(needle)) return 1;
    return 2;
  };
  return [...tags].sort((a, b) => rank(a) - rank(b));
}
