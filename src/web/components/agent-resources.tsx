import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import ReactMarkdown from "react-markdown";
import {
  ArrowLeft, BarChart3, Check, ChevronDown, ChevronRight, FileText, FilterX, Folder, FolderInput,
  Eye, Info, Layers, MoreHorizontal, Pencil, Plus, RefreshCw, Save, Search, Trash2, X,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, serviceApi, ApiError, useAgentResources, useProjectSkill, useSkillFile } from "../api";
import { Avatar, Button, DialogCloseButton, DialogHeader, Select, cn } from "./ui";
import type { MainSettings, Role, ThinkingLevel } from "../../shared/contracts";
import type {
  AgentResourcesView, GlobalSkillDetail, GlobalSkillSummary,
  ResourceFileNode, RoleResourcesView, SkillFileView,
} from "../../shared/agent-resources";
import { useI18n } from "../i18n";
import { currentProjectId } from "../project-context";
import { agentResourcesMessages as m } from "../i18n/agent-resources.messages";
import { chatUiMessages as uiMessages } from "../i18n/chat-ui.messages";
import { getLocale } from "../i18n";
import { presentError } from "../presentation";
import { SkillRoleAssignment } from "./skill-role-assignment";
import { GlobalSkillLoading } from "./global-skill-loading";
import { SkillIcon, SkillsSearch } from "./skills-settings-controls";
import "./agent-resources.css";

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
type Notice = { key: "saved" | "created" | "skillAdded" | "imported" | "deleted" | "roleSaved"; name: string } | { raw: string };
const noticeText = (notice: Notice, t: ReturnType<typeof useI18n>["t"]) => "raw" in notice ? notice.raw : t(m, notice.key, { name: notice.name });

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
      <ReactMarkdown>{file.content.replace(/^---\n[\s\S]*?\n---\n?/, "")}</ReactMarkdown>
    </div>;
  return <pre className="ar-code"><code>{file.content}</code></pre>;
}

