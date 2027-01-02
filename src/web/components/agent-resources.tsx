import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import ReactMarkdown from "react-markdown";
import { markdownHintComponents } from "./chat-markdown";
import {
  ArrowLeft, BarChart3, Check, ChevronDown, ChevronRight, FileText, FilterX, Folder, FolderInput,
  Eye, Info, Layers, LoaderCircle, MoreHorizontal, Pencil, Plus, RefreshCw, Save, Search, SlidersHorizontal, Trash2, X,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, serviceApi, ApiError, useAgentResources, useMcpGrants, useProjectSkill, useSkillFile } from "../api";
import { Avatar, Button, DialogCloseButton, DialogHeader, Select, cn, isComposingKey, restoreDialogFocus } from "./ui";
import type { MainSettings, Role, ThinkingLevel } from "../../shared/contracts";
import type {
  AgentResourcesView, GlobalSkillDetail, GlobalSkillSummary,
  ResourceFileNode, ResourceMutationResult, RoleResourcesView, SkillFileView,
} from "../../shared/agent-resources";
import { useI18n } from "../i18n";
import { currentProjectId } from "../project-context";
import { agentResourcesMessages as m } from "../i18n/agent-resources.messages";
import { chatUiMessages as uiMessages } from "../i18n/chat-ui.messages";
import { getLocale } from "../i18n";
import { presentError } from "../presentation";
import { SkillRoleAssignment } from "./skill-role-assignment";
import { McpRoleSetting } from "./mcp-role-settings";
import { GlobalSkillLoading } from "./global-skill-loading";
import { SkillIcon, SkillsSearch } from "./skills-settings-controls";
import "./agent-resources.css";
import { useRemovalNotice, useToast } from "./toast";

const sourceName = (source: string) => ({ pidone: "PiDone", claude: "Claude", codex: "Codex", shared: "Shared (.agents)", universal: "Universal" } as Record<string, string>)[source] ?? source;
const roleList: { id: Role; name: string }[] = [
  { id: "main", name: "Main" },
  { id: "taskLead", name: "TaskLead" },
  { id: "worker", name: "Worker" },
];
type DeleteTarget =
  | { kind: "skill"; skillId: string; name: string; version: string; roles: Role[]; sourceDirectory: string; dirty?: boolean }
  | { kind: "file" | "folder"; skillId: string; skillName: string; path: string; version: string; roles: Role[]; dirty?: boolean };
type Drafts = Record<string, string>;
const draftKey = (skillId: string, path: string) => `${skillId}\u0000${path}`;
type CleanupWarning = { sequence: number; name: string; diagnostic?: string };

// Restore focus after removing its control, not after the user has moved elsewhere.
function focusAfterCommit(target: HTMLElement | null, previous?: Element | null) {
  if (target?.isConnected && target.getClientRects().length &&
      (document.activeElement === document.body || document.activeElement === previous)) {
    target.focus({ preventScroll: true });
  }
}

function withoutRemovedFiles(tree: ResourceFileNode, removed: (path: string) => boolean): ResourceFileNode {
  if (!tree.children) return tree;
  return { ...tree, children: tree.children.filter(node => !removed(node.path)).map(node => withoutRemovedFiles(node, removed)) };
}

function migrationWarning(warning: string, t: ReturnType<typeof useI18n>["t"]) {
  const conflict = /^Skill (.+) 与全局内容冲突，旧文件和选择保留在 (.+)$/.exec(warning);
  const failed = /^Skill (.+) 无法迁移，旧文件和选择保留在 (.+)$/.exec(warning);
  const match = conflict ?? failed;
  return match ? `${t(m, conflict ? "migrationConflict" : "migrationFailed", { name: match[1]!, path: match[2]! })}\n${warning}` : warning;
}

