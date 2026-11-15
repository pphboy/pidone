import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Bell, Bot, Cpu, ChevronRight, Plus, Settings, Sparkles, Trash2, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, useModelSettings } from "../api";
import { Button } from "./ui";
import { NotificationSettings } from "./notification-settings";
import { TrashSettings } from "./trash-settings";
import { AgentSettings, SkillsSettings } from "./agent-resources";
import type { ModelAssignments, ModelConnection, ModelSave, ModelSettings, ModelTest } from "../../shared/model-settings";
import type { Role } from "../../shared/contracts";
import "./model-settings.css";

const roles: { id: Role; name: string; description: string }[] = [
  { id: "main", name: "Main", description: "理解需求与确认目标" },
  { id: "taskLead", name: "TaskLead", description: "拆解任务与组织协作" },
  { id: "worker", name: "Worker", description: "所有 Worker 共用此设置" },
];
type Editor = { id?: string; target?: Role | "default"; revision: number };
type Category = "models" | "skills" | "agent" | "notifications" | "trash";
const categories = [
  { id: "models", name: "模型", icon: Cpu },
  { id: "skills", name: "Skills", icon: Sparkles },
  { id: "agent", name: "Agent", icon: Bot },
  { id: "notifications", name: "通知", icon: Bell },
  { id: "trash", name: "回收站", icon: Trash2 },
] as const;
const Context = createContext<{
  query: ReturnType<typeof useModelSettings>; open: boolean; setOpen(open: boolean): void;
  openSettings(anchor?: HTMLElement): void; opener: React.RefObject<HTMLElement | null>;
} | null>(null);
export const useModelConfiguration = () => useContext(Context)!;

export function ModelSettingsProvider({ children }: { children: React.ReactNode }) {
  const query = useModelSettings(), client = useQueryClient();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => { void client.invalidateQueries({ queryKey: ["main-settings"] }); }, [query.data?.revision, client]);
  const openSettings = (anchor?: HTMLElement) => {
    opener.current = anchor ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setOpen(true); void query.refetch();
  };
  return <Context.Provider value={{ query, open, setOpen, openSettings, opener }}>{children}<ModelSettingsDialog /></Context.Provider>;
}
export function ModelSettingsButton() {
  const { openSettings } = useModelConfiguration();
  return <button type="button" className="model-settings-trigger" data-model-settings-trigger aria-label="设置" title="设置"
    onClick={(event) => openSettings(event.currentTarget)}><Settings size={16} /></button>;
}
export function ModelSetupNotice() {
  const { query, openSettings } = useModelConfiguration();
  if (query.isPending || (query.data?.effective.main.configured && !query.error)) return null;
  return <div className="model-settings-notice" role="status"><Cpu size={15} /><span>{query.error ? `模型配置读取失败：${query.error.message}` : "配置一个默认模型，即可开始对话与任务。"}</span>
    <button type="button" onClick={(event) => openSettings(event.currentTarget)}>配置模型</button></div>;
}

