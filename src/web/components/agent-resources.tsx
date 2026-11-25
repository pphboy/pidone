import React, { useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import ReactMarkdown from "react-markdown";
import {
  ArrowLeft, ChevronDown, ChevronRight, FileText, Folder, FolderInput,
  Info, MoreHorizontal, Plus, Search, Trash2, X,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, useAgentResources, useProjectSkill, useSkillFile } from "../api";
import { Avatar, Button, cn } from "./ui";
import type { Role } from "../../shared/contracts";
import type {
  AgentResourcesView, ProjectSkillDetail, ProjectSkillSummary,
  ResourceFileNode, RoleResourcesView, SkillFileView,
} from "../../shared/agent-resources";
import "./agent-resources.css";

const roleList: { id: Role; name: string; description: string }[] = [
  { id: "main", name: "Main", description: "理解需求与确认目标" },
  { id: "taskLead", name: "TaskLead", description: "拆解任务与组织协作" },
  { id: "worker", name: "Worker", description: "所有 Worker 共用此设置" },
];
type DeleteTarget =
  | { kind: "skill"; skillId: string; name: string; version: string; roles: Role[]; sourceDirectory: string; dirty?: boolean }
  | { kind: "file" | "folder"; skillId: string; skillName: string; path: string; version: string; roles: Role[]; dirty?: boolean };
type Menu = { target: DeleteTarget; x: number; y: number; trigger: HTMLButtonElement };
type Drafts = Record<string, string>;
const draftKey = (skillId: string, path: string) => `${skillId}\u0000${path}`;
const errorText = (error: unknown) =>
  error instanceof ApiError ? error.message : (error as Error).message;

function sortNodes(nodes: ResourceFileNode[]): ResourceFileNode[] {
  return [...nodes].sort((a, b) => {
    if (a.path === "SKILL.md") return -1;
    if (b.path === "SKILL.md") return 1;
    if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}
function roleNames(roles: Role[]) {
  return roles.length
    ? roles.map((role) => roleList.find((item) => item.id === role)!.name).join("、")
    : "尚未选择";
}
function fileLanguage(path: string) {
  return /\.md$/i.test(path) ? "markdown" : "text";
}

function SkillContent({ path, file }: { path: string; file: SkillFileView }) {
  if (file.binary) {
    if (file.mimeType.startsWith("image/") && file.mimeType !== "image/svg+xml")
      return <div className="ar-image-file">
        <img src={`data:${file.mimeType};base64,${file.content}`} alt={path} />
      </div>;
    return <div className="ar-binary-file">
      <FileText size={26} />
      <strong>{path}</strong>
      <small>{file.mimeType} · {file.size} 字节 · 二进制文件按原样保存</small>
    </div>;
  }
  if (fileLanguage(path) === "markdown")
    return <div className="ar-markdown">
      <ReactMarkdown>{file.content.replace(/^---\n[\s\S]*?\n---\n?/, "")}</ReactMarkdown>
    </div>;
  return <pre className="ar-code"><code>{file.content}</code></pre>;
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
  const branch = (items: ResourceFileNode[]): React.ReactNode => <ul>
    {sortNodes(items).map((node) => node.kind === "directory" ? <li key={node.path}>
      <details open>
        <summary>
          <ChevronRight size={11} />
          <Folder size={13} />
          <span title={node.path}>{node.path === "references" ? "参考资料" : node.name}</span>
          {onCreate && <button type="button" className="ar-icon ar-folder-create" aria-label={`在 ${node.path} 新建文件`}
            title="在此目录新建文件" onClick={(event) => {
              event.preventDefault(); event.stopPropagation();
              const details = event.currentTarget.closest("details");
              if (details) details.open = true;
              onCreate(node.path);
            }}><Plus size={12} /></button>}
          {onMenu && <button type="button" className="ar-icon ar-row-menu" data-skill-menu-trigger
            aria-label={`操作目录 ${node.path}`} title="更多操作" onClick={(event) => {
              event.preventDefault(); event.stopPropagation();
              onMenu({ kind: "folder", skillId, skillName: "", path: node.path, version: node.version, roles: [] }, event.currentTarget);
            }}><MoreHorizontal size={13} /></button>}
        </summary>
        {createFolder === node.path && renderCreate?.(node.path)}
        {branch(node.children ?? [])}
      </details>
    </li> : <li key={node.path}>
      <div className={cn("ar-tree-file-row", current === node.path && "is-selected")}>
        <button type="button" className="ar-tree-file" aria-pressed={current === node.path}
          aria-label={`打开 ${node.path}`} title={node.path} onClick={() => onSelect(node.path)}>
          <FileText size={13} />
          <span>{node.path === "SKILL.md" ? "主说明" : node.name}</span>
          {node.path === "SKILL.md" && <small>SKILL.md</small>}
          {node.path in drafts && <i className="ar-draft-dot" aria-label="未保存" />}
        </button>
        {node.path !== "SKILL.md" && onMenu && <button type="button" className="ar-icon ar-row-menu"
          data-skill-menu-trigger aria-label={`操作文件 ${node.path}`} title="更多操作"
          onClick={(event) => onMenu(
            { kind: "file", skillId, skillName: "", path: node.path, version: node.version, roles: [] },
            event.currentTarget,
          )}><MoreHorizontal size={13} /></button>}
      </div>
    </li>)}
  </ul>;
  return <nav className="ar-file-tree" aria-label="Skill 文件目录">{branch(nodes)}</nav>;
}

function SkillInfo({ skill, detail }: { skill: ProjectSkillSummary; detail?: ProjectSkillDetail }) {
  return <details className="ar-info">
    <summary aria-label="Skill 详情" title="Skill 详情"><Info size={15} /></summary>
    <div>
      <strong>{skill.name}</strong>
      <p>{skill.description}</p>
      <dl>
        <dt>来源</dt>
        <dd>{skill.sourceDirectory ? `导入目录：${skill.sourceDirectory}` : "全局库中新建"}</dd>
        <dt>文件</dt>
        <dd>{detail ? detail.fileCount : skill.fileCount} 个</dd>
        <dt>使用者（仅当前项目）</dt>
        <dd>{roleNames(skill.roles)}</dd>
      </dl>
    </div>
  </details>;
}

function InlineCreate({ folder, onCancel, onCreate }: {
  folder: string;
  onCancel(): void;
  onCreate(name: string): Promise<void>;
}) {
  const [name, setName] = useState(""), [error, setError] = useState(""), [saving, setSaving] = useState(false);
  return <form className="ar-inline-create" aria-label={folder ? `在 ${folder} 新建文件` : "新建文件"}
    onSubmit={async (event) => {
      event.preventDefault();
      setError(""); setSaving(true);
      try { await onCreate(name.trim()); }
      catch (failure) { setError(errorText(failure)); }
      finally { setSaving(false); }
    }}>
    <div>
      <input autoFocus aria-label="新文件名称" placeholder={folder ? "notes.md" : "references/notes.md"}
        title="可使用目录/文件名创建子目录" value={name}
        onChange={(event) => { setName(event.target.value); setError(""); }} required />
      <button type="submit" className="ar-icon" aria-label="创建文件" title="创建" disabled={saving}><Plus size={13} /></button>
      <button type="button" className="ar-icon" aria-label="取消新建文件" onClick={onCancel}><X size={13} /></button>
    </div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function SkillsSettings({ enabled }: { enabled: boolean }) {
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
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [mobileFile, setMobileFile] = useState(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);
  const [name, setName] = useState(""), [description, setDescription] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const menuOrigin = useRef<HTMLButtonElement | null>(null);
  const skills = library.data?.skills ?? [];
  const selected = skills.find((skill) => skill.id === selectedId) ?? skills[0];
  const detail = useProjectSkill(enabled && selected ? selected.id : null);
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
    if (!selectedId && skills[0]) setSelectedId(skills[0].id);
    else if (selectedId && skills.length && !skills.some((skill) => skill.id === selectedId))
      setSelectedId(skills[0]!.id);
  }, [skills, selectedId]);
  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(""), 3200);
    return () => clearTimeout(timeout);
  }, [message]);
  useEffect(() => {
    if (!menu) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest("[data-skill-menu], [data-skill-menu-trigger]"))
        setMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault(); event.stopPropagation();
      setMenu(null); restoreFocus();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", outside); window.removeEventListener("keydown", escape, true); };
  }, [menu]);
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
    const rect = trigger.getBoundingClientRect();
    menuOrigin.current = trigger;
    setMenu({
      target: { ...target, dirty },
      trigger,
      x: Math.max(12, Math.min(rect.right - 165, window.innerWidth - 177)),
      y: Math.max(12, Math.min(rect.bottom + 4, window.innerHeight - 60)),
    });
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
      setMessage(`${currentPath} 已保存`);
    } catch (failure) {
      setError(errorText(failure));
      if (failure instanceof ApiError && failure.status === 409) await refresh();
    }
  };
  const createFile = async (skillId: string, folder: string, name: string) => {
    const path = [folder, name].filter(Boolean).join("/");
    await api<SkillFileView>(`/api/agent-resources/skills/${skillId}/files`, { path, content: "" });
    await refresh();
    setFile(skillId, path);
    setEditing(true);
    setMobileFile(true);
    setMessage(`${path} 已创建`);
  };
  const createSkill = async (event: React.FormEvent) => {
    event.preventDefault(); setError("");
    try {
      const created = await api<ProjectSkillSummary>("/api/agent-resources/skills", {
        name: name.trim(), description: description.trim(),
      });
      await refresh();
      setSelectedId(created.id);
      setAdding(false); setName(""); setDescription("");
      setMessage(`${created.name} 已加入全局 Skills`);
    } catch (failure) { setError(errorText(failure)); }
  };
  const chooseDirectory = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget, chosen = Array.from(input.files ?? []);
    input.value = "";
    if (!chosen.length) return;
    setImporting(true); setError("");
    try {
      const roots = new Set(chosen.map((file) => file.webkitRelativePath.split("/")[0]));
      if (roots.size !== 1 || chosen.some((file) => !file.webkitRelativePath.includes("/")))
        throw new Error("请选择一个包含 SKILL.md 的 Skill 文件夹");
      const files = await Promise.all(chosen.map(async (file) => {
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
          reader.onerror = () => reject(new Error(`无法读取 ${file.name}`));
          reader.readAsDataURL(file);
        });
        return { path: file.webkitRelativePath, data };
      }));
      if (!files.some((file) => file.path.endsWith("/SKILL.md")))
        throw new Error("所选目录的根目录需要包含 SKILL.md");
      const imported = await api<ProjectSkillSummary>("/api/agent-resources/import", { files });
      await refresh();
      setSelectedId(imported.id);
      setMessage(`${imported.name} 已导入`);
    } catch (failure) { setError(errorText(failure)); }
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
        setMessage(result.cleanup.ok ? `${deleting.name} 已删除` : result.cleanup.message!);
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
        setMessage(result.cleanup.ok ? `${deleting.path} 已删除` : result.cleanup.message!);
      }
    } catch (failure) {
      setError(errorText(failure));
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
      全局 Skills 读取失败：{library.error.message}
      <button type="button" onClick={() => void library.refetch()}>重新读取</button>
    </div>;
  if (!library.data) return <p className="ar-state" role="status">正在读取全局 Skills…</p>;
  return <div className={cn("ar-project-skills", (mobileFile || adding) && "ar-mobile-file-open")}>
    <input ref={picker} type="file" multiple hidden style={{ display: "none" }}
      {...{ webkitdirectory: "", directory: "" }} aria-label="Skill 目录选择器" onChange={chooseDirectory} />
    <header className="ar-page-toolbar">
      <h3>全局 Skills</h3>
      <span>{skills.length} 个 Skill</span>
    </header>
    <p>此库由同一系统用户的 PiDone 项目共享；新建或导入不会自动分配。新增文件或编辑内容会影响所有使用此 Skill 的项目。</p>
    {library.data.migrationWarnings?.map((warning) => <p role="alert" key={warning}>{warning}</p>)}
    <div className="ar-project-library">
      <aside className="ar-explorer">
        <label className="ar-search"><Search size={14} />
          <input aria-label="搜索全局 Skills" placeholder="搜索 Skills" value={search}
            onChange={(event) => setSearch(event.target.value)} />
        </label>
        <div className="ar-explorer-list">
          {visible.map((skill) => {
            const expanded = selected?.id === skill.id && !adding;
            const modified = Object.keys(drafts).some((key) => key.startsWith(`${skill.id}\u0000`));
            return <div className="ar-directory" key={skill.id}>
              <div className={cn("ar-directory-heading", selected?.id === skill.id && "is-selected")}>
                <button type="button" className="ar-directory-name" aria-expanded={expanded}
                  title={skill.description} onClick={() => {
                    setSelectedId(skill.id); setEditing(false); setCreating(null); setSearch("");
                  }}>
                  {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <Folder size={14} /><span>{skill.name}</span>
                  {modified && <i className="ar-draft-dot" aria-label="有未保存草稿" />}
                </button>
                <div className="ar-directory-actions">
                  <button type="button" className="ar-icon" aria-label={`在 ${skill.name} 新建文件`}
                    title="在此 Skill 新建文件" onClick={() => {
                      setSelectedId(skill.id); setCreating({ skillId: skill.id, folder: "" });
                    }}><Plus size={13} /></button>
                  <button type="button" className="ar-icon ar-row-menu" data-skill-menu-trigger
                    aria-label={`操作 Skill ${skill.name}`} title="更多操作" onClick={(event) =>
                      openMenu({
                        kind: "skill", skillId: skill.id, name: skill.name,
                        version: detail.data?.id === skill.id ? detail.data.contentVersion : skill.contentVersion,
                        roles: skill.roles, sourceDirectory: skill.sourceDirectory,
                      }, event.currentTarget)}><MoreHorizontal size={14} /></button>
                </div>
              </div>
              {expanded && detail.data?.id === skill.id && <>
                {creating?.skillId === skill.id && creating.folder === "" &&
                  <InlineCreate folder="" onCancel={() => setCreating(null)}
                    onCreate={async (file) => { await createFile(skill.id, "", file); }} />}
                <FileTree nodes={detail.data.tree.children ?? []} current={currentPath}
                  skillId={skill.id} drafts={childDrafts(drafts, skill.id)}
                  createFolder={creating?.skillId === skill.id ? creating.folder : null}
                  renderCreate={(folder) => <InlineCreate folder={folder}
                    onCancel={() => setCreating(null)}
                    onCreate={async (file) => { await createFile(skill.id, folder, file); }} />}
                  onSelect={(path) => { setFile(skill.id, path); setMobileFile(true); }}
                  onCreate={(folder) => setCreating({ skillId: skill.id, folder })}
                  onMenu={(target, trigger) => openMenu(
                    target.kind === "skill" ? target : { ...target, skillName: skill.name },
                    trigger,
                  )} />
              </>}
            </div>;
          })}
          {!visible.length && <p className="ar-explorer-empty">
            {skills.length ? "没有匹配的 Skill。" : "全局库中还没有 Skills，可从下方新建或导入目录。"}
          </p>}
        </div>
        {error && !deleting && (adding || importing || !selected) &&
          <p className="ar-import-error" role="alert">{error}</p>}
        <footer className="ar-explorer-actions">
          <button type="button" aria-label="新建 Skill" disabled={importing}
            onClick={() => { setAdding(true); setError(""); }}><Plus size={13} />新建 Skill</button>
          <button type="button" aria-label="选择 Skill 目录导入" disabled={importing}
            onClick={() => { setError(""); picker.current?.click(); }}>
            <FolderInput size={13} />{importing ? "导入中…" : "导入目录"}
          </button>
        </footer>
      </aside>
      {adding ? <form className="ar-add-form" onSubmit={createSkill}>
        <h3>新建 Skill</h3>
        <label>名称<input autoFocus aria-label="Skill 名称" value={name}
          onChange={(event) => setName(event.target.value)} placeholder="例如 api-conventions" required /></label>
        <label>描述<input aria-label="Skill 描述" value={description}
          onChange={(event) => setDescription(event.target.value)} placeholder="说明何时使用这个 Skill" required /></label>
        {error && <p className="ar-import-error" role="alert">{error}</p>}
        <footer>
          <Button type="submit" variant="primary" size="small">创建</Button>
          <button type="button" onClick={() => { setAdding(false); setError(""); }}>取消</button>
        </footer>
      </form>
      : selected ? <section className="ar-file-editor">
        <header className="ar-file-toolbar">
          <button type="button" className="ar-icon ar-mobile-back" aria-label="返回 Skill 目录"
            onClick={backToDirectory}><ArrowLeft size={15} /></button>
          <span className="ar-file-path" title={`${selected.name}/${currentPath}`}>
            {currentPath}{dirty && <i aria-label="有未保存的修改" />}
          </span>
          <div>
            {!file.data?.binary && <>
              <button type="button" onClick={() => setEditing(!editing)}>{editing ? "预览" : "编辑"}</button>
              {editing && <Button type="button" variant="primary" size="small" disabled={!dirty}
                onClick={() => void save()}>保存</Button>}
            </>}
            <SkillInfo skill={selected} detail={detail.data} />
          </div>
        </header>
        {error && <p className="ar-editor-error" role="alert">{error}
          <button type="button" onClick={() => setError("")} aria-label="关闭错误">×</button></p>}
        {file.isPending && <p className="ar-state" role="status">正在读取文件…</p>}
        {file.error && <div className="ar-state error" role="alert">
          文件读取失败：{file.error.message}
          <button type="button" onClick={() => void file.refetch()}>重新读取</button>
        </div>}
        {file.data && (editing && !file.data.binary
          ? <textarea key={draftKey(selected.id, currentPath)} autoFocus className="ar-body-input"
              spellCheck={false} aria-label={`${selected.name}/${currentPath} 内容`}
              value={value} onChange={(event) => setDraft(selected.id, currentPath, event.target.value)} />
          : <SkillContent path={currentPath} file={{ ...file.data, content: value }} />)}
      </section>
      : <div className="ar-empty-library">
        <Folder size={26} />
        <h3>全局库中还没有 Skills</h3>
        <p>从左侧新建一个最小 Skill，或导入已有目录。资源维护不需要先配置模型。</p>
      </div>}
    </div>
    {menu && <div role="menu" aria-label="Skill 操作" className="ar-context-menu" data-skill-menu
      style={{ left: menu.x, top: menu.y }} onKeyDown={(event) => {
        if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) event.preventDefault();
        if (event.key === "Tab") setMenu(null);
      }}>
      <button autoFocus type="button" role="menuitem" onClick={() => {
        setDeleting(menu.target); setMenu(null);
      }}><Trash2 size={14} />{menu.target.kind === "skill" ? "删除 Skill" : menu.target.kind === "folder" ? "删除目录" : "删除文件"}</button>
    </div>}
    <DeleteConfirmation target={deleting} onClose={() => setDeleting(null)}
      onConfirm={confirmDelete} restoreFocus={restoreFocus} />
    {message && <div className="ar-toast" role="status">{message}</div>}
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
  if (!target) return null;
  const isSkill = target.kind === "skill";
  const name = isSkill ? target.name : target.path.split("/").at(-1)!;
  const action = isSkill ? "删除 Skill" : target.kind === "folder" ? "删除目录" : "删除文件";
  return <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="ar-delete-overlay" />
      <Dialog.Content className="ar-delete-dialog" onCloseAutoFocus={(event) => {
        event.preventDefault(); restoreFocus();
      }}>
        <Dialog.Title>{action}「{name}」？</Dialog.Title>
        <Dialog.Description asChild>
          <div className="ar-delete-description">
            {isSkill ? <>
              <p>将从全局库永久删除此 Skill 及全部文件，所有项目都将无法列出或使用它；重新导入也不会恢复旧分配。</p>
              <p>当前项目的使用者：{roleNames(target.roles)}。其他项目的使用者未在此列出。</p>
              {target.sourceDirectory && <p className="ar-delete-source">导入来源目录会保留。</p>}
            </> : <>
              <p className="ar-delete-path">{target.skillName}/{target.path}</p>
              <p>{target.kind === "folder" ? "将永久删除该目录及其中的全部文件。" : "将从全局 Skill 中永久删除这个文件。"}</p>
            </>}
            <p>删除影响所有项目，删除后无法从工作台恢复。</p>
            {target.dirty && <p>包含未保存的修改。</p>}
          </div>
        </Dialog.Description>
        <footer>
          <Button autoFocus type="button" variant="outline" size="small" onClick={onClose}>取消</Button>
          <Button type="button" variant="primary" size="small" className="ar-delete-action"
            onClick={onConfirm}>{action}</Button>
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function AgentSettings({ enabled }: { enabled: boolean }) {
  const library = useAgentResources(enabled), client = useQueryClient();
  const [selection, setSelection] = useState<Role | null>(null);
  const [instruction, setInstruction] = useState<Role | null>(null);
  const [projectOpen, setProjectOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(""), 3200);
    return () => clearTimeout(timeout);
  }, [message]);
  if (library.error)
    return <div className="ar-state error" role="alert">Agent 资源读取失败：{library.error.message}</div>;
  if (!library.data) return <p className="ar-state" role="status">正在读取 Agent 资源…</p>;
  const roles = library.data.roles;
  const role = (id: Role) => roles.find((value) => value.role === id)!;
  const skill = (id: string) => library.data!.skills.find((value) => value.id === id);
  return <div className="ar-agent-page">
    <header className="ar-page-toolbar">
      <h3>Agent</h3>
      <button type="button" aria-label="查看项目通用指令" onClick={() => setProjectOpen(true)}>项目指令</button>
    </header>
    <p>Skill 选择和角色指令仅保存在当前项目，各角色分别配置。</p>
    {library.data.migrationWarnings?.map((warning) => <p role="alert" key={warning}>{warning}</p>)}
    {error && <p className="ar-import-error" role="alert">{error}</p>}
    <div className="ar-team-columns">
      {roleList.map((entry) => <section className="ar-team-role" key={entry.id}>
        <header><Avatar seed={entry.name} small /><h3>{entry.name}</h3></header>
        <div className="ar-group-heading">
          <strong>Skills</strong>
          <button type="button" aria-label={`为 ${entry.name} 选择 Skills`}
            onClick={() => { setSelection(entry.id); setError(""); }}>选择</button>
        </div>
        <div className="ar-role-skills">
          {role(entry.id).skillIds.map((id) => skill(id) && <button type="button" key={id}
            onClick={() => { setSelection(entry.id); setError(""); }}>{skill(id)!.name}</button>)}
          {!role(entry.id).skillIds.length && <small>没有选择额外 Skills</small>}
        </div>
        <button type="button" className="ar-agent-instructions"
          aria-label={`编辑 ${entry.name} 角色指令`} onClick={() => { setInstruction(entry.id); setError(""); }}>
          <FileText size={14} />
          <span>角色指令<small>AGENTS.md</small></span>
          <ChevronRight size={13} />
        </button>
        {entry.id === "worker" && <p className="ar-role-note">所有 Worker 共用这一列。</p>}
      </section>)}
    </div>
    {selection && <SkillSelection role={selection} roles={roles} library={library.data}
      onClose={() => setSelection(null)}
      onSaved={async (text) => {
        await client.invalidateQueries({ queryKey: ["agent-resources"] });
        if (text) setMessage(text);
      }} />}
    {instruction && <InstructionEditor role={instruction} config={role(instruction)}
      onClose={() => setInstruction(null)}
      onSaved={async (text) => {
        await client.invalidateQueries({ queryKey: ["agent-resources"] });
        setMessage(text);
      }} />}
    {projectOpen && <ProjectInstructions onClose={() => setProjectOpen(false)} />}
    {message && <div className="ar-toast" role="status">{message}</div>}
  </div>;
}