function sortNodes(nodes: ResourceFileNode[]): ResourceFileNode[] {
  return [...nodes].sort((a, b) => {
    if (a.path === "SKILL.md") return -1;
    if (b.path === "SKILL.md") return 1;
    if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}
function roleNames(roles: Role[], none: string, locale: string) {
  return roles.length
    ? roles.map((role) => roleList.find((item) => item.id === role)!.name).join(locale === "zh-CN" ? "、" : ", ")
    : none;
}
function fileLanguage(path: string) {
  return /\.md$/i.test(path) ? "markdown" : "text";
}

function SkillContent({ path, file }: { path: string; file: SkillFileView }) {
  const { t, locale } = useI18n();
  if (file.binary) {
    if (file.mimeType.startsWith("image/") && file.mimeType !== "image/svg+xml")
      return <div className="ar-image-file">
        <img src={`data:${file.mimeType};base64,${file.content}`} alt={path} />
      </div>;
    return <div className="ar-binary-file">
      <FileText size={26} />
      <strong>{path}</strong>
      <small>{t(m, "binary", { type: file.mimeType, size: file.size.toLocaleString(locale) })}</small>
    </div>;
  }
  if (fileLanguage(path) === "markdown")
    return <div className="ar-markdown">
      <ReactMarkdown components={markdownHintComponents}>{file.content.replace(/^---\n[\s\S]*?\n---\n?/, "")}</ReactMarkdown>
    </div>;
  return <pre className="ar-code"><code>{file.content}</code></pre>;
}

function SkillActions({ target, label, onDelete, busy }: { target: DeleteTarget; label: string; busy?: boolean; onDelete(target: DeleteTarget, trigger: HTMLButtonElement): void }) {
  const { t } = useI18n();
  const trigger = useRef<HTMLButtonElement>(null);
  const openingDialog = useRef(false);
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild disabled={busy}>
      <SkillIcon ref={trigger} className="ar-row-menu" data-skill-menu-trigger label={label}>
        <MoreHorizontal size={16} aria-hidden="true" />
      </SkillIcon>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content className="ar-context-menu" data-skill-menu aria-label={t(m, "skillActions")}
        onPointerMoveCapture={event => { if (event.pointerType === "mouse") event.currentTarget.dataset.inputMode = "pointer"; }}
        onKeyDownCapture={event => { event.currentTarget.dataset.inputMode = "keyboard"; }}
        align="end" sideOffset={4} collisionPadding={12} onCloseAutoFocus={(event) => {
          if (openingDialog.current) { event.preventDefault(); openingDialog.current = false; }
        }}>
        <DropdownMenu.Item onSelect={() => {
          if (trigger.current) { openingDialog.current = true; onDelete(target, trigger.current); }
        }}><Trash2 size={14} />{target.kind === "skill" ? t(m, "deleteSkill") : target.kind === "folder" ? t(m, "deleteDirectory") : t(m, "deleteFile")}</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

function FileTree({ nodes, current, drafts, skillId, onSelect, onMenu, onCreate, createFolder, renderCreate, expansion, busy }: {
  nodes: ResourceFileNode[];
  current: string;
  drafts: Record<string, string>;
  skillId: string;
  busy?: boolean;
  onSelect(path: string): void;
  onMenu?(target: DeleteTarget, trigger: HTMLButtonElement): void;
  onCreate?(folder: string, trigger: HTMLButtonElement): void;
  createFolder?: string | null;
  renderCreate?: (folder: string) => React.ReactNode;
  expansion?: [ReadonlySet<string>, (update: (previous: ReadonlySet<string>) => Set<string>) => void];
}) {
  const { t } = useI18n();
  const local = useState<ReadonlySet<string>>(() => new Set());
  const [expanded, setExpanded] = expansion ?? local;
  const branch = (items: ResourceFileNode[]): React.ReactNode => <ul>
    {sortNodes(items).map((node) => node.kind === "directory" ? <li key={node.path}>
      <div className="ar-tree-folder-row">
        <button type="button" className="ar-tree-folder" aria-expanded={expanded.has(node.path)} data-action-hint={node.path} data-hint-when-disabled aria-description={node.path === node.name ? undefined : node.path}
          aria-disabled={busy} onClick={() => !busy && setExpanded((current) => {
            const next = new Set(current);
            if (next.has(node.path)) next.delete(node.path); else next.add(node.path);
            return next;
          })}>
          {expanded.has(node.path) ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
          <Folder size={13} /><span>{node.name}</span>
        </button>
        {onCreate && <SkillIcon label={t(m, "newIn", { name: node.path })} aria-disabled={busy} onClick={event => onCreate(node.path, event.currentTarget)}><Plus size={14} aria-hidden="true" /></SkillIcon>}
        {onMenu && <SkillActions busy={busy} target={{ kind: "folder", skillId, skillName: "", path: node.path, version: node.version, roles: [] }}
          label={t(m, "folderActions", { name: node.path })} onDelete={onMenu} />}
      </div>
      {createFolder === node.path && renderCreate?.(node.path)}
      {expanded.has(node.path) && branch(node.children ?? [])}
    </li> : <li key={node.path}>
      <div className={cn("ar-tree-file-row", current === node.path && "is-selected")}>
        <button type="button" className="ar-tree-file" aria-pressed={current === node.path}
          aria-label={t(m, "openPath", { name: node.path })} data-action-hint={node.path} data-hint-when-disabled aria-disabled={busy} onClick={() => { if (!busy) onSelect(node.path); }}>
          <FileText size={13} />
          <span>{node.path === "SKILL.md" ? t(m, "mainInstructions") : node.name}</span>
          {node.path === "SKILL.md" && <small>SKILL.md</small>}
          {node.path in drafts && <i className="ar-draft-dot" aria-label={t(m, "unsaved") } />}
        </button>
        {node.path !== "SKILL.md" && onMenu && <SkillActions busy={busy}
          target={{ kind: "file", skillId, skillName: "", path: node.path, version: node.version, roles: [] }}
          label={t(m, "fileActions", { name: node.path })} onDelete={onMenu} />}
      </div>
    </li>)}
  </ul>;
  return <nav className="ar-file-tree" aria-label={t(m, "skillFileDirectory") }>{branch(nodes)}</nav>;
}

function InlineCreate({ folder, onCancel, onCreate }: {
  folder: string;
  onCancel(): void;
  onCreate(name: string, form: HTMLFormElement): Promise<void>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(""), [error, setError] = useState<unknown>(null), [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const composing = useRef(false);
  return <form aria-busy={saving} className="ar-inline-create" aria-label={folder ? t(m, "newInFolder", { name: folder }) : t(m, "newFile")}
    onSubmit={async (event) => {
      event.preventDefault();
      if (pending.current || composing.current) return;
      pending.current = true;
      setError(null); setSaving(true);
      try { await onCreate(name.trim(), event.currentTarget); }
      catch (failure) { setError(failure); }
      finally { pending.current = false; setSaving(false); }
    }}>
    <div>
      <input autoFocus aria-label={t(m, "newFileName") } placeholder={folder ? "notes.md" : "references/notes.md"}
        data-action-hint={t(m, "useDirectoryFilenameToCreateSubdirectories")} aria-description={t(m, "useDirectoryFilenameToCreateSubdirectories")} value={name}
        readOnly={saving} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={event => { if (event.key === "Enter" && (composing.current || isComposingKey(event.nativeEvent))) event.preventDefault(); }}
        onChange={(event) => { setName(event.target.value); setError(null); }} required />
      <SkillIcon type="submit" label={t(m, saving ? "saving" : "createFile")} aria-disabled={saving}>
        {saving ? <LoaderCircle size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
      </SkillIcon>
      <SkillIcon label={t(m, "cancelNewFile")} data-skills-back disabled={saving} onClick={onCancel}><X size={14} aria-hidden="true" /></SkillIcon>
    </div>
    {error != null && error !== "" && <p role="alert">{t(m, "operationError", { error: presentError(getLocale(), error) })}</p>}
  </form>;
}

const emptyExpansion: ReadonlySet<string> = new Set();

function SkillsSettings({ enabled, projectName }: { enabled: boolean; projectName?: string }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const library = useQuery({ queryKey: ["global-skills"], queryFn: ({ signal }) => serviceApi<{ skills: GlobalSkillSummary[] }>("/api/skills", undefined, { signal }), enabled: enabled && !projectName, retry: false });
  const projectLibrary = useAgentResources(enabled && !!projectName);
  const libraryQuery = projectName ? projectLibrary : library;
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("");
  const [scope, setScope] = useState("");
  const [view, setView] = useState<"list" | "file" | "new" | "loading">("list");
  const [opened, setOpened] = useState<GlobalSkillSummary | null>(null);
  const [currentPath, setCurrentPath] = useState("SKILL.md");
  const [drafts, setDrafts] = useState<Drafts>({});
  const [versions, setVersions] = useState<Record<string, string>>({});
  const [expansions, setExpansions] = useState<Record<string, ReadonlySet<string>>>({});
  const [editing, setEditing] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<unknown>(null);
  const [warnings, setWarnings] = useState<CleanupWarning[]>([]);
  const warningSequence = useRef(0);
  const showToast = useToast();
  const removedNotice = useRemovalNotice();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<"refresh" | "save" | "create" | "delete" | null>(null);
  const pending = useRef(false);
  const importPending = useRef(false);
  const latestInput = useRef<string | undefined>(undefined);
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);
  const [name, setName] = useState(""), [description, setDescription] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const menuOrigin = useRef<HTMLButtonElement | null>(null);
  const deleteDialogOrigin = useRef<Element | null>(null);
  const skillRegion = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const reader = useRef<HTMLDivElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<Element | null>(null);
  const createOrigin = useRef<HTMLButtonElement | null>(null);
  const listReturn = useRef<{ opener: HTMLButtonElement; top: number } | null>(null);
  const skills = libraryQuery.data?.skills;
  const selected = view === "file" && opened ? skills?.find(skill => skill.id === opened.id) ?? { ...opened, available: false } : null;
  const projectResources = projectName ? projectLibrary.data : undefined;
  const projectSkillsById = useMemo(() => new Map(projectResources?.skills.map(skill => [skill.id, skill])), [projectResources]);
  const endpoint = selected && `${selected.scope === "project" ? "/api/agent-resources/skills" : "/api/skills"}/${selected.id}`;
  const read = selected?.scope === "project" ? api : serviceApi;
  const detail = useQuery({ queryKey: ["global-skills", "skill", selected?.id], queryFn: ({ signal }) => read<GlobalSkillDetail>(endpoint!, undefined, { signal }), enabled: enabled && !!selected?.available, retry: false });
  const file = useQuery({ queryKey: ["global-skills", "file", selected?.id, currentPath], queryFn: ({ signal }) => read<SkillFileView>(`${endpoint}/file?path=${encodeURIComponent(currentPath)}`, undefined, { signal }), enabled: enabled && !!selected?.available, retry: false });
  const impact = useQuery({ queryKey: ["skill-delete-impact", deleting?.kind === "skill" ? deleting.skillId : null], queryFn: ({ signal }) => api<AgentResourcesView>("/api/agent-resources", undefined, { signal }), enabled: enabled && !!currentProjectId && deleting?.kind === "skill", retry: false, staleTime: 0, refetchOnMount: "always" });
  const managed = selected?.available && selected.ownership === "managed";
  const draft = selected ? drafts[draftKey(selected.id, currentPath)] : undefined;
  const value = draft ?? file.data?.content ?? "";
  const dirty = draft !== undefined && draft !== file.data?.content;
  const matchesFilters = (skill: GlobalSkillSummary) => (!source || skill.sources.some(item => item === source)) && (!scope || skill.scope === scope) &&
    [skill.name, skill.description, skill.directory].some(text => text.toLowerCase().includes(search.trim().toLowerCase()));
  const visible = (skills ?? []).filter(matchesFilters);
  const currentFilters = useRef(matchesFilters);
  currentFilters.current = matchesFilters;
  const visibleList = useRef(false);
  visibleList.current = enabled && view === "list";
  const start = (operation: NonNullable<typeof busy>) => {
    if (pending.current) return false;
    pending.current = true; setBusy(operation); setError(null);
    return true;
  };
  const finish = () => { pending.current = false; setBusy(null); };
  useLayoutEffect(() => {
    if (view === "file") focusAfterCommit(back.current, returnTo.current);
    if (view !== "list" || !listReturn.current) return;
    const { opener, top } = listReturn.current;
    listReturn.current = null;
    if (list.current) list.current.scrollTop = top;
    const target = opener.isConnected && opener.getClientRects().length ? opener : searchField.current;
    focusAfterCommit(target, returnTo.current);
    if (list.current && target === opener && document.activeElement === opener && list.current.contains(opener)) {
      const row = opener.getBoundingClientRect(), viewport = list.current.getBoundingClientRect();
      if (row.bottom <= viewport.top || row.top >= viewport.bottom) opener.scrollIntoView({ block: "nearest" });
    }
  }, [view]);
  const leaveList = (opener: HTMLButtonElement, next: "new" | "loading" | "file") => {
    listReturn.current = { opener, top: list.current?.scrollTop ?? 0 };
    returnTo.current = opener;
    setError(null);
    setView(next);
  };
  const backToList = () => {
    returnTo.current = document.activeElement;
    setOpened(null); setCreating(null); setShowInfo(false); setEditing(false); setError(null);
    setView("list");
  };
  const restoreFocus = () => {
    const origin = menuOrigin.current;
    menuOrigin.current = null;
    const exit = deleteDialogOrigin.current;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      // After the nested focus scope closes, Radix may return to the parent dialog itself.
      if (active !== skillRegion.current?.closest('[role="dialog"]') && active !== document.body && active !== exit) return;
      focusAfterCommit(origin?.isConnected && origin.getClientRects().length ? origin :
        reader.current?.querySelector<HTMLButtonElement>('.ar-tree-file[aria-pressed="true"]') ?? back.current ?? searchField.current, active);
    });
  };
  const beginCreateFile = (folder: string, trigger: HTMLButtonElement) => {
    if (pending.current) return;
    createOrigin.current = trigger;
    setCreating(folder);
  };
  const cancelCreateFile = () => {
    focusAfterCommit(createOrigin.current, document.activeElement);
    setCreating(null);
  };
  const resetListScroll = () => { if (list.current) list.current.scrollTop = 0; };
  const libraryKey = [projectName ? "agent-resources" : "global-skills"] as const;
  const hasListedSkill = (id: string) => client.getQueryData<{ skills: GlobalSkillSummary[] }>(libraryKey)?.skills.some(skill => skill.id === id);
  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: ["global-skills"] }), client.invalidateQueries({ queryKey: ["agent-resources"] })]); };
  const rescan = async () => {
    if (!start("refresh")) return;
    try {
      await (projectName ? api : serviceApi)(projectName ? "/api/agent-resources/refresh" : "/api/skills/refresh", {});
      await refresh();
    } catch (failure) { setError(failure); }
    finally { finish(); }
  };
  const editorOrigin = useRef<Element | null>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!editorRef.current || !editorOrigin.current) return;
    focusAfterCommit(editorRef.current, editorOrigin.current);
    editorOrigin.current = null;
  }, [currentPath, editing, file.data, file.error]);
  const setFile = (skillId: string, path: string, focusFrom?: Element | null) => {
    editorOrigin.current = focusFrom ?? null;
    setCurrentPath(path);
    setEditing(current => current || drafts[draftKey(skillId, path)] !== undefined);
    setCreating(null); setError(null);
  };
  const setDraft = (skillId: string, path: string, content: string) => {
    const key = draftKey(skillId, path);
    latestInput.current = content;
    if (file.data) {
      const version = file.data.version;
      setVersions(current => current[key] ? current : { ...current, [key]: version });
    }
    setDrafts(current => ({ ...current, [key]: content }));
  };
  const clearDrafts = (matches: (key: string) => boolean) => {
    setDrafts(current => Object.fromEntries(Object.entries(current).filter(([key]) => !matches(key))));
    setVersions(current => Object.fromEntries(Object.entries(current).filter(([key]) => !matches(key))));
  };
  const save = async (trigger: HTMLButtonElement) => {
    if (!selected || !file.data || draft === undefined || !dirty || !start("save")) return;
    const key = draftKey(selected.id, currentPath);
    latestInput.current = draft;
    try {
      const saved = await serviceApi<SkillFileView>(`/api/skills/${selected.id}/file`, {
        path: currentPath, content: draft, expectedVersion: versions[key] ?? file.data.version,
      });
      const queryKey = ["global-skills", "file", selected.id, currentPath];
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, saved);
      if (latestInput.current === draft) {
        clearDrafts(path => path === key);
        const active = document.activeElement;
        focusAfterCommit(edit.current, active?.matches(".ar-body-input") && reader.current?.contains(active) ? active : trigger);
        setEditing(false);
      } else {
        setVersions(current => ({ ...current, [key]: saved.version }));
      }
      void refresh();
    } catch (failure) {
      setError(failure);
      if (!(failure instanceof ApiError) || failure.status === 409 || failure.status >= 500) await refresh();
    } finally { finish(); }
  };
  const createFile = async (skillId: string, folder: string, name: string, form: HTMLFormElement) => {
    const path = [folder, name].filter(Boolean).join("/");
    if (!start("create")) return;
    try {
      const created = await serviceApi<SkillFileView>(`/api/skills/${skillId}/files`, { path, content: "" });
      client.setQueryData(["global-skills", "file", skillId, path], created);
      const active = document.activeElement;
      setFile(skillId, path, form.contains(active) ? active : null);
      setEditing(true);
      void refresh();
    } catch (failure) {
      if (!(failure instanceof ApiError) || failure.status === 409 || failure.status >= 500) await refresh();
      throw failure;
    } finally { finish(); }
  };
  const createSkill = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!start("create")) return;
    try {
      const created = await serviceApi<GlobalSkillSummary>("/api/skills", { name: name.trim(), description: description.trim() });
      await refresh();
      setName(""); setDescription(""); backToList();
      if (!currentFilters.current(created) || !hasListedSkill(created.id)) showToast(t(m, "skillAdded", { name: created.name }));
    } catch (failure) { setError(failure); }
    finally { finish(); }
  };
  const chooseDirectory = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget, chosen = Array.from(input.files ?? []);
    input.value = "";
    if (!chosen.length || importPending.current) return;
    importPending.current = true;
    setImporting(true); setImportError(null);
    try {
      const roots = new Set(chosen.map((file) => file.webkitRelativePath.split("/")[0]));
      if (roots.size !== 1 || chosen.some((file) => !file.webkitRelativePath.includes("/")))
        throw new Error(t(m, "chooseFolder"));
      const files = await Promise.all(chosen.map(async (file) => {
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
          reader.onerror = () => reject(new Error(t(m, "readNameFailed", { name: file.name })));
          reader.readAsDataURL(file);
        });
        return { path: file.webkitRelativePath, data };
      }));
      if (!files.some((file) => file.path.endsWith("/SKILL.md")))
        throw new Error(t(m, "rootRequired"));
      const imported = await serviceApi<GlobalSkillSummary>("/api/skills/import", { files });
      await refresh();
      if (!visibleList.current || !currentFilters.current(imported) || !hasListedSkill(imported.id)) showToast(t(m, "imported", { name: imported.name }));
    } catch (failure) { setImportError(failure); }
    finally { importPending.current = false; setImporting(false); }
  };
  const openMenu = (target: DeleteTarget, trigger: HTMLButtonElement) => {
    if (pending.current) return;
    menuOrigin.current = trigger;
    setDeleting({ ...target, dirty: Object.keys(drafts).some(key => target.kind === "skill"
      ? key.startsWith(`${target.skillId}\u0000`)
      : target.kind === "folder" ? key.startsWith(draftKey(target.skillId, `${target.path}/`)) : key === draftKey(target.skillId, target.path)) });
  };
  const closeDelete = () => {
    deleteDialogOrigin.current = document.activeElement;
    setDeleting(null);
  };
  const confirmDelete = async () => {
    if (!deleting || !start("delete")) return;
    const id = deleting.skillId;
    const prefix = `${id}\u0000`;
    const detailKey = ["global-skills", "skill", id];
    const removed = (path: string) => deleting.kind === "skill" || path === deleting.path ||
      (deleting.kind === "folder" && path.startsWith(`${deleting.path}/`));
    try {
      const result = await serviceApi<ResourceMutationResult>(
        `/api/skills/${id}/${deleting.kind === "skill" ? "delete-skill" : "delete"}`,
        { ...(deleting.kind === "skill" ? {} : { path: deleting.path }), expectedVersion: deleting.version, confirmed: true },
      );
      if (result.committed !== true) throw new Error(t(m, "deleteUnconfirmed"));
      // In-flight reads may still describe the pre-deletion state. Patch the confirmed
      // scope before reopening controls; a failed re-read must not resurrect it.
      await Promise.all([client.cancelQueries({ queryKey: ["global-skills"] }), client.cancelQueries({ queryKey: ["agent-resources"] })]);
      clearDrafts(key => key.startsWith(prefix) && removed(key.slice(prefix.length)));
      if (deleting.kind === "skill") {
        client.setQueryData<{ skills: GlobalSkillSummary[] }>(["global-skills"], current => current && ({ ...current, skills: current.skills.filter(skill => skill.id !== id) }));
        client.setQueryData<AgentResourcesView>(["agent-resources"], current => current && ({ ...current,
          skills: current.skills.filter(skill => skill.id !== id),
          roles: current.roles.map(role => ({ ...role, skillIds: role.skillIds.filter(skillId => skillId !== id) })),
        }));
        setExpansions(current => Object.fromEntries(Object.entries(current).filter(([skillId]) => skillId !== id)));
        backToList();
      } else {
        client.setQueryData<GlobalSkillDetail>(detailKey, current => current && ({ ...current, tree: withoutRemovedFiles(current.tree, removed) }));
        if (removed(currentPath)) { setFile(id, "SKILL.md"); setEditing(drafts[draftKey(id, "SKILL.md")] !== undefined); }
        if (creating !== null && removed(creating)) setCreating(null);
      }
      if (!result.cleanup.ok) {
        const warning = { sequence: ++warningSequence.current, name: deleting.kind === "skill" ? deleting.name : `${deleting.skillName}/${deleting.path}`, diagnostic: result.cleanup.message };
        setWarnings(current => [...current, warning]);
      } else removedNotice(deleting.kind === "skill" ? deleting.name : `${deleting.skillName}/${deleting.path}`);
      // The next render switches the active path before issuing any new reads.
      requestAnimationFrame(() => void refresh());
    } catch (failure) {
      await refresh();
      const currentLibrary = client.getQueryState(libraryKey);
      const currentDetail = client.getQueryState<GlobalSkillDetail>(detailKey);
      const contains = (tree: ResourceFileNode): boolean => removed(tree.path) || !!tree.children?.some(contains);
      const stillExists = deleting.kind === "skill"
        ? currentLibrary?.status !== "success" || hasListedSkill(id)
        : currentDetail?.status !== "success" || !currentDetail.data || contains(currentDetail.data.tree);
      if (!stillExists) {
        if (deleting.kind === "skill") backToList();
        else if (removed(currentPath)) { setFile(id, "SKILL.md"); setEditing(drafts[draftKey(id, "SKILL.md")] !== undefined); }
      }
      setError(failure instanceof ApiError && failure.status < 500 ? failure : new Error(`${t(m, "deleteUnconfirmed")} ${presentError(locale, failure)}`));
    } finally { closeDelete(); finish(); }
  };
  const operationError = (failure: unknown) => t(m, "operationError", { error: presentError(locale, failure) });
  const readError = (label: string, query: { error: unknown; isFetching: boolean; refetch(options: { cancelRefetch: boolean }): Promise<unknown> }, fallback?: () => HTMLElement | null) => <div className="ar-state error" role="alert">
    {label}{presentError(locale, query.error)}
    <SkillIcon label={t(m, query.isFetching ? "loading" : "retry")} aria-disabled={query.isFetching} onClick={async event => {
      if (query.isFetching) return;
      const trigger = event.currentTarget;
      await query.refetch({ cancelRefetch: false });
      requestAnimationFrame(() => { if (!trigger.isConnected) focusAfterCommit(fallback?.() ?? back.current, trigger); });
    }}>{query.isFetching ? <LoaderCircle size={15} aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}</SkillIcon>
  </div>;
  const metadata = (skill: GlobalSkillSummary) => `${skill.sources.map(sourceName).join(" + ")} · ${t(m, skill.scope === "global" ? "globalScope" : "projectScope")}`;
  const backIcon = (ref?: React.Ref<HTMLButtonElement>) => <SkillIcon ref={ref} label={t(m, "backToSkillList")} data-skills-back={creating === null || detail.error ? true : undefined}
    aria-disabled={!!busy} onClick={() => { if (!pending.current) backToList(); }}><ArrowLeft size={16} aria-hidden="true" /></SkillIcon>;

  return <div ref={skillRegion} className={cn("ar-project-skills", projectName && "ar-with-matrix")}>
    <input ref={picker} type="file" multiple hidden
      {...{ webkitdirectory: "", directory: "" }} aria-label={t(m, "skillDirectoryPicker")} onChange={chooseDirectory} />
    {!!warnings.length && <div className="ar-cleanup-warnings">
      {warnings.map((warning) => {
        const { name } = warning;
        return <div className="ar-cleanup-warning" key={warning.sequence}>
          <div role="alert">{t(m, "deleteCleanupWarning", { name })}{warning.diagnostic && <p>{warning.diagnostic}</p>}</div>
          <SkillIcon label={t(m, "dismissCleanupWarning", { name })} onClick={event => {
            focusAfterCommit(view === "list" ? searchField.current : back.current, event.currentTarget);
            setWarnings(current => current.filter(item => item !== warning));
          }}><X size={14} aria-hidden="true" /></SkillIcon>
        </div>;
      })}
    </div>}
    {/* Keep the list mounted while reading so the same row can regain focus. */}
    <div className="ar-skills-list-view" hidden={view !== "list"}>
      <header className="ar-page-header">
        <div className="ar-page-toolbar"><h3>Skills</h3>{skills && (skills.length > 0 || !libraryQuery.error) && <span>{t(m, "skillCount", { count: skills.length.toLocaleString(locale) })}</span>}</div>
        <p className="ar-page-scope">{projectName ? t(m, "matrixProject", { project: projectName }) : t(m, "globalLibraryScope")}</p>
      </header>
      <div className="ar-list-toolbar">
        <SkillsSearch inputRef={searchField} label={t(m, "searchSkillLibrary")} value={search}
          onChange={value => { setSearch(value); resetListScroll(); }} />
        <div className="ar-matrix-filters">
          <Select aria-label={t(m, "source")} value={source} onChange={event => { setSource(event.target.value); resetListScroll(); }}>
            <option value="">{t(m, "allSources")}</option>{["pidone", "claude", "codex", "shared", "universal"].map(item => <option key={item} value={item}>{sourceName(item)}</option>)}
          </Select>
          {projectName && <Select aria-label={t(m, "allScopes")} value={scope} onChange={event => { setScope(event.target.value); resetListScroll(); }}>
            <option value="">{t(m, "allScopes")}</option><option value="global">{t(m, "globalScope")}</option><option value="project">{t(m, "projectScope")}</option>
          </Select>}
        </div>
        <div className="ar-list-actions">
          <SkillIcon label={t(m, busy === "refresh" ? "loading" : "refreshSkills")} aria-disabled={!!busy} onClick={() => void rescan()}>
            {busy === "refresh" ? <LoaderCircle size={16} aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
          </SkillIcon>
          <SkillIcon label={t(m, "manageLoading")} disabled={!!busy} onClick={event => leaveList(event.currentTarget, "loading")}><Layers size={16} aria-hidden="true" /></SkillIcon>
          <SkillIcon label={t(m, importing ? "importing" : "chooseASkillDirectoryToImport")} aria-disabled={importing} onClick={() => { if (!importPending.current) picker.current?.click(); }}>{importing ? <LoaderCircle size={16} aria-hidden="true" /> : <FolderInput size={16} aria-hidden="true" />}</SkillIcon>
          <SkillIcon label={t(m, "newSkill")} disabled={!!busy} onClick={event => leaveList(event.currentTarget, "new")}><Plus size={17} aria-hidden="true" /></SkillIcon>
        </div>
      </div>
      {error != null && view === "list" && <p className="ar-import-error" role="alert">{operationError(error)}</p>}
      {libraryQuery.error && readError(t(m, "skillsReadError"), libraryQuery, () => searchField.current)}
      {!skills ? (!libraryQuery.error && <p className="ar-state" role="status">{t(m, "loadingProjectSkills")}</p>) :
        <>
        <div className={cn("ar-list-head", projectName && "ar-matrix-head")} aria-hidden="true">
          <span>Skill</span>{projectName && roleList.map(item => <span key={item.id}>{item.name}</span>)}
        </div>
        <div className="ar-explorer-list" ref={list} role="list" aria-label="Skills">
          {visible.map(skill => {
            const assignment = projectSkillsById.get(skill.id);
            const origin = metadata(skill);
            const label = t(m, "readSkill", { name: skill.name, source: skill.available ? origin : `${origin} · ${t(m, "unavailable")}` });
            return <div className={cn("ar-directory-heading", projectName && "ar-matrix-row")} role="listitem" key={skill.id}>
              <button type="button" className="ar-directory-name" data-action-hint={skill.description} aria-label={label} aria-description={skill.description || undefined}
                aria-disabled={!!busy} onClick={event => { if (!pending.current) { setOpened(skill); setCurrentPath("SKILL.md"); leaveList(event.currentTarget, "file"); } }}>
                <FileText size={15} aria-hidden="true" />
                <span><strong>{skill.name}</strong><small>{origin}{!skill.available && <> · <b>{t(m, "unavailable")}</b></>}</small></span>
                {Object.keys(drafts).some(key => key.startsWith(`${skill.id}\u0000`)) && <i className="ar-draft-dot" aria-label={t(m, "unsavedDrafts")} />}
              </button>
              {assignment && projectResources && projectName ? roleList.map(entry => <SkillRoleAssignment key={entry.id} skill={assignment}
                role={entry.id} library={projectResources} projectName={projectName} />) :
                <span className="ar-row-access">{t(m, skill.ownership === "managed" ? "editable" : "readOnly")}</span>}
            </div>;
          })}
          {!visible.length && !libraryQuery.error && <div className="ar-list-empty">
            {(skills.length > 0 || search || source || scope) ? <><Search size={22} aria-hidden="true" /><strong>{t(m, "noMatchingSkills")}</strong>
              <SkillIcon label={t(m, "clearSkillFilters")} onClick={() => { setSearch(""); setSource(""); setScope(""); resetListScroll(); searchField.current?.focus(); }}><FilterX size={16} aria-hidden="true" /></SkillIcon></>
              : <><Folder size={22} aria-hidden="true" /><strong>{t(m, "noProjectSkillsYet")}</strong><p>{t(m, "emptySkillLibraryHint")}</p></>}
          </div>}
        </div></>}
    </div>
    {view === "loading" && <div className="ar-loading-view"><GlobalSkillLoading mode="settings" onCancel={backToList}
      onSaved={async result => { await refresh(); backToList(); showToast(t(m, "loadingSaved", { count: result.addedCount })); }} /></div>}
    {view === "new" && <>
      <header className="ar-view-header">{backIcon()}<h3>{t(m, "newSkill")}</h3></header>
      <form className="ar-add-form" onSubmit={createSkill} onKeyDown={event => {
        if (event.key === "Enter" && isComposingKey(event.nativeEvent)) event.preventDefault();
      }}>
        <p>{t(m, "newSkillScope")}</p>
        <label>{t(m, "name")}<input autoFocus aria-label={t(m, "skillName")} value={name}
          readOnly={busy === "create"} onChange={event => setName(event.target.value)} placeholder={t(m, "eGApiConventions")} required /></label>
        <label>{t(m, "description")}<input aria-label={t(m, "skillDescription")} value={description}
          readOnly={busy === "create"} onChange={event => setDescription(event.target.value)} placeholder={t(m, "describeWhenToUseThisSkill")} required /></label>
        {error != null && <p className="ar-import-error" role="alert">{operationError(error)}</p>}
        <footer><Button type="submit" variant="primary" size="small" aria-disabled={!!busy}>{t(m, busy === "create" ? "saving" : "create")}</Button></footer>
      </form>
    </>}
    {selected && <div className="ar-reader" ref={reader}>
      <header className="ar-view-header">{backIcon(back)}
        <div className="ar-reader-identity"><h3>{selected.name}</h3>
          <p>{metadata(selected)} · {t(m, !selected.available ? "unavailable" : managed ? "editable" : "readOnly")}</p>
        </div>
        <SkillIcon label={t(m, "sourceAndPath")} aria-expanded={showInfo} onClick={() => setShowInfo(current => !current)}><Info size={16} aria-hidden="true" /></SkillIcon>
      </header>
      {showInfo && <div className="ar-origin"><strong>{selected.sources.map(sourceName).join(" + ")}</strong><p>{selected.directory}</p><p>{selected.description}</p></div>}
      {!selected.available ? <p className="ar-state" role="status">{t(m, "thisSkillIsUnavailable")}</p> : <>
        {managed && <p className="ar-reader-impact">{t(m, "sharedFileImpact")}</p>}
        {error != null && <div className="ar-editor-error" role="alert">{operationError(error)}
          <SkillIcon label={t(m, "dismissError")} onClick={() => setError(null)}><X size={14} aria-hidden="true" /></SkillIcon></div>}
        <div className="ar-reading-grid">
          <aside className="ar-reader-tree" aria-busy={busy === "create" || busy === "delete"}>
            <div className="ar-tree-root">
              <strong>{t(m, "files")}</strong>
              {managed && detail.data && !detail.error && <>
                <SkillIcon label={t(m, "newInSkill", { name: selected.name })} aria-disabled={!!busy} onClick={event => beginCreateFile("", event.currentTarget)}><Plus size={15} aria-hidden="true" /></SkillIcon>
                <SkillActions busy={!!busy} label={t(m, "skillActionsFor", { name: selected.name })} onDelete={openMenu} target={{
                  kind: "skill", skillId: selected.id, name: selected.name, version: detail.data.contentVersion ?? selected.contentVersion ?? "",
                  roles: [], sourceDirectory: selected.sourceDirectory,
                }} />
              </>}
            </div>
            {managed && creating === "" && <InlineCreate folder="" onCancel={cancelCreateFile} onCreate={(name, form) => createFile(selected.id, "", name, form)} />}
            {detail.error && readError(t(m, "skillTreeReadError"), detail)}
            {detail.data ?
              <FileTree busy={!!busy} nodes={detail.data.tree.children ?? []} current={currentPath} skillId={selected.id} drafts={childDrafts(drafts, selected.id)}
                expansion={[expansions[selected.id] ?? emptyExpansion, update => setExpansions(current => ({ ...current, [selected.id]: update(current[selected.id] ?? emptyExpansion) }))]}
                onSelect={path => setFile(selected.id, path, document.activeElement)} onCreate={managed && !detail.error ? beginCreateFile : undefined}
                createFolder={creating} renderCreate={folder => <InlineCreate folder={folder} onCancel={cancelCreateFile} onCreate={(name, form) => createFile(selected.id, folder, name, form)} />}
                onMenu={managed && !detail.error ? (target, trigger) => openMenu(target.kind === "skill" ? target : { ...target, skillName: selected.name }, trigger) : undefined} />
              : !detail.error && <p className="ar-state" role="status">{t(m, "loading")}</p>}
          </aside>
          <section className="ar-file-editor" aria-label={t(m, "readingArea")}>
            <header className="ar-file-toolbar"><span className="ar-file-path" data-action-hint={currentPath}>{currentPath}{dirty && <i aria-label={t(m, "unsavedChanges")} />}</span>
              {managed && file.data && !file.error && !file.data.binary && <div>
                <SkillIcon ref={edit} label={t(m, editing ? "preview" : "edit")} aria-disabled={!!busy} onClick={event => {
                  if (!pending.current) { editorOrigin.current = event.currentTarget; setEditing(current => !current); }
                }}>{editing ? <Eye size={16} aria-hidden="true" /> : <Pencil size={16} aria-hidden="true" />}</SkillIcon>
                {editing && <SkillIcon label={t(m, busy === "save" ? "saving" : "save")} aria-disabled={!dirty || !!busy} onClick={event => void save(event.currentTarget)}>
                  {busy === "save" ? <LoaderCircle size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
                </SkillIcon>}
              </div>}
            </header>
            {file.error && readError(t(m, "fileReadError"), file, () => edit.current)}
            {file.data ? (editing && managed && !file.data.binary
              ? <textarea ref={editorRef} key={draftKey(selected.id, currentPath)} className="ar-body-input" spellCheck={false}
                  aria-label={t(m, "fileContent", { role: selected.name, name: currentPath })} value={value}
                  onChange={event => setDraft(selected.id, currentPath, event.target.value)} />
              : <SkillContent path={currentPath} file={{ ...file.data, content: value }} />)
              : !file.error && <p className="ar-state" role="status">{t(m, "loadingFile")}</p>}
          </section>
        </div>
      </>}
    </div>}
    {importError != null && <p className="ar-import-error" role="alert">{operationError(importError)}</p>}
    <DeleteConfirmation busy={busy === "delete"} impact={currentProjectId && deleting?.kind === "skill" ? (impact.isFetching || impact.isError || !impact.data ? null : impact.data.roles.filter(role => role.skillIds.includes(deleting.skillId)).map(role => role.role)) : undefined}
      target={deleting} onClose={() => { if (!pending.current) closeDelete(); }} onConfirm={confirmDelete} restoreFocus={restoreFocus} />
  </div>;
}

function childDrafts(drafts: Drafts, skillId: string) {
  return Object.fromEntries(Object.entries(drafts)
    .filter(([key]) => key.startsWith(`${skillId}\u0000`))
    .map(([key, value]) => [key.slice(key.indexOf("\u0000") + 1), value]));
}

function DeleteConfirmation({ target, impact, busy, onClose, onConfirm, restoreFocus }: {
  busy: boolean;
  impact?: Role[] | null;
  target: DeleteTarget | null;
  onClose(): void;
  onConfirm(): void;
  restoreFocus(): void;
}) {
  const { t, locale } = useI18n();
  if (!target) return null;
  const isSkill = target.kind === "skill";
  const name = isSkill ? target.name : target.path.split("/").at(-1)!;
  const action = isSkill ? t(m, "deleteSkill") : target.kind === "folder" ? t(m, "deleteDirectory") : t(m, "deleteFile");
  const title = t(m, "confirm", { action, name });
  return <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="ar-delete-overlay" />
      <Dialog.Content className="ar-delete-dialog" onEscapeKeyDown={(event) => { event.preventDefault(); onClose(); }} onCloseAutoFocus={(event) => {
        event.preventDefault(); restoreFocus();
      }}>
        <DialogHeader title={<Dialog.Title data-action-hint={title}>{title}</Dialog.Title>}>
          <Dialog.Close asChild><DialogCloseButton label={t(m, "close")} disabled={busy} /></Dialog.Close>
        </DialogHeader>
        <Dialog.Description asChild>
          <div className="ar-delete-description">
            {isSkill ? <>
              <p className="ar-delete-path">{name}</p>
              <p>{t(m, "thisWillPermanentlyDeleteThisSkillAndAllIt")}</p>
              {impact === null ? <p>{t(m, "impactUnknown")}</p> : impact && <p>{t(m, "unassign", { roles: roleNames(impact, t(m, "noneSelected"), locale) })}</p>}
              {target.sourceDirectory && <p className="ar-delete-source">{t(m, "theImportedSourceDirectoryWillBeKept")}</p>}
            </> : <>
              <p className="ar-delete-path">{target.skillName}/{target.path}</p>
              <p>{target.kind === "folder" ? t(m, "thisWillPermanentlyDeleteThisDirectoryAndA") : t(m, "thisWillPermanentlyDeleteThisFileFromThePr")}</p>
            </>}
            <p>{t(m, "thisCannotBeRestoredFromTheWorkbench")}</p>
            {target.dirty && <p>{t(m, "containsUnsavedChanges")}</p>}
          </div>
        </Dialog.Description>
        <footer className="decision-actions">
          <Button autoFocus data-dialog-dismiss type="button" variant="outline" size="small" disabled={busy} onClick={onClose}>{t(m, "cancel")}</Button>
          <Button type="button" variant="primary" size="small" data-danger="true"
            aria-disabled={busy} onClick={onConfirm}>{busy ? t(m, "deleting") : action}</Button>
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

type TaskLeadSettings = Omit<MainSettings, "effectiveThinkingLevel"> & { effectiveThinkingLevel: ThinkingLevel | null };

function TaskLeadThinking({ enabled }: { enabled: boolean }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: ["tasklead-settings"],
    queryFn: ({ signal }) => api<TaskLeadSettings>("/api/tasklead/settings", undefined, { signal }),
    enabled, retry: false, refetchOnWindowFocus: true,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const savingRef = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const labels: Record<ThinkingLevel, string> = {
    off: t(uiMessages, "uiOff"), minimal: t(uiMessages, "uiMinimal"), low: t(uiMessages, "uiLow"),
    medium: t(uiMessages, "uiMedium"), high: t(uiMessages, "uiHigh"),
    xhigh: t(uiMessages, "uiExtraHigh"), max: t(uiMessages, "uiMaximum"),
  };
  const data = settings.data;
  const choose = async (level: ThinkingLevel) => {
    if (!data || savingRef.current || level === data.thinkingLevel) return;
    savingRef.current = true;
    setSaving(true); setError(null);
    try {
      const result = await api<TaskLeadSettings>("/api/tasklead/settings", { thinkingLevel: level }, { method: "PUT" });
      await client.cancelQueries({ queryKey: ["tasklead-settings"] });
      client.setQueryData(["tasklead-settings"], result);
    } catch (failure) { setError(failure); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const effective = data?.effectiveThinkingLevel;
  return <div className="ar-thinking" data-role="tasklead-thinking-setting">
    <DropdownMenu.Root open={menuOpen} onOpenChange={open => { if (!open || !savingRef.current) setMenuOpen(open); }}>
      <DropdownMenu.Trigger asChild>
        <button ref={trigger} type="button" className="ar-thinking-trigger" data-action="open-thinking"
          aria-labelledby="tasklead-thinking-label tasklead-thinking-value" aria-describedby="tasklead-thinking-scope"
          disabled={!data || data.availableThinkingLevels.length < 2} aria-disabled={saving || undefined} aria-busy={saving}>
          <BarChart3 size={14} aria-hidden="true" /><span id="tasklead-thinking-value">{data ? effective == null ? t(m, "thinkingUnavailable") : labels[effective] : t(m, "loading")}</span>
          {saving ? <LoaderCircle size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="ar-thinking-menu" data-role="thinking-menu" align="start" sideOffset={5} collisionPadding={8}
          onPointerMoveCapture={event => { if (event.pointerType === "mouse") event.currentTarget.dataset.inputMode = "pointer"; }}
          onKeyDownCapture={event => { event.currentTarget.dataset.inputMode = "keyboard"; }}
          onCloseAutoFocus={event => {
            const active = document.activeElement;
            const parent = trigger.current?.closest('[role="dialog"]');
            if (active === document.body || active === parent || active?.closest('[role="menu"]')) return;
            event.preventDefault();
          }}>
          <DropdownMenu.Label>{t(m, "thinkingLevel")}</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={effective ?? ""} onValueChange={(value) => void choose(value as ThinkingLevel)}>
            {data?.availableThinkingLevels.map((level) => <DropdownMenu.RadioItem key={level} value={level} data-level={level}>
              {labels[level]}<DropdownMenu.ItemIndicator><Check size={13} /></DropdownMenu.ItemIndicator>
            </DropdownMenu.RadioItem>)}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
    {settings.error && <p role="alert" className="ar-thinking-error">{t(m, "thinkingReadError", { error: presentError(getLocale(), settings.error) })} <SkillIcon label={t(m, settings.isFetching ? "loading" : "retry")} aria-disabled={settings.isFetching} onClick={async event => {
      if (settings.isFetching) return;
      const origin = event.currentTarget;
      await settings.refetch({ cancelRefetch: false });
      requestAnimationFrame(() => { if (!origin.isConnected) focusAfterCommit(trigger.current, origin); });
    }}>{settings.isFetching ? <LoaderCircle size={14} aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}</SkillIcon></p>}
    {error != null && <p role="alert" className="ar-thinking-error">{t(m, "thinkingSaveError", { error: presentError(getLocale(), error) })}</p>}
    {data && effective == null && <p role="status">{t(m, "thinkingNoModel", { saved: labels[data.thinkingLevel] })}</p>}
    {data && effective != null && effective !== data.thinkingLevel && <p role="status">{t(m, "thinkingLimited", { saved: labels[data.thinkingLevel], effective: labels[effective] })}</p>}
  </div>;
}

type InstructionDraft = { content: string; version: string };

function restoreAgentAction(event: Event, opener: HTMLButtonElement | null, fallback?: HTMLButtonElement | null) {
  event.preventDefault();
  const target = opener?.isConnected && opener.getClientRects().length ? opener : fallback;
  if (!target?.getClientRects().length) return;
  if (document.activeElement === target.closest('[role="dialog"]')) target.focus({ preventScroll: true });
  else restoreDialogFocus(target);
  if (document.activeElement === target) target.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function AgentSettings({ enabled, projectName }: { enabled: boolean; projectName: string }) {
  const { t, locale } = useI18n();
  const library = useAgentResources(enabled), client = useQueryClient();
  const mcpGrants = useMcpGrants(enabled);
  const [selection, setSelection] = useState<{ role: Role; opener: HTMLButtonElement; openerSkillId?: string } | null>(null);
  const [instruction, setInstruction] = useState<{ role: Role; opener: HTMLButtonElement } | null>(null);
  const [projectOpener, setProjectOpener] = useState<HTMLButtonElement | null>(null);
  const chooseSkillsButtons = useRef<Partial<Record<Role, HTMLButtonElement | null>>>({});
  const returnedToItem = useRef<{ opener: HTMLButtonElement; fallback: HTMLButtonElement } | null>(null);
  const restoreResourceAction = (event: Event, opener: HTMLButtonElement | null, fallback: HTMLButtonElement | null) => {
    restoreAgentAction(event, opener, fallback);
    returnedToItem.current = opener && fallback && opener !== fallback && opener === document.activeElement
      ? { opener, fallback } : null;
  };
  const [expanded, setExpanded] = useState<Partial<Record<Role, boolean>>>({});
  const revealToggle = useRef<HTMLButtonElement | null>(null);
  const [instructionDrafts, setInstructionDrafts] = useState<Partial<Record<Role, InstructionDraft>>>({});
  const showToast = useToast();
  useEffect(() => {
    if (!enabled) { returnedToItem.current = null; return; }
    const forget = (event: FocusEvent) => {
      if (event.target !== returnedToItem.current?.opener) returnedToItem.current = null;
    };
    document.addEventListener("focusin", forget);
    return () => document.removeEventListener("focusin", forget);
  }, [enabled]);
  useLayoutEffect(() => {
    const previous = returnedToItem.current;
    // A confirmed selection or updated grant can remove an item after focus has returned.
    if (!enabled || !previous || previous.opener.isConnected) return;
    returnedToItem.current = null;
    const { opener, fallback } = previous;
    focusAfterCommit(fallback, opener);
    if (document.activeElement === fallback) fallback.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [enabled, library.data, mcpGrants.data, expanded]);
  useLayoutEffect(() => {
    const target = revealToggle.current;
    revealToggle.current = null;
    if (target && document.activeElement === target) target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [expanded]);
  const readFailure = library.error && <div className="ar-state error" role="alert">{t(m, "agentReadError")}{presentError(getLocale(), library.error)}
    <SkillIcon label={t(m, library.isFetching ? "loading" : "retry")} aria-disabled={library.isFetching} onClick={async event => {
      if (library.isFetching) return;
      const trigger = event.currentTarget;
      await library.refetch({ cancelRefetch: false });
      requestAnimationFrame(() => { if (!trigger.isConnected) focusAfterCommit(chooseSkillsButtons.current.main ?? null, trigger); });
    }}>{library.isFetching ? <LoaderCircle size={14} aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}</SkillIcon>
  </div>;
  if (!library.data) return readFailure || <p className="ar-state" role="status">{t(m, "loadingAgentResources")}</p>;
  const roles = library.data.roles;
  const role = (id: Role) => roles.find((value) => value.role === id)!;
  const skills = new Map(library.data.skills.map(skill => [skill.id, skill]));
  const fields = { skills: "Skills", mcp: "MCP", instructions: t(m, "roleInstructions"), thinking: t(m, "thinkingLevel") };
  const localLabel = (field: keyof typeof fields, id?: string) => <span className="ar-team-local-label" id={id}>{fields[field]}</span>;
  return <div className="ar-agent-page">
    <header className="ar-page-header">
      <div className="ar-page-toolbar">
        <h3>Agent</h3>
        <Button size="small" className="ar-project-instructions-action" aria-label={t(m, "viewProjectInstructions")} aria-haspopup="dialog"
          onClick={(event) => setProjectOpener(event.currentTarget)}>{t(m, "projectInstructions")}</Button>
      </div>
      <p className="ar-page-scope">{t(m, "agentScope")}</p>
    </header>
    {!!library.data.migrationWarnings?.length && <div className="ar-migration-warnings" tabIndex={0}>
      {library.data.migrationWarnings.map((warning) => <p role="alert" key={warning}>{migrationWarning(warning, t)}</p>)}
    </div>}
    {readFailure}
    <div className="ar-team-scroll">
      <div className="ar-team-columns">
        <div className="ar-team-row-labels" aria-hidden="true">
          <div className="ar-team-header" />
          {Object.values(fields).map(label => <div key={label} className="ar-team-row-label">{label}</div>)}
        </div>
        {roleList.map(({ id, name }) => {
          const skillIds = role(id).skillIds;
          const open = !!expanded[id], remaining = skillIds.length - 3;
          const skillsLabel = t(m, "chooseSkills", { name });
          const editLabel = t(m, "editRole", { name });
          const listId = `ar-skills-${id}`;
          return <section className="ar-team-role" key={id} aria-labelledby={`ar-role-${id}`}>
            <header className="ar-team-header"><Avatar seed={name} small /><h3 id={`ar-role-${id}`}>{name}</h3></header>
            <div className="ar-team-field" data-field="skills">
              {localLabel("skills")}
              <div className="ar-team-value">
                <div className="ar-group-heading">
                  {skillIds.length ? <strong>{t(m, "selectedCount", { count: skillIds.length.toLocaleString(locale) })}</strong>
                    : <span>{t(m, "noAdditionalSkillsSelected")}</span>}
                  <SkillIcon label={skillsLabel} data-action-hint={skillsLabel} data-tip={undefined} data-hover-tip={undefined} aria-haspopup="dialog"
                    ref={button => { chooseSkillsButtons.current[id] = button; }}
                    onClick={event => setSelection({ role: id, opener: event.currentTarget })}>
                    <SlidersHorizontal size={16} aria-hidden="true" />
                  </SkillIcon>
                </div>
                {!!skillIds.length && <ul id={listId} className="ar-role-skills" role="list">
                  {(open ? skillIds : skillIds.slice(0, 3)).map(skillId => {
                    const skill = skills.get(skillId);
                    const label = skill?.name ?? skillId;
                    return <li key={skillId}>
                      <Button className="ar-overview-item" data-action-hint={label} aria-haspopup="dialog"
                        onClick={event => setSelection({ role: id, opener: event.currentTarget, openerSkillId: skillId })}>
                        <span className="ar-overview-name">{label}</span>{!skill?.available && <small>{t(m, "unavailable")}</small>}
                      </Button>
                    </li>;
                  })}
                </ul>}
                {remaining > 0 && <Button size="small" className="ar-skill-toggle" aria-expanded={open} aria-controls={listId}
                  onClick={event => {
                    revealToggle.current = event.currentTarget;
                    setExpanded(current => ({ ...current, [id]: !current[id] }));
                  }}>
                  {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                  {t(m, open ? "collapseSkills" : "expandSkills", { count: remaining.toLocaleString(locale) })}
                </Button>}
              </div>
            </div>
            <div className="ar-team-field" data-field="mcp">
              {localLabel("mcp")}
              <McpRoleSetting role={id} catalog={mcpGrants} restoreFocus={restoreResourceAction} />
            </div>
            <div className="ar-team-field" data-field="instructions">
              {localLabel("instructions")}
              <div className="ar-group-heading">
                <span>AGENTS.md</span>
                <SkillIcon label={editLabel} data-action-hint={editLabel} data-tip={undefined} data-hover-tip={undefined} aria-haspopup="dialog"
                  onClick={event => setInstruction({ role: id, opener: event.currentTarget })}>
                  <Pencil size={16} aria-hidden="true" />
                </SkillIcon>
              </div>
            </div>
            <div className="ar-team-field" data-field="thinking">
              {localLabel("thinking", id === "taskLead" ? "tasklead-thinking-label" : undefined)}
              {id === "taskLead" ? <TaskLeadThinking enabled={enabled} />
                : <p className="ar-thinking-static">{t(m, id === "main" ? "mainThinking" : "workerThinking")}</p>}
            </div>
          </section>;
        })}
      </div>
      <div className="ar-team-notes">
        <Info size={16} aria-hidden="true" />
        <div><p id="tasklead-thinking-scope">{t(m, "thinkingScope")}</p><p>{t(m, "workerDefaults")}</p></div>
      </div>
    </div>
    {selection && <SkillSelection projectName={projectName} role={selection.role} openerSkillId={selection.openerSkillId} roles={roles} library={library.data}
      onClose={() => setSelection(null)}
      onCloseAutoFocus={(event, openerDeselected) => {
        restoreResourceAction(event, openerDeselected ? null : selection.opener, chooseSkillsButtons.current[selection.role] ?? null);
      }} />}
    {instruction && <InstructionEditor role={instruction.role} config={role(instruction.role)} draft={instructionDrafts[instruction.role]}
      setDraft={draft => setInstructionDrafts(current => ({ ...current, [instruction.role]: draft }))}
      onClose={saved => {
        setInstruction(null);
        if (saved) showToast(t(m, "roleSaved", { name: roleList.find(item => item.id === instruction.role)!.name }));
      }}
      onCloseAutoFocus={(event) => restoreAgentAction(event, instruction.opener)}
      onSaved={async (saved) => {
        await client.cancelQueries({ queryKey: ["agent-resources"], exact: true });
        client.setQueryData<AgentResourcesView>(["agent-resources"], current => current && ({ ...current,
          roles: current.roles.map(item => item.role === saved.role ? { ...item, instruction: saved.instruction, instructionVersion: saved.instructionVersion } : item),
        }));
        void client.invalidateQueries({ queryKey: ["agent-resources"] });
      }} />}
    {projectOpener && <ProjectInstructions onClose={() => setProjectOpener(null)}
      onCloseAutoFocus={(event) => restoreAgentAction(event, projectOpener)} />}
  </div>;
}

function SkillSelection({ projectName, role, openerSkillId, roles, library, onClose, onCloseAutoFocus }: {
  projectName: string;
  role: Role;
  openerSkillId?: string;
  roles: RoleResourcesView[];
  library: AgentResourcesView;
  onClose(): void;
  onCloseAutoFocus(event: Event, openerDeselected: boolean): void;
}) {
  const { t, locale } = useI18n();
  const current = roles.find((value) => value.role === role)!;
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const previewOpener = useRef<HTMLButtonElement | null>(null);
  const backButton = useRef<HTMLButtonElement | null>(null);
  const previewSearch = useRef<HTMLInputElement>(null);
  const previewReader = useRef<HTMLElement>(null);
  const previewExit = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (preview) focusAfterCommit(backButton.current, previewOpener.current);
    else if (previewExit.current) {
      const opener = previewOpener.current;
      focusAfterCommit(opener?.isConnected ? opener : previewSearch.current, previewExit.current);
      previewExit.current = null;
    }
  }, [preview]);
  const openPreview = (id: string, opener: HTMLButtonElement) => {
    previewOpener.current = opener;
    setPreview(id);
    if (id === preview) focusAfterCommit(backButton.current, opener);
  };
  const closePreview = () => {
    const active = document.activeElement;
    previewExit.current = previewReader.current?.contains(active) ? active : previewReader.current;
    setPreview(null);
  };
  const selected = new Set(current.skillIds);
  const isSelected = (id: string) => selected.has(id);
  const selectedCount = library.skills.filter((skill) => isSelected(skill.id)).length;
  const filtered = library.skills.filter((skill) =>
    (skill.name + " " + skill.description).toLowerCase().includes(search.toLowerCase()));
  return <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="ar-delete-overlay" />
      <Dialog.Content className="ar-selection-dialog" aria-label={`${roleList.find((item) => item.id === role)!.name} Skills`}
        onEscapeKeyDown={(event) => {
          if (preview && window.matchMedia("(max-width: 700px)").matches) { event.preventDefault(); closePreview(); }
        }}
        onCloseAutoFocus={(event) => onCloseAutoFocus(event, openerSkillId !== undefined && !isSelected(openerSkillId))}>
        <DialogHeader title={<Dialog.Title>{roleList.find((item) => item.id === role)!.name} · Skills</Dialog.Title>}>
          <Dialog.Close asChild><DialogCloseButton label={t(m, "close")} /></Dialog.Close>
        </DialogHeader>
        <Dialog.Description>{t(m, "selectAWholeProjectSkillDeselectingDoesNot")}</Dialog.Description>
        <div className={cn("ar-selection-main", preview && "is-reading")}>
        <div className="ar-selection-picker">
        <div className="ar-selection-search"><SkillsSearch inputRef={previewSearch} label={t(m, "searchAvailableSkills")} placeholder={t(m, "searchSkills")} value={search} onChange={setSearch} /></div>
        <div className="ar-selection-list">
          {filtered.map((skill) => <div key={skill.id}>
            <SkillRoleAssignment skill={skill} role={role} library={library} projectName={projectName} />
            <button type="button" className="ar-selection-copy" aria-current={preview === skill.id} aria-label={t(m, "previewSkill", { name: skill.name })}
              aria-describedby={`ar-selection-meta-${skill.id}`} onClick={(event) => openPreview(skill.id, event.currentTarget)}>
              <span><strong>{skill.name}</strong><span id={`ar-selection-meta-${skill.id}`}><small>{skill.sources.map(sourceName).join(" + ")} · {skill.scope === "global" ? t(m, "globalScope") : t(m, "projectScope")} {skill.available ? "" : t(m, "unavailable")}</small><small>{skill.directory}</small></span></span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>)}
          {!filtered.length && <p className="ar-selection-empty">
            {library.skills.length ? t(m, "noMatchingSkills") : t(m, "noProjectSkillsYetCreateOneOrImportADirect2")}
          </p>}
        </div>
        </div>
        <section ref={previewReader} className="ar-selection-reader" aria-label={t(m, "readingArea")}>
          {preview ? <SkillPreview key={preview} skillId={preview} onClose={closePreview} backButton={backButton} /> : <p className="ar-state">{t(m, "chooseSkillToRead")}</p>}
        </section>
        </div>
        <footer className={cn(preview && "ar-reading-footer")}><span>{t(m, "selectedCount", { count: selectedCount.toLocaleString(locale) })}</span>
          <Button data-dialog-dismiss type="button" variant="primary" size="small" onClick={onClose}>{t(m, "done")}</Button>
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function SkillPreview({ skillId, onClose, backButton }: { skillId: string; onClose(): void; backButton: React.RefObject<HTMLButtonElement | null> }) {
  const { t } = useI18n();
  const detail = useProjectSkill(skillId);
  const [path, setPath] = useState("SKILL.md");
  const file = useSkillFile(skillId, path);
  const error = detail.error ?? file.error;
  const title = error ? t(m, "thisSkillIsUnavailable") : detail.data?.name ?? t(m, "skillPreview");
  return <div className="ar-preview">
    <header className="ar-preview-header">
      <SkillIcon ref={backButton} label={t(m, "backToSelection")} data-preview-dismiss onClick={onClose}><ArrowLeft size={14} aria-hidden="true" /></SkillIcon>
      <strong data-action-hint={title}>{title}</strong>
    </header>
    {error ? (
      <div className="ar-state error" role="alert">
        {t(m, "thisProjectSkillWasDeletedOrCannotBeReadRe")}
        <p>{presentError(getLocale(), error)}</p>
      </div>
    ) : (
      <div>
        <aside>{detail.data && <FileTree nodes={detail.data.tree.children ?? []} current={path}
          skillId={skillId} drafts={{}} onSelect={setPath} />}</aside>
        <section>
          <strong className="ar-file-path">{path}</strong>
          {file.data ? <SkillContent path={path} file={file.data} />
            : <p className="ar-state" role="status">{t(m, "loading")}</p>}
        </section>
      </div>
    )}
  </div>;
}

function InstructionEditor({ role, config, draft, setDraft, onClose, onCloseAutoFocus, onSaved }: {
  role: Role;
  config: RoleResourcesView;
  draft?: InstructionDraft;
  setDraft(draft: InstructionDraft | undefined): void;
  onClose(saved: boolean): void;
  onCloseAutoFocus(event: Event): void;
  onSaved(saved: RoleResourcesView): Promise<void>;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const confirmedVersion = useRef<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const pending = useRef(false);
  const newerDraft = useRef(draft);
  const edit = useRef<HTMLButtonElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const value = draft?.content ?? config.instruction;
  const dirty = value !== config.instruction;
  const save = async (trigger: HTMLButtonElement) => {
    if (pending.current || !draft || !dirty) return;
    pending.current = true;
    newerDraft.current = draft;
    confirmedVersion.current = null;
    setSaving(true); setError(null);
    try {
      const result = await api<RoleResourcesView>(`/api/agent-resources/roles/${role}/instructions`, {
        content: draft.content, expectedVersion: draft.version,
      });
      await onSaved(result);
      if (newerDraft.current?.content === draft.content) {
        confirmedVersion.current = result.instructionVersion;
        setDraft(undefined);
        const active = document.activeElement;
        focusAfterCommit(edit.current, active === textarea.current ? active : trigger);
        setEditing(false);
      } else if (newerDraft.current) setDraft({ ...newerDraft.current, version: result.instructionVersion });
    } catch (failure) {
      setError(failure);
      if (!(failure instanceof ApiError) || failure.status === 409 || failure.status >= 500)
        await client.invalidateQueries({ queryKey: ["agent-resources"] });
    } finally { pending.current = false; setSaving(false); }
  };
  return <Dialog.Root open onOpenChange={(open) => {
    if (!open && !pending.current) onClose(!dirty && confirmedVersion.current === config.instructionVersion);
  }}>
    <Dialog.Portal>
      <Dialog.Overlay className="ar-delete-overlay" />
      <Dialog.Content className="ar-instruction-dialog" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader title={<Dialog.Title>{t(m, "roleTitle", { name: roleList.find((item) => item.id === role)!.name })}</Dialog.Title>}>
          <Dialog.Close asChild><DialogCloseButton data-dialog-dismiss disabled={saving} label={t(m, "close")} /></Dialog.Close>
        </DialogHeader>
        <Dialog.Description>{t(m, "theseSupplementaryInstructionsApplyToEvery")}</Dialog.Description>
        <div className="ar-file-toolbar">
          <span className="ar-file-path">AGENTS.md{dirty && <i aria-label={t(m, "unsavedChanges") } />}</span>
          <div>
            <SkillIcon ref={edit} label={t(m, editing ? "preview" : "edit")} aria-disabled={saving} onClick={() => { if (!pending.current) setEditing(!editing); }}>
              {editing ? <Eye size={16} aria-hidden="true" /> : <Pencil size={16} aria-hidden="true" />}
            </SkillIcon>
            {editing && <SkillIcon label={t(m, saving ? "saving" : "save")} aria-disabled={!dirty || saving} onClick={event => void save(event.currentTarget)}>
              {saving ? <LoaderCircle size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
            </SkillIcon>}
          </div>
        </div>
        {error != null && error !== "" && <p className="ar-import-error" role="alert">{t(m, "operationError", { error: presentError(getLocale(), error) })}</p>}
        {editing ? <textarea ref={textarea} autoFocus className="ar-body-input" spellCheck={false}
          aria-label={t(m, "roleInstructionsFor", { name: roleList.find((item) => item.id === role)!.name })}
          value={value} onChange={event => {
            const next = { content: event.target.value, version: draft?.version ?? config.instructionVersion };
            confirmedVersion.current = null;
            newerDraft.current = next; setDraft(next);
          }} />
          : <div className="ar-markdown">
            {value.trim() ? <ReactMarkdown components={markdownHintComponents}>{value}</ReactMarkdown> : <p>{t(m, "noSupplementaryRoleInstructions")}</p>}
          </div>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function ProjectInstructions({ onClose, onCloseAutoFocus }: {
  onClose(): void;
  onCloseAutoFocus(event: Event): void;
}) {
  const { t } = useI18n();
  const library = useAgentResources(true);
  const project = library.data?.projectInstructions;
  return <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="ar-delete-overlay" />
      <Dialog.Content className="ar-instruction-dialog ar-project-instruction-dialog" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader title={<Dialog.Title>{t(m, "projectInstructions2")}</Dialog.Title>}>
          <Dialog.Close asChild><DialogCloseButton data-dialog-dismiss label={t(m, "close")} /></Dialog.Close>
        </DialogHeader>
        <Dialog.Description>
          {project?.path ? t(m, "fromAgentsMdOrClaudeMdInTheCurrentProjectR") : t(m, "theCurrentProjectHasNoSharedInstructionsFi")}
        </Dialog.Description>
        <div className="ar-markdown">
          {project?.content.trim()
            ? <ReactMarkdown components={markdownHintComponents}>{project.content}</ReactMarkdown>
            : <p>{t(m, "noProjectInstructionsFound")}</p>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export { SkillsSettings, AgentSettings };
