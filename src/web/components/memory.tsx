import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap } from "@codemirror/commands";
import { BookOpenText, Folder, Globe, Info, LoaderCircle, Pencil, Plus, RefreshCw, Search, SearchX, Trash2, X } from "lucide-react";
import { z } from "zod";
import { memoryCreateSchema, memoryTypeSchema, memoryScopeSchema, type MemoryCreate, type MemoryEntry, type MemoryLibraryItem } from "../../shared/memory";
import type { Role } from "../../shared/contracts";
import { api } from "../api";
import { defineMessages, useI18n } from "../i18n";
import { projectApiPath } from "../project-context";
import { Button, ConfirmDialog, DialogCloseButton, DialogHeader, Select, isComposingKey, restoreDialogFocus, useNativeSelectEscape } from "./ui";
import { useRemovalNotice, useToast } from "./toast";
import "./memory.css";

export const memoryMessages = defineMessages({
  title: "记忆库", new: "新建记忆", edit: "编辑记忆", results: "记忆列表",
  roleNote: "在上下文预算内，当前角色的偏好全文和其他记忆的标题会自动发给所选模型。",
  projectNote: "项目记忆仅用于当前项目。", globalNote: "全局记忆跨项目共享。", fixedScope: "创建后不能更改范围。",
  search: "搜索标题或正文", clearSearch: "清空搜索", clearFilters: "清除筛选", allTypes: "全部类型", allScopes: "全部范围",
  filterType: "按类型筛选", filterScope: "按范围筛选", role: "角色", type: "类型", scope: "范围", name: "标题", body: "正文",
  fact: "事实", preference: "偏好", decision: "决定", procedure: "操作方法", project: "当前项目", global: "全局",
  editEntry: "编辑“{title}”", deleteEntry: "删除“{title}”", create: "创建", save: "保存", delete: "删除", close: "关闭", cancel: "取消",
  discard: "放弃未保存的修改？", discardAction: "放弃修改", discardDetail: "“{title}”的未保存修改将丢失。",
  deleteTitle: "删除记忆", deleteSubject: "删除“{title}”（{role} · {scope}）？", allProjects: "全局（所有项目）",
  deleteProject: "当前项目：{project}", deleteEffect: "此操作不可撤销。已有对话和记忆快照会保留。",
  failure: "操作失败，请重试或检查条目是否已被修改。",
  saveRejected: "未能保存“{title}”。请检查输入后重试。", deleteRejected: "未能删除“{title}”。请重试。",
  conflict: "“{title}”已被修改或删除。请查看当前条目，不能覆盖较新的版本。",
  deleteConflict: "“{title}”已被修改或删除。请刷新列表后再决定。",
  saveUnconfirmed: "无法确认“{title}”是否已保存。刷新列表并核对条目及筛选条件后，再决定是否保存。",
  deleteUnconfirmed: "无法确认“{title}”是否已删除。刷新列表并核对条目及筛选条件后，再决定是否删除。",
  checked: "列表已刷新。请核对当前条目，再决定是否需要重新提交。",
  refreshList: "刷新记忆列表", refreshingList: "正在刷新记忆列表…", checkList: "去清单核对", resumeDraft: "继续编辑草稿：{title}",
  savedOutside: "已保存，此条不在当前结果中。", savedRefreshFailed: "已保存，但无法刷新记忆列表。",
  loading: "正在加载…", reading: "正在读取记忆条目…", readFailure: "无法读取记忆条目。", listFailure: "无法读取记忆列表。", retry: "重试", dismiss: "关闭提示",
  empty: "此角色还没有记忆", emptyHelp: "点击右上角的 + 新建记忆。", noMatches: "没有匹配的记忆", noContent: "暂无正文",
  contentLimit: "正文不能超过 50,000 个字符。", saving: "正在保存…", deleting: "正在删除…",
  used: "已用记忆", none: "尚无读取快照", open: "打开当前条目", deleted: "原条目已删除",
}, {
  title: "Memory library", new: "New memory", edit: "Edit memory", results: "Memories",
  roleNote: "Within the context budget, the selected model receives this role’s preferences in full and other memories by title.",
  projectNote: "Project memories apply only to the current project.", globalNote: "Global memories are shared across projects.", fixedScope: "Scope cannot change after creation.",
  search: "Search title or content", clearSearch: "Clear search", clearFilters: "Clear filters", allTypes: "All types", allScopes: "All scopes",
  filterType: "Filter by type", filterScope: "Filter by scope", role: "Role", type: "Type", scope: "Scope", name: "Title", body: "Content",
  fact: "Fact", preference: "Preference", decision: "Decision", procedure: "Procedure", project: "Project", global: "Global",
  editEntry: "Edit “{title}”", deleteEntry: "Delete “{title}”", create: "Create", save: "Save", delete: "Delete", close: "Close", cancel: "Cancel",
  discard: "Discard unsaved changes?", discardAction: "Discard changes", discardDetail: "Unsaved changes to “{title}” will be lost.",
  deleteTitle: "Delete memory", deleteSubject: "Delete “{title}” ({role} · {scope})?", allProjects: "Global (all projects)",
  deleteProject: "Current project: {project}", deleteEffect: "This cannot be undone. Past conversations and memory snapshots will remain.",
  failure: "Operation failed. Retry or check whether the entry has changed.",
  saveRejected: "Could not save “{title}”. Check your input and try again.", deleteRejected: "Could not delete “{title}”. Try again.",
  conflict: "“{title}” was changed or deleted. Read the current entry; you can’t overwrite a newer version.",
  deleteConflict: "“{title}” was changed or deleted. Refresh the list before deciding whether to delete it.",
  saveUnconfirmed: "Could not confirm that “{title}” was saved. Refresh the list and check the entries and filters before deciding whether to save again.",
  deleteUnconfirmed: "Could not confirm that “{title}” was deleted. Refresh the list and check the entries and filters before deciding whether to delete again.",
  checked: "List refreshed. Check the current entries before deciding whether to try again.",
  refreshList: "Refresh memory list", refreshingList: "Refreshing memory list…", checkList: "Check the list", resumeDraft: "Resume draft: {title}",
  savedOutside: "Saved outside the current results.", savedRefreshFailed: "Saved, but the memory list could not be refreshed.",
  loading: "Loading…", reading: "Loading memory entry…", readFailure: "Could not read memory entry.", listFailure: "Could not read memories.", retry: "Retry", dismiss: "Dismiss message",
  empty: "This role has no memories yet", emptyHelp: "Use + at the top right to create one.", noMatches: "No matching memories", noContent: "No content",
  contentLimit: "Content can’t exceed 50,000 characters.", saving: "Saving…", deleting: "Deleting…",
  used: "Used memories", none: "No read snapshots yet", open: "Open current entry", deleted: "Original entry deleted",
});
const m = memoryMessages;
const roles = ["main", "taskLead", "worker"] as const;
const roleNames = { main: "Main", taskLead: "TaskLead", worker: "Worker" };
const metadata = z.object({ id: z.string().min(1), version: z.number().int().positive(), createdAt: z.string(), updatedAt: z.string() });
const memoryReceipt = memoryCreateSchema.extend(metadata.shape);
const libraryResponse: z.ZodType<MemoryLibraryItem[]> = z.array(memoryReceipt.omit({ content: true }).extend({ excerpt: z.string() }));
const libraryKey = ["memory", "library"] as const;
const detail = (id: string) => `/api/memory/${encodeURIComponent(id)}`;

