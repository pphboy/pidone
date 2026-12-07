import React, { useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import ReactMarkdown from "react-markdown";
import {
  ArrowLeft, BarChart3, Check, ChevronDown, ChevronRight, FileText, Folder, FolderInput,
  Info, MoreHorizontal, Plus, Search, Trash2, X,
} from "lucide-react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, useAgentResources, useProjectSkill, useSkillFile } from "../api";
import { Avatar, Button, DialogCloseButton, DialogHeader, cn } from "./ui";
import type { MainSettings, Role, ThinkingLevel } from "../../shared/contracts";
import type {
  AgentResourcesView, ProjectSkillDetail, ProjectSkillSummary,
  ResourceFileNode, RoleResourcesView, SkillFileView,
} from "../../shared/agent-resources";
import { useI18n } from "../i18n";
import { agentResourcesMessages as m } from "../i18n/agent-resources.messages";
import { chatUiMessages as uiMessages } from "../i18n/chat-ui.messages";
import { getLocale } from "../i18n";
import { presentError } from "../presentation";
import "./agent-resources.css";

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
      <Button ref={trigger} type="button" className="ar-icon ar-row-menu" data-skill-menu-trigger aria-label={label} title={t(m, "moreActions")}>
        <MoreHorizontal size={13} />
      </Button>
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

function FileTree({ nodes, current, drafts, skillId, onSelect, onMenu, onCreate, createFolder, renderCreate }: {
  nodes: ResourceFileNode[];
  current: string;
  drafts: Record<string, string>;
  skillId: string;
  onSelect(path: string): void;
  onMenu?(target: DeleteTarget, trigger: HTMLButtonElement): void;
  onCreate?(folder: string): void;
  createFolder?: string | null;
  renderCreate?: (folder: string) => React.ReactNode;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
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
        {onCreate && <button type="button" className="ar-icon ar-folder-create" aria-label={t(m, "newIn", { name: node.path })}
          title={t(m, "createFileInThisDirectory")} onClick={() => onCreate(node.path)}><Plus size={12} /></button>}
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

function SkillInfo({ skill, detail }: { skill: ProjectSkillSummary; detail?: ProjectSkillDetail }) {
  const { t, locale } = useI18n();
  return <details className="ar-info">
    <summary aria-label={t(m, "skillDetails") } title={t(m, "skillDetails") }><Info size={15} /></summary>
    <div>
      <strong>{skill.name}</strong>
      <p>{skill.description}</p>
      <dl>
        <dt>{t(m, "source")}</dt>
        <dd>{skill.sourceDirectory ? t(m, "importSource", { name: skill.sourceDirectory }) : t(m, "createdInThisProject")}</dd>
        <dt>{t(m, "files")}</dt>
        <dd>{t(m, "fileCount", { count: (detail ? detail.fileCount : skill.fileCount).toLocaleString(locale) })}</dd>
        <dt>{t(m, "usedBy")}</dt>
        <dd>{roleNames(skill.roles, t(m, "noneSelected"), locale)}</dd>
      </dl>
    </div>
  </details>;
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
      <button type="submit" className="ar-icon" aria-label={t(m, "createFile") } title={t(m, "create") } disabled={saving}><Plus size={13} /></button>
      <button type="button" className="ar-icon" aria-label={t(m, "cancelNewFile") } onClick={onCancel}><X size={13} /></button>
    </div>
    {error != null && error !== "" && <p role="alert">{t(m, "operationError", { error: presentError(getLocale(), error) })}</p>}
  </form>;
}

function SkillsSettings({ enabled }: { enabled: boolean }) {
  const { t, locale } = useI18n();
  const library = useAgentResources(enabled), client = useQueryClient();
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [files, setFiles] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Drafts>({});
  const [versions, setVersions] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState<{ skillId: string; folder: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<unknown>(null);
  const [message, setMessage] = useState<Notice | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [mobileFile, setMobileFile] = useState(false);
  const [expandedSkills, setExpandedSkills] = useState<Record<string, boolean>>({});
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);
  const [name, setName] = useState(""), [description, setDescription] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const menuOrigin = useRef<HTMLButtonElement | null>(null);
  const skills = library.data?.skills ?? [];
  const selected = skills.find((skill) => skill.id === selectedId);
  const detail = useProjectSkill(enabled && selected ? selected.id : null);
  const treeDetails = useQueries({ queries: skills.map((skill) => ({
    queryKey: ["agent-resources", "skill", skill.id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api<ProjectSkillDetail>(`/api/agent-resources/skills/${skill.id}`, undefined, { signal }),
    enabled: enabled && !!expandedSkills[skill.id],
    retry: false,
  })) });
  const currentPath = selected ? files[selected.id] ?? "SKILL.md" : "SKILL.md";
  const file = useSkillFile(enabled && selected ? selected.id : null, currentPath);
  const draft = selected ? drafts[draftKey(selected.id, currentPath)] : undefined;
  const value = draft ?? file.data?.content ?? "";
  const dirty = draft !== undefined && draft !== (file.data?.content ?? "");
  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return skills;
    return skills.filter((skill) =>
      (skill.name + " " + skill.description).toLowerCase().includes(needle));
  }, [search, skills]);

  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(null), 3200);
    return () => clearTimeout(timeout);
  }, [message]);
  const restoreFocus = () => requestAnimationFrame(() => {
    const origin = menuOrigin.current;
    if (origin?.isConnected) origin.focus();
    else document.querySelector<HTMLButtonElement>("#settings-panel-skills .ar-directory-heading.is-selected")
      ?.querySelector<HTMLButtonElement>(".ar-directory-name")?.focus();
  });
  const refresh = async () => { await client.invalidateQueries({ queryKey: ["agent-resources"] }); };
  const openMenu = (target: DeleteTarget, trigger: HTMLButtonElement) => {
    const dirty = target.kind === "skill"
      ? Object.keys(drafts).some((key) => key.startsWith(`${target.skillId}\u0000`))
      : Object.keys(drafts).some((key) =>
        target.kind === "folder"
          ? key.startsWith(`${target.skillId}\u0000${target.path}/`)
          : key === draftKey(target.skillId, target.path));
    menuOrigin.current = trigger;
    setDeleting({ ...target, dirty });
  };
  const setFile = (skillId: string, path: string) => {
    setFiles((current) => ({ ...current, [skillId]: path }));
    setEditing((current) => current || drafts[draftKey(skillId, path)] !== undefined);
    setCreating(null);
  };
  const setDraft = (skillId: string, path: string, content: string) => {
    if (file.data)
      setVersions((current) => current[draftKey(skillId, path)]
        ? current
        : { ...current, [draftKey(skillId, path)]: file.data!.version });
    setDrafts((current) => ({ ...current, [draftKey(skillId, path)]: content }));
  };
  const save = async () => {
    if (!selected || !file.data || draft === undefined) return;
    const key = draftKey(selected.id, currentPath);
    const expectedVersion = versions[key] ?? file.data.version;
    setError("");
    try {
      const saved = await api<SkillFileView>(`/api/agent-resources/skills/${selected.id}/file`, {
        path: currentPath, content: draft, expectedVersion,
      });
      setDrafts((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
      setVersions((current) => ({ ...current, [key]: saved.version }));
      setEditing(false);
      await refresh();
      setMessage({ key: "saved", name: currentPath });
    } catch (failure) {
      setError(failure);
      if (failure instanceof ApiError && failure.status === 409) await refresh();
    }
  };
  const createFile = async (skillId: string, folder: string, name: string) => {
    const path = [folder, name].filter(Boolean).join("/");
    await api<SkillFileView>(`/api/agent-resources/skills/${skillId}/files`, { path, content: "" });
    await refresh();
    setSelectedId(skillId); setAdding(false);
    setFile(skillId, path);
    setEditing(true);
    setMobileFile(true);
    setMessage({ key: "created", name: path });
  };
  const createSkill = async (event: React.FormEvent) => {
    event.preventDefault(); setError("");
    try {
      const created = await api<ProjectSkillSummary>("/api/agent-resources/skills", {
        name: name.trim(), description: description.trim(),
      });
      await refresh();
      setSelectedId(created.id);
      setExpandedSkills((current) => ({ ...current, [created.id]: true }));
      setAdding(false); setName(""); setDescription("");
      setMessage({ key: "skillAdded", name: created.name });
    } catch (failure) { setError(failure); }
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
      const imported = await api<ProjectSkillSummary>("/api/agent-resources/import", { files });
      await refresh();
      setMessage({ key: "imported", name: imported.name });
    } catch (failure) { setImportError(failure); }
    finally { setImporting(false); }
  };
  const confirmDelete = async () => {
    if (!deleting) return;
    setError("");
    try {
      if (deleting.kind === "skill") {
        const index = skills.findIndex((skill) => skill.id === deleting.skillId);
        const remaining = skills.filter((skill) => skill.id !== deleting.skillId);
        const adjacent = remaining[Math.min(index, remaining.length - 1)];
        const result = await api<{ committed: true; cleanup: { ok: boolean; message?: string } }>(
          `/api/agent-resources/skills/${deleting.skillId}/delete-skill`,
          { expectedVersion: deleting.version, confirmed: true },
        );
        setDrafts((current) => Object.fromEntries(Object.entries(current)
          .filter(([key]) => !key.startsWith(`${deleting.skillId}\u0000`))));
        await refresh();
        setSelectedId(adjacent?.id ?? null);
        setDeleting(null); setMobileFile(false);
        setMessage(result.cleanup.ok ? { key: "deleted", name: deleting.name } : { raw: result.cleanup.message! });
      } else {
        const prefix = deleting.kind === "folder" ? `${deleting.path}/` : null;
        const current = files[deleting.skillId];
        const removedCurrent = prefix
          ? current === deleting.path || current?.startsWith(prefix)
          : current === deleting.path;
        const result = await api<{ committed: true; cleanup: { ok: boolean; message?: string } }>(
          `/api/agent-resources/skills/${deleting.skillId}/delete`,
          { path: deleting.path, expectedVersion: deleting.version, confirmed: true },
        );
        setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([key]) => {
          const filePath = key.slice(key.indexOf("\u0000") + 1);
          return !(key.startsWith(`${deleting.skillId}\u0000`) &&
            (prefix ? filePath === deleting.path || filePath.startsWith(prefix) : filePath === deleting.path));
        })));
        await refresh(); setDeleting(null);
        if (removedCurrent) setFile(deleting.skillId, "SKILL.md");
        setMessage(result.cleanup.ok ? { key: "deleted", name: deleting.path } : { raw: result.cleanup.message! });
      }
    } catch (failure) {
      setError(failure);
      setDeleting(null);
      await refresh();
    }
  };
  const backToDirectory = () => {
    setMobileFile(false);
    requestAnimationFrame(() => {
      document.querySelector<HTMLButtonElement>("#settings-panel-skills .ar-directory-heading.is-selected .ar-directory-name")
        ?.focus();
    });
  };
  if (library.error)
    return <div className="ar-state error" role="alert">
      {t(m, "skillsReadError")}{presentError(getLocale(), library.error)}
      <button type="button" onClick={() => void library.refetch()}>{t(m, "retry")}</button>
    </div>;
  if (!library.data) return <p className="ar-state" role="status">{t(m, "loadingProjectSkills")}</p>;
  return <div className={cn("ar-project-skills", (mobileFile || adding) && "ar-mobile-file-open")}>
    <input ref={picker} type="file" multiple hidden style={{ display: "none" }}
      {...{ webkitdirectory: "", directory: "" }} aria-label={t(m, "skillDirectoryPicker") } onChange={chooseDirectory} />
    <header className="ar-page-header">
      <div className="ar-page-toolbar">
        <h3>{t(m, "projectSkills")}</h3>
        <span>{t(m, "skillCount", { count: skills.length.toLocaleString(locale) })}</span>
      </div>
      <p className="ar-page-scope">{t(m, "globalLibraryScope")}</p>
    </header>
    {!!library.data.migrationWarnings?.length && <div className="ar-migration-warnings" tabIndex={0}>
      {library.data.migrationWarnings.map((warning) => <p role="alert" key={warning}>{migrationWarning(warning, t)}</p>)}
    </div>}
    <div className="ar-project-library">
      <aside className="ar-explorer">
        <label className="ar-search"><Search size={14} />
          <input aria-label={t(m, "searchProjectSkills") } placeholder={t(m, "searchSkills") } value={search}
            onChange={(event) => setSearch(event.target.value)} />
        </label>
        <div className="ar-explorer-list">
          {visible.map((skill) => {
            const expanded = !!expandedSkills[skill.id];
            const treeDetail = treeDetails[skills.findIndex((entry) => entry.id === skill.id)]?.data;
            const modified = Object.keys(drafts).some((key) => key.startsWith(`${skill.id}\u0000`));
            return <div className="ar-directory" key={skill.id}>
              <div className={cn("ar-directory-heading", selected?.id === skill.id && "is-selected")}>
                <button type="button" className="ar-directory-name" aria-expanded={expanded}
                  title={skill.description} onClick={() => {
                    setExpandedSkills((current) => ({ ...current, [skill.id]: !expanded }));
                  }}>
                  {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <Folder size={14} /><span>{skill.name}</span>
                  {modified && <i className="ar-draft-dot" aria-label={t(m, "unsavedDrafts") } />}
                </button>
                <div className="ar-directory-actions">
                  <button type="button" className="ar-icon" aria-label={t(m, "newInSkill", { name: skill.name })}
                    title={t(m, "createFileInThisSkill") } onClick={() => {
                      setCreating({ skillId: skill.id, folder: "" });
                    }}><Plus size={13} /></button>
                  <SkillActions label={t(m, "skillActionsFor", { name: skill.name })} onDelete={openMenu} target={{
                    kind: "skill", skillId: skill.id, name: skill.name,
                    version: treeDetail?.contentVersion ?? skill.contentVersion,
                    roles: skill.roles, sourceDirectory: skill.sourceDirectory,
                  }} />
                </div>
              </div>
              {creating?.skillId === skill.id && creating.folder === "" &&
                <InlineCreate folder="" onCancel={() => setCreating(null)}
                  onCreate={async (file) => { await createFile(skill.id, "", file); }} />}
              {treeDetail && <div hidden={!expanded}>
                <FileTree nodes={treeDetail.tree.children ?? []} current={selected?.id === skill.id ? currentPath : ""}
                  skillId={skill.id} drafts={childDrafts(drafts, skill.id)}
                  createFolder={creating?.skillId === skill.id ? creating.folder : null}
                  renderCreate={(folder) => <InlineCreate folder={folder}
                    onCancel={() => setCreating(null)}
                    onCreate={async (file) => { await createFile(skill.id, folder, file); }} />}
                  onSelect={(path) => { setSelectedId(skill.id); setAdding(false); setFile(skill.id, path); setMobileFile(true); }}
                  onCreate={(folder) => setCreating({ skillId: skill.id, folder })}
                  onMenu={(target, trigger) => openMenu(
                    target.kind === "skill" ? target : { ...target, skillName: skill.name },
                    trigger,
                  )} />
              </div>}
            </div>;
          })}
          {!visible.length && <p className="ar-explorer-empty">
            {skills.length ? t(m, "noMatchingSkills") : t(m, "noProjectSkillsYetCreateOneOrImportADirect")}
          </p>}
        </div>
        {importError != null && <p className="ar-import-error" role="alert">{t(m, "operationError", { error: presentError(getLocale(), importError) })}</p>}
        {error != null && error !== "" && !deleting && (adding || !selected) &&
          <p className="ar-import-error" role="alert">{t(m, "operationError", { error: presentError(getLocale(), error) })}</p>}
        <footer className="ar-explorer-actions">
          <button type="button" aria-label={t(m, "newSkill") } disabled={importing}
            onClick={() => { setAdding(true); setError(""); }}><Plus size={13} />{t(m, "newSkill")}</button>
          <button type="button" aria-label={t(m, "chooseASkillDirectoryToImport") } disabled={importing}
            onClick={() => { setImportError(null); setMessage(null); picker.current?.click(); }}>
            <FolderInput size={13} />{importing ? t(m, "importing") : t(m, "importDirectory")}
          </button>
        </footer>
      </aside>
      {adding ? <form className="ar-add-form" onSubmit={createSkill}>
        <h3>{t(m, "newSkill")}</h3>
        <label>{t(m, "name")}<input autoFocus aria-label={t(m, "skillName") } value={name}
          onChange={(event) => setName(event.target.value)} placeholder={t(m, "eGApiConventions") } required /></label>
        <label>{t(m, "description")}<input aria-label={t(m, "skillDescription") } value={description}
          onChange={(event) => setDescription(event.target.value)} placeholder={t(m, "describeWhenToUseThisSkill") } required /></label>
        {error != null && error !== "" && <p className="ar-import-error" role="alert">{t(m, "operationError", { error: presentError(getLocale(), error) })}</p>}
        <footer>
          <Button type="submit" variant="primary" size="small">{t(m, "create")}</Button>
          <button type="button" onClick={() => { setAdding(false); setError(""); }}>{t(m, "cancel")}</button>
        </footer>
      </form>
      : selected ? <section className="ar-file-editor">
        <header className="ar-file-toolbar">
          <button type="button" className="ar-icon ar-mobile-back" aria-label={t(m, "backToSkillDirectory") }
            onClick={backToDirectory}><ArrowLeft size={15} /></button>
          <span className="ar-file-path" title={`${selected.name}/${currentPath}`}>
            {currentPath}{dirty && <i aria-label={t(m, "unsavedChanges") } />}
          </span>
          <div>
            {!file.data?.binary && <>
              <button type="button" onClick={() => setEditing(!editing)}>{editing ? t(m, "preview") : t(m, "edit")}</button>
              {editing && <Button type="button" variant="primary" size="small" disabled={!dirty}
                onClick={() => void save()}>{t(m, "save")}</Button>}
            </>}
            <SkillInfo skill={selected} detail={detail.data} />
          </div>
        </header>
        {error != null && error !== "" && <p className="ar-editor-error" role="alert">{t(m, "operationError", { error: presentError(getLocale(), error) })}
          <button type="button" onClick={() => setError("")} aria-label={t(m, "dismissError") }><X size={14} aria-hidden="true" /></button></p>}
        {file.isPending && <p className="ar-state" role="status">{t(m, "loadingFile")}</p>}
        {file.error && <div className="ar-state error" role="alert">
          {t(m, "fileReadError")}{presentError(getLocale(), file.error)}
          <button type="button" onClick={() => void file.refetch()}>{t(m, "retry")}</button>
        </div>}
        {file.data && (editing && !file.data.binary
          ? <textarea key={draftKey(selected.id, currentPath)} autoFocus className="ar-body-input"
              spellCheck={false} aria-label={t(m, "fileContent", { role: selected.name, name: currentPath })}
              value={value} onChange={(event) => setDraft(selected.id, currentPath, event.target.value)} />
          : <SkillContent path={currentPath} file={{ ...file.data, content: value }} />)}
      </section>
      : <div className="ar-empty-library">
        <Folder size={26} />
        <h3>{skills.length ? t(m, "chooseFileToRead") : t(m, "noProjectSkillsYet")}</h3>
        {!skills.length && <p>{t(m, "createAMinimalSkillOnTheLeftOrImportAnExis")}</p>}
      </div>}
    </div>
    <DeleteConfirmation target={deleting} onClose={() => setDeleting(null)}
      onConfirm={confirmDelete} restoreFocus={restoreFocus} />
    {message && <div className="ar-toast" role="status">{noticeText(message, t)}</div>}
  </div>;
}