function SkillActions({ target, label, onDelete }: { target: DeleteTarget; label: string; onDelete(target: DeleteTarget, trigger: HTMLButtonElement): void }) {
  const { t } = useI18n();
  const trigger = useRef<HTMLButtonElement>(null);
  const openingDialog = useRef(false);
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <SkillIcon ref={trigger} className="ar-row-menu" data-skill-menu-trigger label={label}>
        <MoreHorizontal size={16} aria-hidden="true" />
      </SkillIcon>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content className="ar-context-menu" data-skill-menu aria-label={t(m, "skillActions")}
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

function FileTree({ nodes, current, drafts, skillId, onSelect, onMenu, onCreate, createFolder, renderCreate, expansion }: {
  nodes: ResourceFileNode[];
  current: string;
  drafts: Record<string, string>;
  skillId: string;
  onSelect(path: string): void;
  onMenu?(target: DeleteTarget, trigger: HTMLButtonElement): void;
  onCreate?(folder: string): void;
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
        <button type="button" className="ar-tree-folder" aria-expanded={expanded.has(node.path)} title={node.path}
          onClick={() => setExpanded((current) => {
            const next = new Set(current);
            if (next.has(node.path)) next.delete(node.path); else next.add(node.path);
            return next;
          })}>
          {expanded.has(node.path) ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
          <Folder size={13} /><span>{node.name}</span>
        </button>
        {onCreate && <SkillIcon label={t(m, "newIn", { name: node.path })} onClick={() => onCreate(node.path)}><Plus size={14} aria-hidden="true" /></SkillIcon>}
        {onMenu && <SkillActions target={{ kind: "folder", skillId, skillName: "", path: node.path, version: node.version, roles: [] }}
          label={t(m, "folderActions", { name: node.path })} onDelete={onMenu} />}
      </div>
      {createFolder === node.path && renderCreate?.(node.path)}
      {expanded.has(node.path) && branch(node.children ?? [])}
    </li> : <li key={node.path}>
      <div className={cn("ar-tree-file-row", current === node.path && "is-selected")}>
        <button type="button" className="ar-tree-file" aria-pressed={current === node.path}
          aria-label={t(m, "openPath", { name: node.path })} title={node.path} onClick={() => onSelect(node.path)}>
          <FileText size={13} />
          <span>{node.path === "SKILL.md" ? t(m, "mainInstructions") : node.name}</span>
          {node.path === "SKILL.md" && <small>SKILL.md</small>}
          {node.path in drafts && <i className="ar-draft-dot" aria-label={t(m, "unsaved") } />}
        </button>
        {node.path !== "SKILL.md" && onMenu && <SkillActions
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
  onCreate(name: string): Promise<void>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(""), [error, setError] = useState<unknown>(null), [saving, setSaving] = useState(false);
  return <form className="ar-inline-create" aria-label={folder ? t(m, "newInFolder", { name: folder }) : t(m, "newFile")}
    onSubmit={async (event) => {
      event.preventDefault();
      setError(""); setSaving(true);
      try { await onCreate(name.trim()); }
      catch (failure) { setError(failure); }
      finally { setSaving(false); }
    }}>
    <div>
      <input autoFocus aria-label={t(m, "newFileName") } placeholder={folder ? "notes.md" : "references/notes.md"}
        title={t(m, "useDirectoryFilenameToCreateSubdirectories") } value={name}
        onChange={(event) => { setName(event.target.value); setError(""); }} required />
      <SkillIcon type="submit" label={t(m, "createFile")} disabled={saving}><Check size={14} aria-hidden="true" /></SkillIcon>
      <SkillIcon label={t(m, "cancelNewFile")} disabled={saving} onClick={onCancel}><X size={14} aria-hidden="true" /></SkillIcon>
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
  const [message, setMessage] = useState<Notice | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);
  const [name, setName] = useState(""), [description, setDescription] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const menuOrigin = useRef<HTMLButtonElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const reader = useRef<HTMLDivElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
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
  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (skills ?? []).filter(skill => (!source || skill.sources.some(item => item === source)) && (!scope || skill.scope === scope) &&
      [skill.name, skill.description, skill.directory].some(text => text.toLowerCase().includes(needle)));
  }, [search, source, scope, skills]);

  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(null), 3200);
    return () => clearTimeout(timeout);
  }, [message]);
  useLayoutEffect(() => {
    if (!enabled) return;
    if (view === "file") back.current?.focus({ preventScroll: true });
    if (view !== "list" || !listReturn.current) return;
    const { opener, top } = listReturn.current;
    listReturn.current = null;
    if (list.current) list.current.scrollTop = top;
    const target = opener.isConnected && opener.getClientRects().length ? opener : searchField.current;
    target?.focus({ preventScroll: true });
    if (list.current && target === opener && list.current.contains(opener)) {
      const row = opener.getBoundingClientRect(), viewport = list.current.getBoundingClientRect();
      if (row.bottom <= viewport.top || row.top >= viewport.bottom) opener.scrollIntoView({ block: "nearest" });
    }
  }, [view, enabled]);
  const leaveList = (opener: HTMLButtonElement, next: "new" | "loading" | "file") => {
    listReturn.current = { opener, top: list.current?.scrollTop ?? 0 };
    setError(null);
    setView(next);
  };
  const backToList = () => {
    setOpened(null); setCreating(null); setShowInfo(false); setEditing(false); setError(null);
    setView("list");
  };
  const restoreFocus = () => requestAnimationFrame(() => {
    const origin = menuOrigin.current;
    menuOrigin.current = null;
    if (origin?.isConnected && origin.getClientRects().length) origin.focus({ preventScroll: true });
    else if (reader.current) (reader.current.querySelector<HTMLButtonElement>('.ar-tree-file[aria-pressed="true"]') ?? back.current)?.focus();
  });
  const resetListScroll = () => { if (list.current) list.current.scrollTop = 0; };
  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: ["global-skills"] }), client.invalidateQueries({ queryKey: ["agent-resources"] })]); };
  const rescan = async () => {
    setBusy(true); setError(null);
    try {
      await (projectName ? api : serviceApi)(projectName ? "/api/agent-resources/refresh" : "/api/skills/refresh", {});
      await refresh();
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  };
  const setFile = (skillId: string, path: string) => {
    setCurrentPath(path);
    setEditing(current => current || drafts[draftKey(skillId, path)] !== undefined);
    setCreating(null); setError(null);
  };
  const setDraft = (skillId: string, path: string, content: string) => {
    const key = draftKey(skillId, path);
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
  const save = async () => {
    if (busy || !selected || !file.data || draft === undefined) return;
    const key = draftKey(selected.id, currentPath);
    setBusy(true); setError(null);
    try {
      const saved = await serviceApi<SkillFileView>(`/api/skills/${selected.id}/file`, {
        path: currentPath, content: draft, expectedVersion: versions[key] ?? file.data.version,
      });
      client.setQueryData(["global-skills", "file", selected.id, currentPath], saved);
      clearDrafts(path => path === key);
      setEditing(false);
      await refresh();
      setMessage({ key: "saved", name: currentPath });
      requestAnimationFrame(() => edit.current?.focus({ preventScroll: true }));
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) await refresh();
      setError(failure);
    } finally { setBusy(false); }
  };
  const createFile = async (skillId: string, folder: string, name: string) => {
    const path = [folder, name].filter(Boolean).join("/");
    setBusy(true);
    try {
      await serviceApi<SkillFileView>(`/api/skills/${skillId}/files`, { path, content: "" });
      await refresh();
      setFile(skillId, path);
      setEditing(true);
      setMessage({ key: "created", name: path });
    } finally { setBusy(false); }
  };
  const createSkill = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const created = await serviceApi<GlobalSkillSummary>("/api/skills", { name: name.trim(), description: description.trim() });
      await refresh();
      setName(""); setDescription(""); backToList();
      setMessage({ key: "skillAdded", name: created.name });
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  };
  const chooseDirectory = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget, chosen = Array.from(input.files ?? []);
    input.value = "";
    if (!chosen.length) return;
    setImporting(true); setImportError(null); setMessage(null);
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
      setMessage({ key: "imported", name: imported.name });
    } catch (failure) { setImportError(failure); }
    finally { setImporting(false); }
  };
  const openMenu = (target: DeleteTarget, trigger: HTMLButtonElement) => {
    menuOrigin.current = trigger;
    setDeleting({ ...target, dirty: Object.keys(drafts).some(key => target.kind === "skill"
      ? key.startsWith(`${target.skillId}\u0000`)
      : target.kind === "folder" ? key.startsWith(draftKey(target.skillId, `${target.path}/`)) : key === draftKey(target.skillId, target.path)) });
  };
  const confirmDelete = async () => {
    if (!deleting || busy) return;
    setBusy(true); setError(null);
    try {
      const result = await serviceApi<{ committed: true; cleanup: { ok: boolean; message?: string } }>(
        `/api/skills/${deleting.skillId}/${deleting.kind === "skill" ? "delete-skill" : "delete"}`,
        { ...(deleting.kind === "skill" ? {} : { path: deleting.path }), expectedVersion: deleting.version, confirmed: true },
      );
      if (deleting.kind === "skill") {
        clearDrafts(key => key.startsWith(`${deleting.skillId}\u0000`));
        setExpansions(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== deleting.skillId)));
        await refresh();
        backToList();
      } else {
        const removed = (path: string) => path === deleting.path || (deleting.kind === "folder" && path.startsWith(`${deleting.path}/`));
        const prefix = `${deleting.skillId}\u0000`;
        clearDrafts(key => key.startsWith(prefix) && removed(key.slice(prefix.length)));
        if (removed(currentPath)) setFile(deleting.skillId, "SKILL.md");
        await refresh();
      }
      setMessage(result.cleanup.ok ? { key: "deleted", name: deleting.kind === "skill" ? deleting.name : deleting.path } : { raw: result.cleanup.message! });
    } catch (failure) {
      setError(failure);
      await refresh();
    } finally { setDeleting(null); setBusy(false); }
  };
  const operationError = (failure: unknown) => t(m, "operationError", { error: presentError(locale, failure) });
  const readError = (label: string, failure: unknown, retry: () => void) => <div className="ar-state error" role="alert">
    {label}{presentError(locale, failure)}
    <SkillIcon label={t(m, "retry")} onClick={retry}><RefreshCw size={15} aria-hidden="true" /></SkillIcon>
  </div>;
  const metadata = (skill: GlobalSkillSummary) => `${skill.sources.map(sourceName).join(" + ")} · ${t(m, skill.scope === "global" ? "globalScope" : "projectScope")}`;
  const backIcon = (ref?: React.Ref<HTMLButtonElement>) => <SkillIcon ref={ref} label={t(m, "backToSkillList")} data-skills-back
    disabled={busy} onClick={backToList}><ArrowLeft size={16} aria-hidden="true" /></SkillIcon>;

  return <div className={cn("ar-project-skills", projectName && "ar-with-matrix")}>
    <input ref={picker} type="file" multiple hidden
      {...{ webkitdirectory: "", directory: "" }} aria-label={t(m, "skillDirectoryPicker")} onChange={chooseDirectory} />
    {/* Keep the list mounted while reading so the same row can regain focus. */}
    <div className="ar-skills-list-view" hidden={view !== "list"}>
      <header className="ar-page-header">
        <div className="ar-page-toolbar"><h3>Skills</h3>{skills && <span>{t(m, "skillCount", { count: skills.length.toLocaleString(locale) })}</span>}</div>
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
          <SkillIcon label={t(m, "refreshSkills")} disabled={busy} onClick={() => void rescan()}><RefreshCw size={16} aria-hidden="true" /></SkillIcon>
          <SkillIcon label={t(m, "manageLoading")} disabled={busy} onClick={event => leaveList(event.currentTarget, "loading")}><Layers size={16} aria-hidden="true" /></SkillIcon>
          <SkillIcon label={t(m, importing ? "importing" : "chooseASkillDirectoryToImport")} disabled={importing} onClick={() => picker.current?.click()}><FolderInput size={16} aria-hidden="true" /></SkillIcon>
          <SkillIcon label={t(m, "newSkill")} disabled={busy} onClick={event => leaveList(event.currentTarget, "new")}><Plus size={17} aria-hidden="true" /></SkillIcon>
        </div>
      </div>
      {error != null && view === "list" && <p className="ar-import-error" role="alert">{operationError(error)}</p>}
      {libraryQuery.error ? readError(t(m, "skillsReadError"), libraryQuery.error, () => void libraryQuery.refetch()) : !skills ?
        <p className="ar-state" role="status">{t(m, "loadingProjectSkills")}</p> :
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
              <button type="button" className="ar-directory-name" title={skill.description} aria-label={label}
                onClick={event => { setOpened(skill); setCurrentPath("SKILL.md"); leaveList(event.currentTarget, "file"); }}>
                <FileText size={15} aria-hidden="true" />
                <span><strong>{skill.name}</strong><small>{origin}{!skill.available && <> · <b>{t(m, "unavailable")}</b></>}</small></span>
                {Object.keys(drafts).some(key => key.startsWith(`${skill.id}\u0000`)) && <i className="ar-draft-dot" aria-label={t(m, "unsavedDrafts")} />}
              </button>
              {assignment && projectResources && projectName ? roleList.map(entry => <SkillRoleAssignment key={entry.id} skill={assignment}
                role={entry.id} library={projectResources} projectName={projectName} />) :
                <span className="ar-row-access">{t(m, skill.ownership === "managed" ? "editable" : "readOnly")}</span>}
            </div>;
          })}
          {!visible.length && <div className="ar-list-empty">
            {(skills.length > 0 || search || source || scope) ? <><Search size={22} aria-hidden="true" /><strong>{t(m, "noMatchingSkills")}</strong>
              <SkillIcon label={t(m, "clearSkillFilters")} onClick={() => { setSearch(""); setSource(""); setScope(""); resetListScroll(); searchField.current?.focus(); }}><FilterX size={16} aria-hidden="true" /></SkillIcon></>
              : <><Folder size={22} aria-hidden="true" /><strong>{t(m, "noProjectSkillsYet")}</strong><p>{t(m, "emptySkillLibraryHint")}</p></>}
          </div>}
        </div></>}
    </div>
    {view === "loading" && <div className="ar-loading-view"><GlobalSkillLoading mode="settings" onCancel={backToList}
      onSaved={async result => { await refresh(); backToList(); setMessage({ raw: t(m, "loadingSaved", { count: result.addedCount }) }); }} /></div>}
    {view === "new" && <>
      <header className="ar-view-header">{backIcon()}<h3>{t(m, "newSkill")}</h3></header>
      <form className="ar-add-form" onSubmit={createSkill}>
        <p>{t(m, "newSkillScope")}</p>
        <label>{t(m, "name")}<input autoFocus aria-label={t(m, "skillName")} value={name}
          onChange={event => setName(event.target.value)} placeholder={t(m, "eGApiConventions")} required /></label>
        <label>{t(m, "description")}<input aria-label={t(m, "skillDescription")} value={description}
          onChange={event => setDescription(event.target.value)} placeholder={t(m, "describeWhenToUseThisSkill")} required /></label>
        {error != null && <p className="ar-import-error" role="alert">{operationError(error)}</p>}
        <footer><Button type="submit" variant="primary" size="small" disabled={busy}>{t(m, "create")}</Button></footer>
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
          <aside className="ar-reader-tree" inert={busy || undefined}>
            <div className="ar-tree-root">
              <strong>{t(m, "files")}</strong>
              {managed && detail.data && !detail.error && <>
                <SkillIcon label={t(m, "newInSkill", { name: selected.name })} onClick={() => setCreating("")}><Plus size={15} aria-hidden="true" /></SkillIcon>
                <SkillActions label={t(m, "skillActionsFor", { name: selected.name })} onDelete={openMenu} target={{
                  kind: "skill", skillId: selected.id, name: selected.name, version: detail.data.contentVersion ?? selected.contentVersion ?? "",
                  roles: [], sourceDirectory: selected.sourceDirectory,
                }} />
              </>}
            </div>
            {managed && creating === "" && <InlineCreate folder="" onCancel={() => setCreating(null)} onCreate={name => createFile(selected.id, "", name)} />}
            {detail.error ? readError(t(m, "skillTreeReadError"), detail.error, () => void detail.refetch()) : detail.data ?
              <FileTree nodes={detail.data.tree.children ?? []} current={currentPath} skillId={selected.id} drafts={childDrafts(drafts, selected.id)}
                expansion={[expansions[selected.id] ?? emptyExpansion, update => setExpansions(current => ({ ...current, [selected.id]: update(current[selected.id] ?? emptyExpansion) }))]}
                onSelect={path => setFile(selected.id, path)} onCreate={managed ? setCreating : undefined}
                createFolder={creating} renderCreate={folder => <InlineCreate folder={folder} onCancel={() => setCreating(null)} onCreate={name => createFile(selected.id, folder, name)} />}
                onMenu={managed ? (target, trigger) => openMenu(target.kind === "skill" ? target : { ...target, skillName: selected.name }, trigger) : undefined} />
              : <p className="ar-state" role="status">{t(m, "loading")}</p>}
          </aside>
          <section className="ar-file-editor" aria-label={t(m, "readingArea")}>
            <header className="ar-file-toolbar"><span className="ar-file-path" title={currentPath}>{currentPath}{dirty && <i aria-label={t(m, "unsavedChanges")} />}</span>
              {managed && file.data && !file.error && !file.data.binary && <div>
                <SkillIcon ref={edit} label={t(m, editing ? "preview" : "edit")} disabled={busy} onClick={() => setEditing(current => !current)}>
                  {editing ? <Eye size={16} aria-hidden="true" /> : <Pencil size={16} aria-hidden="true" />}</SkillIcon>
                {editing && <SkillIcon label={t(m, "save")} disabled={!dirty || busy} onClick={() => void save()}><Save size={16} aria-hidden="true" /></SkillIcon>}
              </div>}
            </header>
            {file.error ? readError(t(m, "fileReadError"), file.error, () => void file.refetch()) : file.data ? (editing && managed && !file.data.binary
              ? <textarea key={draftKey(selected.id, currentPath)} autoFocus readOnly={busy} className="ar-body-input" spellCheck={false}
                  aria-label={t(m, "fileContent", { role: selected.name, name: currentPath })} value={value}
                  onChange={event => setDraft(selected.id, currentPath, event.target.value)} />
              : <SkillContent path={currentPath} file={{ ...file.data, content: value }} />)
              : <p className="ar-state" role="status">{t(m, "loadingFile")}</p>}
          </section>
        </div>
      </>}
    </div>}
    {importError != null && <p className="ar-import-error" role="alert">{operationError(importError)}</p>}
    <DeleteConfirmation busy={busy} impact={currentProjectId && deleting?.kind === "skill" ? (impact.isFetching || impact.isError || !impact.data ? null : impact.data.roles.filter(role => role.skillIds.includes(deleting.skillId)).map(role => role.role)) : undefined}
      target={deleting} onClose={() => { if (!busy) setDeleting(null); }} onConfirm={confirmDelete} restoreFocus={restoreFocus} />
    {message && <div className="ar-toast" role="status">{noticeText(message, t)}</div>}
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
        <DialogHeader title={<Dialog.Title title={title}>{title}</Dialog.Title>}>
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
        <footer>
          <Button autoFocus data-dialog-dismiss type="button" variant="outline" size="small" disabled={busy} onClick={onClose}>{t(m, "cancel")}</Button>
          <Button type="button" variant="primary" size="small" className="ar-delete-action"
            disabled={busy} onClick={onConfirm}>{action}</Button>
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
  const [saved, setSaved] = useState<ThinkingLevel | null>(null);
  const labels: Record<ThinkingLevel, string> = {
    off: t(uiMessages, "uiOff"), minimal: t(uiMessages, "uiMinimal"), low: t(uiMessages, "uiLow"),
    medium: t(uiMessages, "uiMedium"), high: t(uiMessages, "uiHigh"),
    xhigh: t(uiMessages, "uiExtraHigh"), max: t(uiMessages, "uiMaximum"),
  };
  const data = settings.data;
  const choose = async (level: ThinkingLevel) => {
    if (!data || saving || level === data.thinkingLevel) return;
    setSaving(true); setError(null); setSaved(null);
    await client.cancelQueries({ queryKey: ["tasklead-settings"] });
    try {
      const result = await api<TaskLeadSettings>("/api/tasklead/settings", { thinkingLevel: level }, { method: "PUT" });
      client.setQueryData(["tasklead-settings"], result);
      setSaved(result.thinkingLevel);
    } catch (failure) { setError(failure); }
    finally { setSaving(false); }
  };
  const effective = data?.effectiveThinkingLevel;
  return <div className="ar-thinking" data-role="tasklead-thinking-setting">
    <strong id="tasklead-thinking-label">{t(m, "thinkingLevel")}</strong>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="ar-thinking-trigger" data-action="open-thinking"
          aria-labelledby="tasklead-thinking-label tasklead-thinking-value" aria-describedby="tasklead-thinking-scope"
          disabled={!data || saving || data.availableThinkingLevels.length < 2}>
          <BarChart3 size={14} aria-hidden="true" /><span id="tasklead-thinking-value">{data ? effective == null ? t(m, "thinkingUnavailable") : labels[effective] : t(m, "loading")}</span><ChevronDown size={13} aria-hidden="true" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="ar-thinking-menu" data-role="thinking-menu" align="start" sideOffset={5} collisionPadding={8}>
          <DropdownMenu.Label>{t(m, "thinkingLevel")}</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={effective ?? ""} onValueChange={(value) => void choose(value as ThinkingLevel)}>
            {data?.availableThinkingLevels.map((level) => <DropdownMenu.RadioItem key={level} value={level} data-level={level}>
              {labels[level]}<DropdownMenu.ItemIndicator><Check size={13} /></DropdownMenu.ItemIndicator>
            </DropdownMenu.RadioItem>)}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
    <p id="tasklead-thinking-scope">{t(m, "thinkingScope")}</p>
    {settings.error && <p role="alert" className="ar-thinking-error">{t(m, "thinkingReadError", { error: presentError(getLocale(), settings.error) })} <button type="button" onClick={() => void settings.refetch()}>{t(m, "retry")}</button></p>}
    {error != null && <p role="alert" className="ar-thinking-error">{t(m, "thinkingSaveError", { error: presentError(getLocale(), error) })}</p>}
    {!error && data && effective == null && <p role="status">{t(m, "thinkingNoModel", { saved: labels[data.thinkingLevel] })}</p>}
    {!error && data && effective != null && effective !== data.thinkingLevel && <p role="status">{t(m, "thinkingLimited", { saved: labels[data.thinkingLevel], effective: labels[effective] })}</p>}
    {!error && data && effective === data.thinkingLevel && saved && <p role="status" className="ar-thinking-saved">{t(m, "thinkingSaved", { level: labels[saved] })}</p>}
  </div>;
}