class MemoryWriteRejected extends Error {
  constructor(readonly status: number) { super("Memory write rejected"); }
}
async function write(path: string, method: "POST" | "PUT" | "DELETE", body: unknown) {
  const response = await fetch(projectApiPath(path), {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000), redirect: "error",
  });
  // A timeout or server error does not prove the mutation was never applied.
  if (response.status >= 400 && response.status < 500 && response.status !== 408) throw new MemoryWriteRejected(response.status);
  if (response.status !== { POST: 201, PUT: 200, DELETE: 204 }[method]) throw new Error("Unconfirmed memory write");
  return response;
}
const isConflict = (error: unknown) => error instanceof MemoryWriteRejected && (error.status === 409 || error.status === 404);
const canFocus = (el: HTMLElement | null | undefined): el is HTMLElement => !!el?.isConnected && !!el.getClientRects().length && !el.matches(":disabled");

const codeAccess = (locked: boolean) => [EditorState.readOnly.of(locked), EditorView.editable.of(!locked)];

function Editor({ value, onChange, name, disabled }: { value: string; onChange: (value: string) => void; name: string; disabled: boolean }) {
  const editable = useRef(new Compartment());
  const viewRef = useRef<EditorView>(null);
  const host = useRef<HTMLDivElement>(null);
  const initial = useRef({ value, name, disabled });
  const change = useEffectEvent(onChange);
  useEffect(() => {
    const start = initial.current;
    const view = new EditorView({ parent: host.current!, state: EditorState.create({ doc: start.value, extensions: [
      editable.current.of(codeAccess(start.disabled)), lineNumbers(), keymap.of(defaultKeymap), EditorView.lineWrapping,
      EditorView.contentAttributes.of({ "aria-label": start.name }),
      EditorView.updateListener.of(update => { if (update.docChanged) change(update.state.doc.toString()); }),
    ] }) });
    viewRef.current = view;
    return () => { viewRef.current = null; view.destroy(); };
  }, []);
  useLayoutEffect(() => { viewRef.current?.dispatch({ effects: editable.current.reconfigure(codeAccess(disabled)) }); }, [disabled]);
  return <div ref={host} className="memory-code" data-long={initial.current.value.length > 200 || initial.current.value.split("\n").length > 6} />;
}