function childDrafts(drafts: Drafts, skillId: string) {
  return Object.fromEntries(Object.entries(drafts)
    .filter(([key]) => key.startsWith(`${skillId}\u0000`))
    .map(([key, value]) => [key.slice(key.indexOf("\u0000") + 1), value]));
}

function DeleteConfirmation({ target, onClose, onConfirm, restoreFocus }: {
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
          <Dialog.Close asChild><DialogCloseButton label={t(m, "close")} /></Dialog.Close>
        </DialogHeader>
        <Dialog.Description asChild>
          <div className="ar-delete-description">
            {isSkill ? <>
              <p className="ar-delete-path">{name}</p>
              <p>{t(m, "thisWillPermanentlyDeleteThisSkillAndAllIt")}</p>
              <p>{t(m, "unassign", { roles: roleNames(target.roles, t(m, "noneSelected"), locale) })}</p>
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
          <Button autoFocus data-dialog-dismiss type="button" variant="outline" size="small" onClick={onClose}>{t(m, "cancel")}</Button>
          <Button type="button" variant="primary" size="small" className="ar-delete-action"
            onClick={onConfirm}>{action}</Button>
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

function AgentSettings({ enabled }: { enabled: boolean }) {
  const { t } = useI18n();
  const library = useAgentResources(enabled), client = useQueryClient();
  const [selection, setSelection] = useState<{ role: Role; opener: HTMLButtonElement; openerSkillId?: string } | null>(null);
  const [instruction, setInstruction] = useState<{ role: Role; opener: HTMLButtonElement } | null>(null);
  const [projectOpener, setProjectOpener] = useState<HTMLButtonElement | null>(null);
  const chooseSkillsButtons = useRef<Partial<Record<Role, HTMLButtonElement | null>>>({});
  const [message, setMessage] = useState<Notice | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(null), 3200);
    return () => clearTimeout(timeout);
  }, [message]);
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
    {selection && <SkillSelection role={selection.role} openerSkillId={selection.openerSkillId} roles={roles} library={library.data}
      onClose={() => setSelection(null)}
      onCloseAutoFocus={(event, openerDeselected) => {
        const opener = openerDeselected ? null : selection.opener;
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

function SkillSelection({ role, openerSkillId, roles, library, onClose, onCloseAutoFocus, onSaved }: {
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
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<unknown>(null);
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
  const isSelected = (id: string) => pending[id] ?? selected.has(id);
  const selectedCount = library.skills.filter((skill) => isSelected(skill.id)).length;
  const filtered = library.skills.filter((skill) =>
    (skill.name + " " + skill.description).toLowerCase().includes(search.toLowerCase()));
  const toggle = async (skillId: string, checked: boolean, version: number) => {
    setBusy(skillId); setError("");
    setPending((value) => ({ ...value, [skillId]: checked }));
    try {
      await api(`/api/agent-resources/roles/${role}/skills`, {
        skillId, selected: checked, expectedVersion: version,
      });
      await onSaved();
    } catch (failure) {
      setError(failure);
      setPending((value) => {
        const next = { ...value };
        delete next[skillId];
        return next;
      });
      if (failure instanceof ApiError && failure.status === 409) await onSaved();
    } finally { setBusy(null); }
  };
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
            <input type="checkbox" checked={isSelected(skill.id)} disabled={busy === skill.id}
              aria-label={t(m, "selectSkill", { role: roleList.find((item) => item.id === role)!.name, name: skill.name })}
              onChange={(event) => void toggle(skill.id, event.target.checked, skill.selectionVersion)} />
            <button type="button" className="ar-selection-copy" aria-current={preview === skill.id} onClick={(event) => openPreview(skill.id, event.currentTarget)}>
              <strong>{skill.name}</strong><small>{skill.description}</small>
            </button>
            <button type="button" className="ar-icon" aria-label={t(m, "previewSkill", { name: skill.name })}
              onClick={(event) => openPreview(skill.id, event.currentTarget)}><ChevronRight size={14} /></button>
          </div>)}
          {!filtered.length && <p className="ar-selection-empty">
            {library.skills.length ? t(m, "noMatchingSkills") : t(m, "noProjectSkillsYetCreateOneOrImportADirect2")}
          </p>}
        </div>
        {error != null && error !== "" && <p className="ar-import-error" role="alert">{t(m, "operationError", { error: presentError(getLocale(), error) })}</p>}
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