function ModelPicker({ target, settings, disabled, onChange }: {
  target: Role | "default"; settings: ModelSettings; disabled: boolean;
  onChange(target: Role | "default", value: string): void;
}) {
  const value = target === "default" ? settings.defaultModelId ?? "" : settings.roles[target] ?? "";
  const name = target === "default" ? "默认模型" : roles.find((role) => role.id === target)!.name + " 模型";
  const legacy = settings.source === "legacy";
  return <select aria-label={name} value={value} disabled={disabled || !settings.defaultModelId} onChange={(event) => onChange(target, event.target.value)}>
    {target !== "default" && <option value="">{legacy ? settings.effective[target].model ?? "尚未配置模型" : "使用默认模型"}</option>}
    {target === "default" && !settings.defaultModelId && <option value="">{legacy ? "沿用既有 Pi 配置" : "尚未配置模型"}</option>}
    {settings.models.map((model) => {
      const duplicate = settings.models.some((other) => other.id !== model.id && other.protocol === model.protocol && other.modelId === model.modelId);
      return <option key={model.id} value={model.id}>{model.modelId} · {model.protocol === "anthropic" ? "Anthropic" : "OpenAI"}{duplicate ? ` · ${model.baseUrl}` : ""}</option>;
    })}
    <option value="__add">添加其他模型…</option>
  </select>;
}
function ModelSettingsDialog() {
  const { query, open, setOpen, opener } = useModelConfiguration(), client = useQueryClient();
  const [selected, setSelected] = useState<Editor | null>(null), [saving, setSaving] = useState(false),
    [assigning, setAssigning] = useState(false), [error, setError] = useState("");
  const library = useRef<HTMLElement>(null);
  const [active, setActive] = useState<Category>("models");
  const [vertical, setVertical] = useState(() => window.matchMedia("(min-width:701px)").matches);
  const categoryButtons = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    const media = window.matchMedia("(min-width:701px)");
    const update = () => setVertical(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const settings = query.data;
  const editor = selected;
  useEffect(() => {
    if (!open) { setSelected(null); setError(""); setActive("models"); }
    else if (settings && !settings.defaultModelId) setSelected((current) => current ?? { target: "default", revision: settings.revision });
  }, [open, settings?.defaultModelId, settings?.revision]);
  const accept = (value: ModelSettings) => {
    client.setQueryData(["model-settings"], value);
    void client.invalidateQueries({ queryKey: ["main-settings"] });
  };
  const choose = async (target: Role | "default", id: string) => {
    if (!settings || editor) return;
    setError("");
    if (id === "__add") { setSelected({ target, revision: settings.revision }); return; }
    setAssigning(true);
    const patch: ModelAssignments = target === "default" ? { expectedRevision: settings.revision, defaultModelId: id }
      : { expectedRevision: settings.revision, roles: { [target]: id || null } };
    try { accept(await api<ModelSettings>("/api/model-settings", patch)); }
    catch (error) {
      setError((error as Error).message);
      if (error instanceof ApiError && error.status === 409) void query.refetch();
    } finally { setAssigning(false); }
  };
  const save = async (input: ModelSave) => {
    setSaving(true);
    try {
      const result = await api<ModelSettings>("/api/models", input);
      accept(result); setSelected(null);
      if (active === "models") requestAnimationFrame(() => library.current?.querySelector<HTMLButtonElement>(".model-settings-library-list button")?.focus());
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) void query.refetch();
      throw error;
    } finally { setSaving(false); }
  };
  return <Dialog.Root open={open} onOpenChange={(value) => { if (!saving) setOpen(value); }}><Dialog.Portal>
    <Dialog.Overlay className="model-settings-overlay" />
    <Dialog.Content className="model-settings-dialog" data-active-category={active} onEscapeKeyDown={(event) => { if (saving) event.preventDefault(); }}
      onInteractOutside={(event) => { if (saving) event.preventDefault(); }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        const target = opener.current;
        if (target?.isConnected && target.getClientRects().length) target.focus();
        else document.querySelector<HTMLButtonElement>("[data-model-settings-trigger]")?.focus();
      }}>
      <header className="model-settings-heading"><div><Dialog.Title>设置</Dialog.Title><Dialog.Description className="sr-only">模型、项目 Skills、Agent 角色资源、任务提醒与回收站设置，按 Escape 关闭。</Dialog.Description></div>
        <Dialog.Close asChild><Button type="button" disabled={saving} aria-label="关闭设置" title="关闭"><X size={18} /></Button></Dialog.Close></header>
      <div className="settings-body">
        <nav className="settings-nav" role="tablist" aria-label="设置分类" aria-orientation={vertical ? "vertical" : "horizontal"}>
          {categories.map((category, index) => <button type="button" role="tab" key={category.id} id={`settings-tab-${category.id}`}
            aria-controls={`settings-panel-${category.id}`} aria-selected={active === category.id} tabIndex={active === category.id ? 0 : -1}
            ref={(element) => { categoryButtons.current[index] = element; }} onClick={() => setActive(category.id)}
            onKeyDown={(event) => {
              const forward = vertical ? "ArrowDown" : "ArrowRight",
                backward = vertical ? "ArrowUp" : "ArrowLeft";
              if (![forward, backward, "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === "Home" ? 0
                : event.key === "End" ? categories.length - 1
                : (index + (event.key === forward ? 1 : -1) + categories.length) % categories.length;
              setActive(categories[next]!.id); categoryButtons.current[next]?.focus();
            }}><category.icon size={15} /><span>{category.name}</span></button>)}
        </nav>
        <div className="settings-content">
          <section role="tabpanel" className="settings-panel" id="settings-panel-models" aria-labelledby="settings-tab-models" hidden={active !== "models"}>
            <p className="model-settings-scope">此设备上，你的所有 PiDone 项目共用模型配置。</p>
            {query.error && <div className="model-settings-error" role="alert">读取失败：{query.error.message} <button onClick={() => void query.refetch()}>重新读取</button></div>}
            {!settings ? <p className="model-settings-loading" role="status">{query.isPending ? "正在读取模型设置…" : "请重新读取模型设置。"}</p> : <div className="model-settings-columns">
              <section className="model-settings-library" ref={library} aria-label="模型库">
                {editor ? <ModelForm key={editor.id ?? `new-${editor.target ?? "library"}`} editor={editor}
                  existing={settings.models.find((model) => model.id === editor.id)} saving={saving} onSave={save}
                  onCancel={settings.defaultModelId ? () => setSelected(null) : undefined} /> : <>
                  <div className="model-settings-section-title"><h3>已配置模型</h3><span>{settings.models.length}</span></div>
                  <div className="model-settings-library-list">{settings.models.map((model) => <button key={model.id} type="button"
                    onClick={() => { setError(""); setSelected({ id: model.id, revision: settings.revision }); }}>
                    <Cpu size={17} /><span><strong>{model.modelId}</strong><small title={model.baseUrl}>{model.protocol === "anthropic" ? "Anthropic" : "OpenAI"} · {model.baseUrl.replace(/^https?:\/\//, "")}</small></span><ChevronRight size={14} />
                  </button>)}</div>
                  <button type="button" className="model-settings-add" onClick={() => { setError(""); setSelected({ revision: settings.revision }); }}><Plus size={14} />添加模型</button>
                </>}
              </section>
              <section className="model-settings-assignment">
                <fieldset disabled={assigning || !!editor || !!query.error}>
                  <legend>模型分配</legend>
                  <p>{settings.source === "legacy" ? "当前沿用既有 Pi 配置；保存默认模型后，所有项目改用全局配置。" : "未单独指定的角色使用默认模型。"}</p>
                  <div className="model-settings-assignment-row is-default"><strong>默认模型</strong><ModelPicker target="default" settings={settings} disabled={assigning || !!editor || !!query.error} onChange={choose} /></div>
                  {roles.map((role) => <div className={`model-settings-assignment-row${settings.roles[role.id] ? " is-overridden" : ""}`} key={role.id}>
                    <div title={role.description}><strong>{role.name}</strong>{settings.roles[role.id] && <span className="model-settings-override">单独指定</span>}</div>
                    <ModelPicker target={role.id} settings={settings} disabled={assigning || !!editor || !!query.error} onChange={choose} />
                  </div>)}
                </fieldset>
                {error && <p className="model-settings-error" role="alert">{error}</p>}
                <footer className="model-settings-complete"><small>{assigning ? "正在保存角色选择…" : editor ? "保存或取消模型后可修改分配。" : "角色选择后自动保存；后续新调用生效。"}</small>
                  {!editor && <Button type="button" variant="primary" size="small" disabled={assigning} onClick={() => setOpen(false)}>完成</Button>}
                </footer>
              </section>
            </div>}
          </section>
          <section role="tabpanel" className="settings-panel settings-skills" id="settings-panel-skills" aria-labelledby="settings-tab-skills" hidden={active !== "skills"}>
            <SkillsSettings enabled={active === "skills"} />
          </section>
          <section role="tabpanel" className="settings-panel settings-agent" id="settings-panel-agent" aria-labelledby="settings-tab-agent" hidden={active !== "agent"}>
            <AgentSettings enabled={active === "agent"} />
          </section>
          <section role="tabpanel" className="settings-panel settings-notifications" id="settings-panel-notifications" aria-labelledby="settings-tab-notifications" hidden={active !== "notifications"}>
            <NotificationSettings />
          </section>
          <section role="tabpanel" className="settings-panel settings-trash" id="settings-panel-trash" aria-labelledby="settings-tab-trash" hidden={active !== "trash"}>
            <TrashSettings enabled={active === "trash"} />
          </section>
        </div>
      </div>
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}

function ModelForm({ editor, existing, saving, onSave, onCancel }: {
  editor: Editor; existing?: ModelConnection; saving: boolean;
  onSave(input: ModelSave): Promise<void>; onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<ModelTest>(() => existing ? {
    id: existing.id, protocol: existing.protocol, baseUrl: existing.baseUrl, modelId: existing.modelId,
  } : { protocol: "anthropic", baseUrl: "", modelId: "" });
  const [key, setKey] = useState("");
  const revision = useRef(editor.revision), generation = useRef(0), controller = useRef<AbortController | null>(null);
  const [error, setError] = useState(""), [test, setTest] = useState<{ state: "idle" | "testing" | "success" | "error"; message: string }>({ state: "idle", message: "" });
  useEffect(() => () => { generation.current++; controller.current?.abort(); }, []);
  const resetTest = () => { generation.current++; controller.current?.abort(); setTest({ state: "idle", message: "" }); setError(""); };
  const change = (patch: Partial<ModelTest>) => { resetTest(); setDraft((current) => ({ ...current, ...patch })); };
  const payload = (): ModelTest => ({ ...draft, baseUrl: draft.baseUrl.trim(), modelId: draft.modelId.trim(), ...(key.trim() ? { apiKey: key.trim() } : {}) });
  const connectionTest = async (form: HTMLFormElement) => {
    if (!form.reportValidity()) return;
    resetTest(); const current = ++generation.current;
    const abort = new AbortController(); controller.current = abort;
    setTest({ state: "testing", message: "正在测试连接…" });
    try {
      const result = await api<{ success: boolean; message: string }>("/api/models/test", payload(), { signal: abort.signal });
      if (current === generation.current) setTest({ state: result.success ? "success" : "error", message: result.message });
    } catch (error) {
      if (current === generation.current && !abort.signal.aborted) setTest({ state: "error", message: (error as Error).message });
    }
  };
  return <form className="model-settings-form" onSubmit={async (event) => {
    event.preventDefault(); if (saving || test.state === "testing") return;
    setError("");
    try { await onSave({ ...payload(), expectedRevision: revision.current, assignTo: editor.target }); }
    catch (error) { setError(error instanceof ApiError && error.status === 409
      ? `${error.message}。请取消后重新打开模型，以读取最新配置。` : (error as Error).message); }
  }}>
    <h3>{existing ? "编辑模型" : onCancel ? "添加模型" : "先配置一个默认模型"}</h3>
    <fieldset className="model-settings-fields" disabled={saving}>
      <label>接口类型<select autoFocus aria-label="接口类型" value={draft.protocol} onChange={(event) => change({ protocol: event.target.value as ModelTest["protocol"] })}><option value="anthropic">Anthropic</option><option value="openai">OpenAI</option></select></label>
      <label>API 地址<input aria-label="API 地址" type="url" autoComplete="off" value={draft.baseUrl} onChange={(event) => change({ baseUrl: event.target.value })} placeholder={draft.protocol === "anthropic" ? "https://your-service.example" : "https://your-service.example/v1"} required /><small>填写服务商提供的地址，支持第三方兼容服务。</small></label>
      <label>API Key<input aria-label="API Key" type="password" autoComplete="off" value={key} onChange={(event) => { resetTest(); setKey(event.target.value); }} placeholder={existing?.hasApiKey ? "已保存，留空保留原 Key" : "填写 API Key"} required={!existing?.hasApiKey} /></label>
      <label>模型 ID<input aria-label="模型 ID" autoComplete="off" value={draft.modelId} onChange={(event) => change({ modelId: event.target.value })} placeholder="填写服务商提供的模型 ID" required /></label>
    </fieldset>
    {error && <p className="model-settings-error" role="alert">{error}</p>}
    {test.state !== "idle" && <p className={`model-settings-test-result ${test.state}`} role={test.state === "error" ? "alert" : "status"}>{test.message}</p>}
    <div className="model-settings-form-actions"><Button variant="outline" size="small" type="button" disabled={saving || test.state === "testing"} onClick={(event) => { if (event.currentTarget.form) void connectionTest(event.currentTarget.form); }}>{test.state === "testing" ? "测试中…" : "测试连接"}</Button>
      <Button variant="primary" size="small" type="submit" disabled={saving || test.state === "testing"}>{saving ? "保存中…" : onCancel ? "保存模型" : "保存默认模型"}</Button>
      {onCancel && <button type="button" disabled={saving} onClick={onCancel}>取消</button>}
    </div>
  </form>;
}