function AgentSettings({ enabled, projectName }: { enabled: boolean; projectName: string }) {
  const { t } = useI18n();
  const library = useAgentResources(enabled), client = useQueryClient();
  const [selection, setSelection] = useState<{ role: Role; opener: HTMLButtonElement; openerSkillId?: string } | null>(null);
  const [instruction, setInstruction] = useState<{ role: Role; opener: HTMLButtonElement } | null>(null);
  const [projectOpener, setProjectOpener] = useState<HTMLButtonElement | null>(null);
  const chooseSkillsButtons = useRef<Partial<Record<Role, HTMLButtonElement | null>>>({});
  const returnedToSkill = useRef<{ role: Role; id: string; focus: HTMLButtonElement } | null>(null);
  const [message, setMessage] = useState<Notice | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(null), 3200);
    return () => clearTimeout(timeout);
  }, [message]);
  useEffect(() => {
    const previous = returnedToSkill.current;
    if (!enabled || !previous || !library.data || library.data.roles.find(role => role.role === previous.role)?.skillIds.includes(previous.id)) return;
    returnedToSkill.current = null;
    // The accepted change can retire the return target after the dialog closes.
    // Do not reclaim focus if the user has already moved to another control.
    const active = document.activeElement;
    if (active === document.body || active === previous.focus)
      chooseSkillsButtons.current[previous.role]?.focus({ preventScroll: true });
  }, [enabled, library.data]);
  if (library.error)
    return <div className="ar-state error" role="alert">{t(m, "agentReadError")}{presentError(getLocale(), library.error)}</div>;
  if (!library.data) return <p className="ar-state" role="status">{t(m, "loadingAgentResources")}</p>;
  const roles = library.data.roles;
  const role = (id: Role) => roles.find((value) => value.role === id)!;
  const skill = (id: string) => library.data!.skills.find((value) => value.id === id);
  const openSkillSelection = (role: Role, opener: HTMLButtonElement, openerSkillId?: string) => {
    setSelection({ role, opener, openerSkillId });
    setError("");
  };
  const restoreDialogFocus = (event: Event, opener: HTMLButtonElement | null, fallback?: HTMLButtonElement | null) => {
    event.preventDefault();
    const target = opener?.isConnected && opener.getClientRects().length ? opener : fallback;
    target?.focus({ preventScroll: true });
  };
  return <div className="ar-agent-page">
    <header className="ar-page-header">
      <div className="ar-page-toolbar">
        <h3>Agent</h3>
        <button type="button" aria-label={t(m, "viewProjectInstructions")}
          onClick={(event) => setProjectOpener(event.currentTarget)}>{t(m, "projectInstructions")}</button>
      </div>
      <p className="ar-page-scope">{t(m, "agentScope")}</p>
    </header>
    {!!library.data.migrationWarnings?.length && <div className="ar-migration-warnings" tabIndex={0}>
      {library.data.migrationWarnings.map((warning) => <p role="alert" key={warning}>{migrationWarning(warning, t)}</p>)}
    </div>}
    {error != null && error !== "" && <p className="ar-import-error" role="alert">{t(m, "operationError", { error: presentError(getLocale(), error) })}</p>}
    <div className="ar-team-columns">
      {roleList.map((entry) => <section className="ar-team-role" key={entry.id}>
        <header><Avatar seed={entry.name} small /><h3>{entry.name}</h3></header>
        <div className="ar-group-heading">
          <strong>Skills</strong>
          <button type="button" aria-label={t(m, "chooseSkills", { name: entry.name })}
            ref={(button) => { chooseSkillsButtons.current[entry.id] = button; }}
            onClick={(event) => openSkillSelection(entry.id, event.currentTarget)}>{t(m, "select")}</button>
        </div>
        <div className="ar-role-skills">
          {role(entry.id).skillIds.map((id) => skill(id) && <button type="button" key={id}
            onClick={(event) => openSkillSelection(entry.id, event.currentTarget, id)}>{skill(id)!.name}</button>)}
          {!role(entry.id).skillIds.length && <small>{t(m, "noAdditionalSkillsSelected")}</small>}
        </div>
        <button type="button" className="ar-agent-instructions"
          aria-label={t(m, "editRole", { name: entry.name })} onClick={(event) => {
            setInstruction({ role: entry.id, opener: event.currentTarget });
            setError("");
          }}>
          <FileText size={14} />
          <span>{t(m, "roleInstructions")}<small>AGENTS.md</small></span>
          <ChevronRight size={13} />
        </button>
        {entry.id === "taskLead" && <TaskLeadThinking enabled={enabled} />}
        {entry.id === "worker" && <p className="ar-role-note">{t(m, "allWorkersShareThisColumn")}</p>}
      </section>)}
    </div>
    {selection && <SkillSelection projectName={projectName} role={selection.role} openerSkillId={selection.openerSkillId} roles={roles} library={library.data}
      onClose={() => setSelection(null)}
      onCloseAutoFocus={(event, openerDeselected) => {
        const opener = openerDeselected ? null : selection.opener;
        returnedToSkill.current = opener && selection.openerSkillId
          ? { role: selection.role, id: selection.openerSkillId, focus: opener } : null;
        restoreDialogFocus(event, opener, chooseSkillsButtons.current[selection.role]);
      }}
      onSaved={async (text) => {
        await client.invalidateQueries({ queryKey: ["agent-resources"] });
        if (text) setMessage(text);
      }} />}
    {instruction && <InstructionEditor role={instruction.role} config={role(instruction.role)}
      onClose={() => setInstruction(null)}
      onCloseAutoFocus={(event) => restoreDialogFocus(event, instruction.opener)}
      onSaved={async (text) => {
        await client.invalidateQueries({ queryKey: ["agent-resources"] });
        setMessage(text);
      }} />}
    {projectOpener && <ProjectInstructions onClose={() => setProjectOpener(null)}
      onCloseAutoFocus={(event) => restoreDialogFocus(event, projectOpener)} />}
    {message && <div className="ar-toast" role="status">{noticeText(message, t)}</div>}
  </div>;
}

