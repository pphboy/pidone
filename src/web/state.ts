import { currentProjectId } from "./project-context";
import { create } from "zustand";
import { createJSONStorage, persist, type PersistStorage } from "zustand/middleware";
import { replaceEqualDeep } from "@tanstack/react-query";
import type { ActiveWorkersEvent, ChatReference, Message, ReplyActivity } from "../shared/contracts";
export interface DraftFile {
  id: string;
  file: File;
}
export interface QuestionDraft {
  optionIds: string[];
  text: string;
}
export type ChatError = { kind: "raw"; value: unknown } | { kind: "ambiguous"; value: string } | { kind: "fileRead"; value: string } | { kind: "key"; value: "uiThisCommandMustBeRun" | "uiTheCurrentModelCannotAdjust" } | { kind: "files"; value: Array<{ name: string; reason: "uiOnlyImagesUTF8Text" | "uiAtMost5AttachmentsPer" | "uiImagesMustNotExceed5" | "uiTextFilesMustNotExceed" | "uiTotalAttachmentSizeMustNot" }> };
export type TaskReviewEntry = { taskId: string; revision: number | undefined };
interface UIState {
  view: "chat" | "board" | "evolution" | "files" | "memory";
  lastWork: "board" | "evolution" | "files" | "memory";
  split: boolean;
  sidebarWidth: number;
  sessionId: string | null;
  knownMainSessionIds: string[];
  drafts: Record<string, string>;
  references: Record<string, ChatReference[]>;
  questionDrafts: Record<string, QuestionDraft>;
  files: Record<string, DraftFile[]>;
  chatErrors: Record<string, { message: string | ChatError; code?: string }>;
  showSessions: boolean;
  selectedTask: string | null;
  reviewEntry: TaskReviewEntry | null;
  eventsConnected: boolean;
  streams: Record<string, string>;
  replyActivities: Record<string, ReplyActivity>;
  pendingReplyMessages: Record<string, Message | undefined>;
  activeWorkers: ActiveWorkersEvent | null;
  /** Transient board feedback; never persisted with the UI state. */
  notice: { id: number; text: string } | null;
  set(patch: Partial<UIState>): void;
  notify(text: string): void;
  draft(id: string, value: string): void;
  editDraft(id: string, value: string, references: ChatReference[]): void;
  questionDraft(key: string, patch: Partial<QuestionDraft>): void;
  clearQuestionDraft(key: string): void;
  addFiles(id: string, files: DraftFile[]): void;
  removeFile(id: string, fileId: string): void;
  sent(id: string, content: string, fileIds: string[], references?: ChatReference[]): void;
  chatError(id: string, message: string | ChatError, code?: string): void;
}

export function withoutKeys<T>(record: Record<string, T>, ...keys: string[]) {
  if (!keys.some(key => Object.hasOwn(record, key))) return record;
  const rest = { ...record };
  for (const key of keys) delete rest[key];
  return rest;
}

export function clearDeletedSession(id: string, next: string | null) {
  const state = useUI.getState();
  const segment = state.replyActivities[id]?.segment?.id;
  state.set({
    ...(state.sessionId === id ? { sessionId: next } : {}),
    knownMainSessionIds: state.knownMainSessionIds.filter(key => key !== id),
    drafts: withoutKeys(state.drafts, id),
    references: withoutKeys(state.references, id),
    files: withoutKeys(state.files, id),
    chatErrors: withoutKeys(state.chatErrors, id),
    questionDrafts: withoutKeys(state.questionDrafts, ...Object.keys(state.questionDrafts).filter(key => key.startsWith(`${id}:`))),
    streams: withoutKeys(state.streams, id, ...(segment ? [segment] : [])),
    replyActivities: withoutKeys(state.replyActivities, id),
    pendingReplyMessages: withoutKeys(state.pendingReplyMessages, id),
  });
}