function SkillSelection({ role, roles, library, onClose, onSaved }: {
  role: Role;
  roles: RoleResourcesView[];
  library: AgentResourcesView;
  onClose(): void;
  onSaved(message?: string): Promise<void>;
}) {
  const current = roles.find((value) => value.role === role)!;
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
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
      setError(errorText(failure));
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
      <Dialog.Content className="ar-selection-dialog" aria-label={`${roleList.find((item) => item.id === role)!.name} Skills`}>
        <Dialog.Title>{roleList.find((item) => item.id === role)!.name} · Skills</Dialog.Title>
        <Dialog.Description>为当前项目的角色选择整个全局 Skill；取消选择不会删除全局目录。</Dialog.Description>
        <label className="ar-search"><Search size={14} />
          <input aria-label="搜索可选 Skills" placeholder="搜索 Skills" value={search}
            onChange={(event) => setSearch(event.target.value)} />
        </label>
        <div className="ar-selection-list">
          {filtered.map((skill) => <div key={skill.id}>
            <input type="checkbox" checked={isSelected(skill.id)} disabled={busy === skill.id}
              aria-label={`${roleList.find((item) => item.id === role)!.name} 选择 ${skill.name}`}
              onChange={(event) => void toggle(skill.id, event.target.checked, skill.selectionVersion)} />
            <button type="button" className="ar-selection-copy" onClick={() => setPreview(skill.id)}>
              <strong>{skill.name}</strong><small>{skill.description}</small>
            </button>
            <button type="button" className="ar-icon" aria-label={`预览 ${skill.name}`}
              onClick={() => setPreview(skill.id)}><ChevronRight size={14} /></button>
          </div>)}
          {!filtered.length && <p className="ar-selection-empty">
            {library.skills.length ? "没有匹配的 Skill。" : "项目中还没有 Skills，可先到 Skills 中新建或导入目录。"}
          </p>}
        </div>
        {error && <p className="ar-import-error" role="alert">{error}</p>}
        <footer><span>已选 {selectedCount}</span>
          <Button type="button" variant="primary" size="small" onClick={onClose}>完成</Button>
        </footer>
        {preview && <SkillPreview skillId={preview} onClose={() => setPreview(null)} />}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function SkillPreview({ skillId, onClose }: { skillId: string; onClose(): void }) {
  const detail = useProjectSkill(skillId);
  const [path, setPath] = useState("SKILL.md");
  const file = useSkillFile(skillId, path);
  if (detail.error || file.error)
    return <div className="ar-preview" role="dialog" aria-label="Skill 预览">
      <header>
        <Button type="button" variant="outline" size="small" onClick={onClose}>关闭预览</Button>
        <span>该 Skill 已不可用</span>
      </header>
      <div className="ar-state error" role="alert">
        该全局 Skill 已被删除或无法读取，请返回选择列表。
        <button type="button" onClick={onClose}>返回选择</button>
      </div>
    </div>;
  return <div className="ar-preview" role="dialog" aria-label="Skill 预览">
    <header>
      <Button type="button" variant="outline" size="small" onClick={onClose}>关闭预览</Button>
      <span>{detail.data?.name}</span>
    </header>
    <div>
      <aside>{detail.data && <FileTree nodes={detail.data.tree.children ?? []} current={path}
        skillId={skillId} drafts={{}} onSelect={setPath} />}</aside>
      <section>
        <strong className="ar-file-path">{path}</strong>
        {file.data ? <SkillContent path={path} file={file.data} />
          : <p className="ar-state" role="status">正在读取…</p>}
      </section>
    </div>
  </div>;
}

function InstructionEditor({ role, config, onClose, onSaved }: {
  role: Role;
  config: RoleResourcesView;
  onClose(): void;
  onSaved(message: string): Promise<void>;
}) {
  const [draft, setDraft] = useState(config.instruction);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dirty = draft !== config.instruction;
  const save = async () => {
    setSaving(true); setError("");
    try {
      await api(`/api/agent-resources/roles/${role}/instructions`, {
        content: draft, expectedVersion: config.instructionVersion,
      });
      await onSaved(`${roleList.find((item) => item.id === role)!.name} 角色指令已保存`);
      setEditing(false);
    } catch (failure) { setError(errorText(failure)); }
    finally { setSaving(false); }
  };
  return <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="ar-delete-overlay" />
      <Dialog.Content className="ar-instruction-dialog">
        <Dialog.Title>{roleList.find((item) => item.id === role)!.name} · 角色指令</Dialog.Title>
        <Dialog.Description>作为该角色的补充指令随每次模型调用生效；空内容表示无额外补充。AGENTS.md 是辅助文件名。</Dialog.Description>
        <div className="ar-file-toolbar">
          <span className="ar-file-path">AGENTS.md{dirty && <i aria-label="有未保存的修改" />}</span>
          <div>
            <button type="button" onClick={() => setEditing(!editing)}>{editing ? "预览" : "编辑"}</button>
            {editing && <Button type="button" variant="primary" size="small"
              disabled={!dirty || saving} onClick={() => void save()}>{saving ? "保存中…" : "保存"}</Button>}
          </div>
        </div>
        {error && <p className="ar-import-error" role="alert">{error}</p>}
        {editing ? <textarea autoFocus className="ar-body-input" spellCheck={false}
          aria-label={`${roleList.find((item) => item.id === role)!.name} 角色指令`}
          value={draft} onChange={(event) => setDraft(event.target.value)} />
          : <div className="ar-markdown">
            {draft.trim() ? <ReactMarkdown>{draft}</ReactMarkdown> : <p>尚无额外角色指令。</p>}
          </div>}
        <footer><Button type="button" variant="outline" size="small" onClick={onClose}>关闭</Button></footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function ProjectInstructions({ onClose }: { onClose(): void }) {
  const library = useAgentResources(true);
  const project = library.data?.projectInstructions;
  return <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="ar-delete-overlay" />
      <Dialog.Content className="ar-instruction-dialog">
        <Dialog.Title>项目通用指令</Dialog.Title>
        <Dialog.Description>
          {project?.path ? "来自当前项目的 AGENTS.md 或 CLAUDE.md；三个角色共同读取。" : "当前项目没有通用指令文件。"}
        </Dialog.Description>
        <div className="ar-markdown">
          {project?.content.trim()
            ? <ReactMarkdown>{project.content}</ReactMarkdown>
            : <p>未找到项目通用指令。</p>}
        </div>
        <footer><Button type="button" variant="outline" size="small" onClick={onClose}>关闭</Button></footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export { SkillsSettings, AgentSettings };