function SkillSelection({ projectName, role, openerSkillId, roles, library, onClose, onCloseAutoFocus, onSaved }: {
  projectName: string;
  role: Role;
  openerSkillId?: string;
  roles: RoleResourcesView[];
  library: AgentResourcesView;
  onClose(): void;
  onCloseAutoFocus(event: Event, openerDeselected: boolean): void;
  onSaved(message?: Notice): Promise<void>;
}) {
  const { t, locale } = useI18n();
  const current = roles.find((value) => value.role === role)!;
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const previewOpener = useRef<HTMLButtonElement | null>(null);
  const backButton = useRef<HTMLButtonElement | null>(null);
  const openPreview = (id: string, opener: HTMLButtonElement) => {
    previewOpener.current = opener;
    setPreview(id);
    requestAnimationFrame(() => backButton.current?.focus());
  };
  const closePreview = () => {
    setPreview(null);
    requestAnimationFrame(() => previewOpener.current?.focus({ preventScroll: true }));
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
        <label className="ar-search"><Search size={14} />
          <input aria-label={t(m, "searchAvailableSkills") } placeholder={t(m, "searchSkills") } value={search}
            onChange={(event) => setSearch(event.target.value)} />
        </label>
        <div className="ar-selection-list">
          {filtered.map((skill) => <div key={skill.id}>
            <SkillRoleAssignment skill={skill} role={role} library={library} projectName={projectName} />
            <button type="button" className="ar-selection-copy" aria-current={preview === skill.id} onClick={(event) => openPreview(skill.id, event.currentTarget)}>
              <strong>{skill.name}</strong><small>{skill.sources.map(sourceName).join(" + ")} · {skill.scope === "global" ? t(m, "globalScope") : t(m, "projectScope")} {skill.available ? "" : t(m, "unavailable")}</small><small>{skill.directory}</small>
            </button>
            <button type="button" className="ar-icon" aria-label={t(m, "previewSkill", { name: skill.name })}
              onClick={(event) => openPreview(skill.id, event.currentTarget)}><ChevronRight size={14} /></button>
          </div>)}
          {!filtered.length && <p className="ar-selection-empty">
            {library.skills.length ? t(m, "noMatchingSkills") : t(m, "noProjectSkillsYetCreateOneOrImportADirect2")}
          </p>}
        </div>
        </div>
        <section className="ar-selection-reader" aria-label={t(m, "readingArea")}>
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
      <button ref={backButton} type="button" data-preview-dismiss onClick={onClose}><ArrowLeft size={14} />{t(m, "backToSelection")}</button>
      <strong title={title}>{title}</strong>
    </header>
    {error ? (
      <div className="ar-state error" role="alert">
        {t(m, "thisProjectSkillWasDeletedOrCannotBeReadRe")}
        <p>{presentError(getLocale(), error)}</p>
        <button type="button" onClick={onClose}>{t(m, "backToSelection")}</button>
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

function InstructionEditor({ role, config, onClose, onCloseAutoFocus, onSaved }: {
  role: Role;
  config: RoleResourcesView;
  onClose(): void;
  onCloseAutoFocus(event: Event): void;
  onSaved(message: Notice): Promise<void>;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(config.instruction);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const dirty = draft !== config.instruction;
  const save = async () => {
    setSaving(true); setError("");
    try {
      await api(`/api/agent-resources/roles/${role}/instructions`, {
        content: draft, expectedVersion: config.instructionVersion,
      });
      await onSaved({ key: "roleSaved", name: roleList.find((item) => item.id === role)!.name });
      setEditing(false);
    } catch (failure) { setError(failure); }
    finally { setSaving(false); }
  };
  return <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="ar-delete-overlay" />
      <Dialog.Content className="ar-instruction-dialog" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader title={<Dialog.Title>{t(m, "roleTitle", { name: roleList.find((item) => item.id === role)!.name })}</Dialog.Title>}>
          <Dialog.Close asChild><DialogCloseButton data-dialog-dismiss label={t(m, "close")} /></Dialog.Close>
        </DialogHeader>
        <Dialog.Description>{t(m, "theseSupplementaryInstructionsApplyToEvery")}</Dialog.Description>
        <div className="ar-file-toolbar">
          <span className="ar-file-path">AGENTS.md{dirty && <i aria-label={t(m, "unsavedChanges") } />}</span>
          <div>
            <button type="button" onClick={() => setEditing(!editing)}>{editing ? t(m, "preview") : t(m, "edit")}</button>
            {editing && <Button type="button" variant="primary" size="small"
              disabled={!dirty || saving} onClick={() => void save()}>{saving ? t(m, "saving") : t(m, "save")}</Button>}
          </div>
        </div>
        {error != null && error !== "" && <p className="ar-import-error" role="alert">{t(m, "operationError", { error: presentError(getLocale(), error) })}</p>}
        {editing ? <textarea autoFocus className="ar-body-input" spellCheck={false}
          aria-label={t(m, "roleInstructionsFor", { name: roleList.find((item) => item.id === role)!.name })}
          value={draft} onChange={(event) => setDraft(event.target.value)} />
          : <div className="ar-markdown">
            {draft.trim() ? <ReactMarkdown>{draft}</ReactMarkdown> : <p>{t(m, "noSupplementaryRoleInstructions")}</p>}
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
            ? <ReactMarkdown>{project.content}</ReactMarkdown>
            : <p>{t(m, "noProjectInstructionsFound")}</p>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export { SkillsSettings, AgentSettings };