const persistedFields = (state: UIState) => ({
  sessionId: state.sessionId,
  knownMainSessionIds: state.knownMainSessionIds,
  drafts: state.drafts,
  references: state.references,
  sidebarWidth: state.sidebarWidth,
  splitWork: state.split ? (state.view === "chat" ? state.lastWork : state.view) : null,
  standaloneChat: !state.split && state.view === "chat",
});
type PersistedUI = ReturnType<typeof persistedFields>;
const jsonStorage = createJSONStorage<PersistedUI>(() => ({
  getItem: (key) => { if (!currentProjectId) return null; try { return localStorage.getItem(key); } catch { return null; } },
  setItem: (key, value) => { if (!currentProjectId) return; try { localStorage.setItem(key, value); } catch { /* Keep the current page usable. */ } },
  removeItem: (key) => { if (!currentProjectId) return; try { localStorage.removeItem(key); } catch { /* Storage is optional. */ } },
}))!;
let lastSavedFields: PersistedUI | undefined;
const storage: PersistStorage<PersistedUI> = {
  ...jsonStorage,
  setItem: (key, value) => {
    // Compare the projection before the JSON adapter. Unchanged draft and
    // reference maps are compared by identity, even during a long reply.
    if (!currentProjectId || replaceEqualDeep(lastSavedFields, value.state) === lastSavedFields) return;
    lastSavedFields = value.state;
    return jsonStorage.setItem(key, value);
  },
  removeItem: key => { lastSavedFields = undefined; return jsonStorage.removeItem(key); },
};

export const useUI = create<UIState>()(
  persist(
    (set) => ({
      view: "board",
      lastWork: "board",
      split: false,
      sidebarWidth: 380,
      sessionId: null,
      knownMainSessionIds: [],
      drafts: {},
      references: {},
      questionDrafts: {},
      files: {},
      chatErrors: {},
      showSessions: false,
      selectedTask: null,
      reviewEntry: null,
      eventsConnected: false,
      streams: {},
      replyActivities: {},
      pendingReplyMessages: {},
      activeWorkers: null,
      notice: null,
      set: (patch) => set("selectedTask" in patch ? { reviewEntry: null, ...patch } : patch),
      notify: (text) => set({ notice: { id: Date.now(), text } }),
      draft: (id, value) =>
        set((state) => ({ drafts: { ...state.drafts, [id]: value } })),
      editDraft: (id, value, references) => set((state) => ({
        drafts: state.drafts[id] === value ? state.drafts : { ...state.drafts, [id]: value },
        references: replaceEqualDeep(state.references, { ...state.references, [id]: references }),
      })),
      questionDraft: (key, patch) =>
        set((state) => ({
          questionDrafts: {
            ...state.questionDrafts,
            [key]: {
              optionIds: [],
              text: "",
              ...state.questionDrafts[key],
              ...patch,
            },
          },
        })),
      clearQuestionDraft: (key) =>
        set((state) => {
          const questionDrafts = { ...state.questionDrafts };
          delete questionDrafts[key];
          return { questionDrafts };
        }),
      addFiles: (id, files) =>
        set((state) => ({
          files: {
            ...state.files,
            [id]: [...(state.files[id] ?? []), ...files],
          },
        })),
      removeFile: (id, fileId) =>
        set((state) => ({
          files: {
            ...state.files,
            [id]: (state.files[id] ?? []).filter((file) => file.id !== fileId),
          },
        })),
      sent: (id, content, fileIds, references = []) =>
        set((state) => {
          const current = state.references[id] ?? [];
          const unchanged = state.drafts[id] === content && replaceEqualDeep(current, references) === current;
          return {
            drafts: unchanged ? { ...state.drafts, [id]: "" } : state.drafts,
            references: unchanged ? { ...state.references, [id]: [] } : state.references,
            files: {
              ...state.files,
              [id]: (state.files[id] ?? []).filter(file => !fileIds.includes(file.id)),
            },
          };
        }),
      chatError: (id, message, code) =>
        set((state) => ({ chatErrors: { ...state.chatErrors, [id]: { message, code } } })),
    }),
    {
      name: `pidone-ui:${currentProjectId ?? "none"}`,
      storage,
      onRehydrateStorage: () => state => { if (state) lastSavedFields = persistedFields(state); },
      merge: (persisted, current) => {
        const saved = persisted as (Partial<UIState> & { splitWork?: unknown; standaloneChat?: unknown }) | undefined;
        const work = saved?.splitWork;
        const validWork = work === "board" || work === "evolution" || work === "files" || work === "memory" ? work : null;
        return { ...current, sessionId: saved?.sessionId ?? current.sessionId, knownMainSessionIds: saved?.knownMainSessionIds ?? [], drafts: saved?.drafts ?? {}, references: saved?.references ?? {}, sidebarWidth: saved?.sidebarWidth ?? current.sidebarWidth, ...(validWork ? { view: validWork, lastWork: validWork, split: true } : saved?.standaloneChat === true ? { view: "chat" as const } : {}) };
      },
      partialize: persistedFields,
    },
  ),
);
// A malformed/non-readable persisted value must not make the first transient
// notification write the default state. The adapter is synchronous.
lastSavedFields ??= persistedFields(useUI.getState());