function Marked({ text, query }: { text: string; query: string }) {
  const term = query.trim();
  if (!term) return text;
  const match = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu").exec(text);
  if (!match) return text;
  return <>{text.slice(0, match.index)}<mark>{match[0]}</mark>{text.slice(match.index + match[0].length)}</>;
}

function MemoryDialog({ heading, onClose, busy, first, children }: {
  heading: string; onClose: () => void; busy: boolean; first: React.RefObject<HTMLInputElement | null>; children: ReactNode;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const startedOutside = useRef(false);
  const composing = useRef(false);
  useNativeSelectEscape();
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    first.current?.focus({ preventScroll: true });
    first.current?.setSelectionRange(0, 0);
    return () => node.close();
  }, []);
  const outside = (event: React.MouseEvent<HTMLDialogElement> | React.PointerEvent<HTMLDialogElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return event.target === event.currentTarget && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom);
  };
  return <dialog ref={dialog} className="memory-dialog" aria-labelledby={headingId} aria-modal="true" aria-busy={busy}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!composing.current) onClose(); }}
    onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
    onPointerDown={event => { startedOutside.current = outside(event); }}
    onClick={event => { if (startedOutside.current && outside(event)) onClose(); startedOutside.current = false; }}
    onKeyDown={event => {
      if (event.key === "Escape" && (composing.current || isComposingKey(event.nativeEvent))) { event.preventDefault(); event.stopPropagation(); }
      if (event.key !== "Tab") return;
      const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled), .cm-content[tabindex]")]
        .filter(el => !el.matches("select button") && canFocus(el));
      if (event.target === (event.shiftKey ? stops[0] : stops.at(-1))) {
        event.preventDefault();
        (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
      }
    }}>
    <DialogHeader title={<h2 id={headingId}>{heading}</h2>}><DialogCloseButton label={t(m, "close")} aria-disabled={busy} onClick={onClose} /></DialogHeader>
    {children}
  </dialog>;
}

type Filter = { role: Role; q: string; scope: string; type: string };
const listOptions = ({ role, q, scope, type }: Filter) => {
  const params = new URLSearchParams({ view: "library", role, q });
  if (scope) params.set("scope", scope);
  if (type) params.set("type", type);
  return queryOptions({
    queryKey: [...libraryKey, role, q, scope, type],
    queryFn: async ({ signal }) => libraryResponse.parse(await api<unknown>(`/api/memory?${params}`, undefined, { signal })),
    retry: false,
  });
};

type ReadTarget = { id: string; title?: string; source?: HTMLElement; fromTask?: boolean };
type Draft = { original: MemoryEntry | null; initial: MemoryCreate; value: MemoryCreate; source?: HTMLElement; error?: "saveRejected" | "conflict" };
type Deletion = { entry: MemoryLibraryItem; source: HTMLElement; error?: "deleteRejected" | "deleteConflict" };
type Unconfirmed = { kind: "saveUnconfirmed" | "deleteUnconfirmed"; title: string; role: Role; checked: boolean };

type FocusPlan = { options: (HTMLElement | null | undefined)[]; replace?: HTMLElement; scroll?: boolean };

export function MemoryLibrary({ active, projectName, target, clearTarget }: { active: boolean; projectName: string; target: string | null; clearTarget: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const removedNotice = useRemovalNotice();
  const toast = useToast();
  const [role, setRole] = useState<Role>("main");
  const [q, setQ] = useState("");
  const [searchText, setSearchText] = useState("");
  const [scope, setScope] = useState("");
  const [type, setType] = useState("");
  const [read, setRead] = useState<(ReadTarget & { status: "loading" | "failed" | "retrying" }) | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [discard, setDiscard] = useState<(() => void) | null>(null);
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<Unconfirmed | null>(null);
  const [busy, setBusy] = useState<"saving" | "deleting" | null>(null);
  const [checking, setChecking] = useState(false);
  const [savedRefreshFailed, setSavedRefreshFailed] = useState<string | null>(null);
  const [savedFocus, setSavedFocus] = useState<{ id: string; created: boolean; source: HTMLElement | null } | null>(null);
  const loading = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const saveSequence = useRef(0);
  const checkingRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const composingSearch = useRef(false);
  const composingEditor = useRef(false);
  const focusAfter = useRef<FocusPlan | null>(null);
  const panelId = useId();
  const scopeNoteId = useId();
  const filter = { role, q, scope, type };
  const options = listOptions(filter);
  const filterKey = JSON.stringify(options.queryKey);
  const view = useRef({ active, filterKey });
  view.current = { active, filterKey };
  const list = useQuery({ ...options, enabled: active });
  const filtered = !!(q.trim() || type || scope);
  const dirty = !!draft && (draft.value.title !== draft.initial.title || draft.value.content !== draft.initial.content ||
    draft.value.type !== draft.initial.type || draft.value.scope !== draft.initial.scope);
  const blocked = !!unconfirmed && !unconfirmed.checked;
  const beforeUnload = useEffectEvent((event: BeforeUnloadEvent) => {
    if (dirty || writing.current) { event.preventDefault(); event.returnValue = ""; }
  });

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => beforeUnload(event);
    window.addEventListener("beforeunload", warn);
    return () => { window.removeEventListener("beforeunload", warn); loading.current?.abort(); };
  }, []);

  const rows = () => Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-memory-entry]") ?? []);
  const visible = (row: HTMLElement) => {
    const clip = listRef.current?.getBoundingClientRect(), box = row.getBoundingClientRect();
    return !!clip && box.top >= clip.top - 1 && box.bottom <= clip.bottom + 1;
  };
  useLayoutEffect(() => {
    const plan = focusAfter.current;
    if (plan) {
      focusAfter.current = null;
      if (document.activeElement === plan.replace) plan.replace?.blur();
      const next = [...plan.options, search.current].find(canFocus);
      if (next && restoreDialogFocus(next) && document.activeElement === next && plan.scroll) next.scrollIntoView({ block: "nearest" });
    }
    if (savedFocus) {
      setSavedFocus(null);
      if (!active || editorOpen || deletion || (document.activeElement !== document.body && document.activeElement !== savedFocus.source)) return;
      const row = rows().find(el => el.dataset.memoryEntry === savedFocus.id);
      if (row && savedFocus.created && listRef.current) listRef.current.scrollTop = 0;
      const next = (row && visible(row) ? row : row && rows().find(visible)) || search.current;
      next?.focus({ preventScroll: true });
    }
  });

  const cancelRead = () => {
    loading.current?.abort(); loading.current = null; setRead(null);
  };
  useEffect(() => { if (!active) cancelRead(); }, [active]);

  const clearDraft = () => {
    setDraft(null);
    setEditorOpen(false);
    setUnconfirmed(issue => issue?.kind === "saveUnconfirmed" && issue.checked ? null : issue);
  };
  const closeEditor = () => {
    composingEditor.current = false;
    const opener = draft?.source;
    focusAfter.current = { options: [opener && (!opener.matches("[data-memory-entry]") || visible(opener)) ? opener : null] };
    clearDraft();
  };
  const requestClose = () => {
    if (writing.current || discard) return;
    if (dirty) setDiscard(() => closeEditor);
    else closeEditor();
  };
  const replaceDraft = (run: () => void) => {
    if (writing.current || discard) return;
    if (dirty) setDiscard(() => run);
    else run();
  };
  const begin = (source: HTMLElement) => replaceDraft(() => {
    cancelRead();
    clearDraft();
    const initial: MemoryCreate = { role, scope: "project", type: memoryTypeSchema.safeParse(type).data ?? "fact", title: "", content: "" };
    setDraft({ original: null, initial, value: initial, source });
    setEditorOpen(true);
  });
  const open = async (next: ReadTarget) => {
    if (loading.current && read?.id === next.id) return;
    const retrying = read?.id === next.id && read.status === "failed";
    cancelRead();
    const controller = new AbortController();
    loading.current = controller;
    setRead({ ...next, status: retrying ? "retrying" : "loading" });
    try {
      const original = memoryReceipt.parse(await api<unknown>(detail(next.id), undefined, { signal: controller.signal }));
      if (original.id !== next.id) throw new Error("Mismatched memory response");
      if (loading.current !== controller || controller.signal.aborted || !view.current.active) return;
      const { role: entryRole, scope, type, title, content } = original;
      const initial = { role: entryRole, scope, type, title, content };
      if (next.fromTask) setRole(entryRole);
      setUnconfirmed(issue => issue?.kind === "saveUnconfirmed" && issue.checked ? null : issue);
      setDraft({ original, initial, value: initial, source: next.source });
      setEditorOpen(true);
      setRead(null);
    } catch {
      if (loading.current === controller && !controller.signal.aborted) setRead({ ...next, status: "failed" });
    } finally { if (loading.current === controller) loading.current = null; }
  };
  const selectEntry = (next: ReadTarget) => {
    if (blocked && draft) return;
    // Do not drop the recoverable draft until the replacement actually loads.
    if (loading.current && read?.id === next.id) return;
    replaceDraft(() => void open(next));
  };
  useEffect(() => {
    if (!active || !target || deletion || editorOpen || (blocked && draft)) return;
    selectEntry({ id: target, fromTask: true });
    clearTarget();
  }, [active, target, deletion, editorOpen, blocked]);

  const edit = (fields: Partial<MemoryCreate>) => {
    if (!writing.current) setDraft(current => current && { ...current, value: { ...current.value, ...fields } });
  };
  const valid = !!draft?.value.title.trim() && draft.value.content.length <= 50000;
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft || !valid || !dirty || blocked || writing.current || composingEditor.current || discard || draft.error === "conflict") return;
    writing.current = true;
    const sequence = ++saveSequence.current;
    setBusy("saving");
    setDraft({ ...draft, error: undefined });
    setUnconfirmed(null);
    const { original, value } = draft;
    try {
      const response = original
        ? await write(detail(original.id), "PUT", { title: value.title, content: value.content, type: value.type, expectedVersion: original.version })
        : await write("/api/memory", "POST", value);
      const entry = memoryReceipt.parse(await response.json());
      if (entry.title !== value.title.trim() || entry.content !== value.content || entry.type !== value.type ||
          entry.scope !== value.scope || entry.role !== value.role || (original ? entry.id !== original.id || entry.version !== original.version + 1 : entry.version !== 1)) {
        throw new Error("Mismatched memory receipt");
      }
      closeEditor();
      setSavedRefreshFailed(null);
      const focusSource = canFocus(draft.source) ? draft.source : search.current;
      // Invalidate all library variants, but use the exact submitted view to check visibility.
      // A concurrent navigation to another view must never be mistaken for a filter exclusion.
      void (async () => {
        await client.cancelQueries({ queryKey: libraryKey });
        await client.invalidateQueries({ queryKey: libraryKey, refetchType: "none" });
        try {
          const entries = await client.fetchQuery(options);
          if (!view.current.active || view.current.filterKey !== filterKey || saveSequence.current !== sequence) return;
          const matches = entries.some(row => row.id === entry.id);
          if (!matches) toast(t(m, "savedOutside"));
          setSavedFocus({ id: entry.id, created: !original, source: focusSource });
        } catch {
          if (view.current.filterKey === filterKey && saveSequence.current === sequence) setSavedRefreshFailed(filterKey);
        }
      })();
    } catch (error) {
      if (error instanceof MemoryWriteRejected) setDraft({ ...draft, error: isConflict(error) ? "conflict" : "saveRejected" });
      else setUnconfirmed({ kind: "saveUnconfirmed", title: value.title.trim(), role: value.role, checked: false });
    } finally { writing.current = false; setBusy(null); }
  };

  const requestDelete = (entry: MemoryLibraryItem, source: HTMLElement) => {
    if (blocked || draft || writing.current) return;
    cancelRead();
    setDeletion({ entry, source });
  };
  const cancelDelete = () => {
    if (!deletion || writing.current) return;
    focusAfter.current = { options: [deletion.source] };
    setDeletion(null);
  };
  const remove = async () => {
    if (!deletion || deletion.error === "deleteConflict" || blocked || writing.current) return;
    writing.current = true;
    setBusy("deleting");
    setUnconfirmed(null);
    setDeletion({ ...deletion, error: undefined });
    const { entry, source } = deletion;
    try {
      await write(detail(entry.id), "DELETE", { expectedVersion: entry.version });
      await client.cancelQueries({ queryKey: libraryKey });
      const entries = rows(), index = entries.findIndex(row => row.dataset.memoryEntry === entry.id);
      const neighbors = index < 0 ? [] : [entries[index + 1], entries[index - 1]];
      focusAfter.current = { options: [...neighbors.filter(row => row && visible(row)), ...neighbors], replace: source, scroll: true };
      client.setQueriesData<MemoryLibraryItem[]>({ queryKey: libraryKey }, data => data?.filter(row => row.id !== entry.id));
      setDeletion(null);
      void client.invalidateQueries({ queryKey: libraryKey });
      removedNotice(entry.title);
    } catch (error) {
      if (error instanceof MemoryWriteRejected) setDeletion({ ...deletion, error: isConflict(error) ? "deleteConflict" : "deleteRejected" });
      else {
        focusAfter.current = { options: [source] };
        setDeletion(null);
        setUnconfirmed({ kind: "deleteUnconfirmed", title: entry.title, role: entry.role, checked: false });
      }
    } finally { writing.current = false; setBusy(null); }
  };

  const checkList = async () => {
    if (!unconfirmed || checkingRef.current || writing.current) return;
    cancelRead();
    checkingRef.current = true;
    setChecking(true);
    // Review in the written role. Never reuse a request that began before the uncertain write.
    setRole(unconfirmed.role);
    const review = listOptions({ ...filter, role: unconfirmed.role });
    await client.cancelQueries({ queryKey: review.queryKey, exact: true });
    try {
      await client.fetchQuery(review);
      if (view.current.active && view.current.filterKey === JSON.stringify(review.queryKey)) {
        setUnconfirmed(current => current === unconfirmed ? { ...current, checked: true } : current);
      }
    } catch { /* The list keeps its prior rows and exposes its read error. */ }
    finally { checkingRef.current = false; setChecking(false); }
  };
  const showReview = () => {
    if (writing.current || !unconfirmed) return;
    focusAfter.current = { options: [refreshButton.current], replace: draft?.source };
    composingEditor.current = false;
    setEditorOpen(false);
  };
  const retryList = async (source: HTMLButtonElement) => {
    if (list.isFetching) return;
    const refreshed = await list.refetch({ cancelRefetch: false });
    if (refreshed.isSuccess) {
      setSavedRefreshFailed(null);
      if (document.activeElement === source || document.activeElement === document.body) search.current?.focus({ preventScroll: true });
    }
  };
  const resetScroll = () => { if (listRef.current) listRef.current.scrollTop = 0; };
  const changeRole = (next: Role) => { if (next !== role) { cancelRead(); resetScroll(); setRole(next); } };
  const changeQuery = (query: string) => { cancelRead(); setSearchText(query); setQ(query); resetScroll(); };
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposingKey(event.nativeEvent) || composingSearch.current) return;
    if (event.key === "Escape" && searchText) { event.preventDefault(); event.stopPropagation(); changeQuery(""); }
    if (event.key === "Enter") { event.preventDefault(); rows()[0]?.click(); }
  };
  const draftName = draft?.value.title.trim() || draft?.initial.title || t(m, "new");
  const uncertainDraft = unconfirmed?.kind === "saveUnconfirmed" && !!draft;

  return <section className="memory-library" aria-label={t(m, "title")}>
    <div className="memory-ledger">
      <header className="memory-head">
        <h1>{t(m, "title")}</h1>
        <div className="memory-tabs task-detail-tabs" role="tablist" aria-label={t(m, "role")} onKeyDown={event => {
          const index = roles.indexOf(role);
          const next = ({ ArrowLeft: roles[(index + roles.length - 1) % roles.length], ArrowRight: roles[(index + 1) % roles.length], Home: roles[0], End: roles.at(-1) } as const)[event.key as "ArrowLeft" | "ArrowRight" | "Home" | "End"];
          if (!next) return;
          event.preventDefault(); changeRole(next);
          event.currentTarget.querySelector<HTMLButtonElement>(`[data-role-tab="${next}"]`)?.focus();
        }}>
          {roles.map(r => <button type="button" key={r} data-role-tab={r} id={`${panelId}-${r}`} role="tab" tabIndex={r === role ? 0 : -1}
            aria-selected={r === role} aria-controls={panelId} onClick={() => changeRole(r)}>{roleNames[r]}</button>)}
        </div>
        <div className="search-field memory-search">
          <Search size={14} aria-hidden="true" />
          <input ref={search} type="text" role="searchbox" inputMode="search" maxLength={500} aria-label={t(m, "search")} placeholder={t(m, "search")} value={searchText}
            onChange={e => { if (composingSearch.current) setSearchText(e.target.value); else changeQuery(e.target.value); }}
            onCompositionStart={() => { composingSearch.current = true; }} onCompositionEnd={e => { composingSearch.current = false; changeQuery(e.currentTarget.value); }} onKeyDown={onSearchKey} />
          {searchText && <Button type="button" data-action-hint={t(m, "clearSearch")} aria-label={t(m, "clearSearch")} onClick={() => { changeQuery(""); search.current?.focus(); }}><X size={14} aria-hidden="true" /></Button>}
        </div>
        <Select className="memory-type-filter" aria-label={t(m, "filterType")} value={type} onChange={e => { cancelRead(); setType(e.target.value); resetScroll(); }}>
          <option value="">{t(m, "allTypes")}</option>{memoryTypeSchema.options.map(v => <option key={v} value={v}>{t(m, v)}</option>)}
        </Select>
        <Select className="memory-scope-filter" aria-label={t(m, "filterScope")} value={scope} onChange={e => { cancelRead(); setScope(e.target.value); resetScroll(); }}>
          <option value="">{t(m, "allScopes")}</option>{memoryScopeSchema.options.map(v => <option key={v} value={v}>{t(m, v)}</option>)}
        </Select>
        <Button type="button" variant="primary" className="memory-add" data-action-hint={t(m, "new")} aria-label={t(m, "new")} onClick={e => begin(e.currentTarget)} disabled={blocked}><Plus size={17} aria-hidden="true" /></Button>
      </header>
      <div className="memory-feedbacks">
        {unconfirmed && <div className="memory-feedback memory-write-feedback">
          <span role={unconfirmed.checked ? "status" : "alert"}>{t(m, unconfirmed.checked ? "checked" : unconfirmed.kind, { title: unconfirmed.title })}</span>
          <Button ref={refreshButton} type="button" data-action-hint={t(m, "refreshList")} aria-label={t(m, "refreshList")} aria-disabled={checking} onClick={() => void checkList()}>
            <RefreshCw size={16} className={checking ? "motion-safe:animate-spin" : undefined} aria-hidden="true" />
          </Button>
          {unconfirmed.checked && !uncertainDraft && <Button type="button" aria-label={t(m, "dismiss")} data-action-hint={t(m, "dismiss")} onClick={() => { setUnconfirmed(null); search.current?.focus(); }}><X size={16} aria-hidden="true" /></Button>}
          {checking && <span className="sr-only" role="status">{t(m, "refreshingList")}</span>}
        </div>}
        {uncertainDraft && <Button className="memory-recovery" type="button" variant="outline" size="small" onClick={e => {
          cancelRead(); setDraft({ ...draft, source: e.currentTarget }); setEditorOpen(true);
        }}>{t(m, "resumeDraft", { title: draftName })}</Button>}
        {read && read.status !== "loading" && <div className="memory-feedback"><span role="alert">{t(m, "readFailure")}{read.title && ` ${read.title}`}</span>
          <Button type="button" aria-label={t(m, "retry")} data-action-hint={t(m, "retry")} aria-disabled={read.status === "retrying"}
            onClick={e => void open({ ...read, source: canFocus(read.source) ? read.source : e.currentTarget })}>
            <RefreshCw size={16} className={read.status === "retrying" ? "motion-safe:animate-spin" : undefined} aria-hidden="true" />
          </Button>
        </div>}
        {list.isError && <div className="memory-feedback"><span role="alert">{t(m, savedRefreshFailed === filterKey ? "savedRefreshFailed" : "listFailure")}</span>
          {!blocked && <Button type="button" aria-label={t(m, "retry")} data-action-hint={t(m, "retry")} aria-disabled={list.isFetching} onClick={e => void retryList(e.currentTarget)}><RefreshCw size={16} className={list.isFetching ? "motion-safe:animate-spin" : undefined} aria-hidden="true" /></Button>}
        </div>}
      </div>
      {read && read.status !== "failed" && <span role="status" className="sr-only">{t(m, "reading")}</span>}
      <div className="memory-results" ref={listRef} role="tabpanel" id={panelId} aria-labelledby={`${panelId}-${role}`} aria-busy={list.isFetching}>
        {list.isPending && list.isFetching && <p className="memory-blank" role="status">{t(m, "loading")}</p>}
        {list.data?.length ? <div role="list" aria-label={t(m, "results")}>
          {list.data.map(entry => <div className="memory-row" role="listitem" key={entry.id}>
            <button type="button" className="memory-row-open" data-memory-entry={entry.id} aria-label={t(m, "editEntry", { title: entry.title })}
              aria-describedby={`${panelId}-${entry.id} ${panelId}-${entry.id}-meta`} data-action-hint={t(m, "edit")} aria-busy={read?.id === entry.id && read.status !== "failed"}
              aria-disabled={blocked && !!draft} onClick={e => selectEntry({ id: entry.id, title: entry.title, source: e.currentTarget })}>
              <span className="memory-row-text">
                <strong><Marked text={entry.title} query={q} /></strong>
                <span className="memory-excerpt" id={`${panelId}-${entry.id}`}>{entry.excerpt ? <Marked text={entry.excerpt} query={q} /> : t(m, "noContent")}</span>
              </span>
              <span className="memory-meta" id={`${panelId}-${entry.id}-meta`}><span>{t(m, entry.type)}</span><span className="memory-scope">{entry.scope === "project" ? <Folder size={14} aria-hidden="true" /> : <Globe size={14} aria-hidden="true" />}{t(m, entry.scope)}</span></span>
              <span className="memory-pencil" aria-hidden="true">{read?.id === entry.id && read.status !== "failed" ? <LoaderCircle size={15} className="motion-safe:animate-spin" /> : <Pencil size={15} />}</span>
            </button>
            <Button type="button" className="memory-row-delete" data-memory-delete={entry.id} aria-label={t(m, "deleteEntry", { title: entry.title })}
              data-action-hint={t(m, "delete")} aria-disabled={blocked || uncertainDraft} onClick={e => requestDelete(entry, e.currentTarget)}><Trash2 size={16} aria-hidden="true" /></Button>
          </div>)}
        </div> : list.isSuccess && <div className="memory-blank">
          {filtered ? <SearchX size={26} aria-hidden="true" /> : <BookOpenText size={26} aria-hidden="true" />}
          <strong role="status">{t(m, filtered ? "noMatches" : "empty")}</strong>
          {filtered ? <Button type="button" size="small" variant="outline" onClick={() => { changeQuery(""); setType(""); setScope(""); search.current?.focus(); }}>{t(m, "clearFilters")}</Button>
            : <span>{t(m, "emptyHelp")}</span>}
        </div>}
      </div>
    </div>
    <p className="memory-note"><Info size={15} aria-hidden="true" />{t(m, "roleNote")}</p>

    {editorOpen && draft && <MemoryDialog heading={t(m, draft.original ? "edit" : "new")} busy={busy === "saving"} first={titleInput} onClose={requestClose}>
      <form className="memory-form" onSubmit={event => void save(event)} onCompositionStart={() => { composingEditor.current = true; }} onCompositionEnd={() => { composingEditor.current = false; }}>
        <div className="memory-form-body">
          {draft.error && <div className="memory-feedback memory-write-feedback"><span role="alert">{t(m, draft.error, { title: draftName })}</span></div>}
          {uncertainDraft && <div className="memory-feedback memory-write-feedback"><span role={unconfirmed.checked ? "status" : "alert"}>{t(m, unconfirmed.checked ? "checked" : "saveUnconfirmed", { title: unconfirmed.title })}</span></div>}
          <label>{t(m, "name")}<input ref={titleInput} autoComplete="off" required disabled={!!busy} value={draft.value.title} maxLength={500} onChange={e => edit({ title: e.target.value })} /></label>
          <div className="memory-body-field"><span>{t(m, "body")}</span>
            <Editor disabled={!!busy} value={draft.value.content} name={t(m, "body")} onChange={content => edit({ content })} />
            {draft.value.content.length > 50000 && <p role="alert" className="memory-field-error">{t(m, "contentLimit")}</p>}
          </div>
          <div className="memory-fields">
            <label>{t(m, "type")}<Select disabled={!!busy} value={draft.value.type} onChange={e => edit({ type: memoryTypeSchema.parse(e.target.value) })}>
              {memoryTypeSchema.options.map(v => <option key={v} value={v}>{t(m, v)}</option>)}
            </Select></label>
            {draft.original ? <div className="memory-fixed"><span>{t(m, "scope")}</span><strong>{t(m, draft.value.scope)}</strong></div> : <label>{t(m, "scope")}<Select aria-describedby={scopeNoteId} disabled={!!busy} value={draft.value.scope} onChange={e => edit({ scope: memoryScopeSchema.parse(e.target.value) })}>
              {memoryScopeSchema.options.map(v => <option key={v} value={v}>{t(m, v)}</option>)}
            </Select></label>}
            <div className="memory-fixed"><span>{t(m, "role")}</span><strong>{roleNames[draft.value.role]}</strong></div>
          </div>
          <p className="memory-form-note" id={scopeNoteId}>{t(m, draft.value.scope === "global" ? "globalNote" : "projectNote")} {!draft.original && t(m, "fixedScope")}</p>
          <p className="memory-form-note">{t(m, "roleNote")}</p>
        </div>
        <footer className="memory-form-actions">
          {uncertainDraft && <Button type="button" variant="outline" size="small" aria-disabled={!!busy} onClick={showReview}>{t(m, "checkList")}</Button>}
          <Button type="button" variant="outline" size="small" aria-disabled={!!busy} onClick={requestClose}>{t(m, "cancel")}</Button>
          <Button type="submit" variant="primary" size="small" disabled={!valid || !dirty} aria-disabled={!!busy || blocked || draft.error === "conflict"} aria-busy={busy === "saving"}>
            {t(m, busy === "saving" ? "saving" : draft.original ? "save" : "create")}
          </Button>
        </footer>
      </form>
    </MemoryDialog>}
    {discard && <ConfirmDialog kind="memory-discard" title={t(m, "discard")} cancel={t(m, "cancel")} action={t(m, "discardAction")} onCancel={() => setDiscard(null)} onConfirm={() => {
      setDiscard(null);
      discard();
    }}>{t(m, "discardDetail", { title: draftName })}</ConfirmDialog>}
    {deletion && <ConfirmDialog kind="memory" title={t(m, "deleteTitle")} cancel={t(m, "cancel")} action={t(m, "delete")}
      busy={busy === "deleting"} pendingText={t(m, "deleting")} disabled={deletion.error === "deleteConflict"}
      error={deletion.error && <>{t(m, deletion.error, { title: deletion.entry.title })}{deletion.error === "deleteConflict" && <div><Button type="button" variant="outline" size="small" onClick={() => { cancelDelete(); void list.refetch(); }}>{t(m, "refreshList")}</Button></div>}</>}
      onCancel={cancelDelete} onConfirm={() => void remove()}>
      <p>{t(m, "deleteSubject", { title: deletion.entry.title, role: roleNames[deletion.entry.role], scope: deletion.entry.scope === "global" ? t(m, "allProjects") : t(m, "deleteProject", { project: projectName }) })}</p>
      <p>{t(m, "deleteEffect")}</p>
    </ConfirmDialog>}
  </section>;
}
