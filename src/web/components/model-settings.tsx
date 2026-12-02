import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Activity, Bell, Bot, Cpu, Download, ChevronRight, Languages, Plus, Settings, Sparkles, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, useModelSettings } from "../api";
import { Button, DialogCloseButton, DialogHeader, Select } from "./ui";
import { useI18n, type LanguagePreference } from "../i18n";
import { commonMessages } from "../i18n/common.messages";
import { settingsMessages } from "../i18n/settings.messages";
import { modelUiMessages as m } from "../i18n/model-ui.messages";
import { getLocale } from "../i18n";
import { presentError } from "../presentation";
import { NotificationSettings } from "./notification-settings";
import { ExportSettings } from "./export-settings";
import { TrashSettings } from "./trash-settings";
import { LogsSettings } from "./logs-settings";
import { AgentSettings, SkillsSettings } from "./agent-resources";
import type { ModelAssignments, ModelConnection, ModelSave, ModelSettings, ModelTest } from "../../shared/model-settings";
import type { Role } from "../../shared/contracts";
import { ModelUsage } from "./model-usage";
import "./model-settings.css";

const roles: { id: Role; name: string; description: "mainDesc" | "leadDesc" | "workerDesc" }[] = [
  { id: "main", name: "Main", description: "mainDesc" },
  { id: "taskLead", name: "TaskLead", description: "leadDesc" },
  { id: "worker", name: "Worker", description: "workerDesc" },
];
type Editor = { id?: string; target?: Role | "default"; revision: number };
type Category = "models" | "skills" | "agent" | "notifications" | "trash" | "logs" | "language" | "export";
const categories = [
  { id: "models", name: "模型", icon: Cpu },
  { id: "skills", name: "Skills", icon: Sparkles },
  { id: "agent", name: "Agent", icon: Bot },
  { id: "notifications", name: "通知", icon: Bell },
  { id: "trash", name: "回收站", icon: Trash2 },
  { id: "logs", name: "日志", icon: Activity },
  { id: "language", name: "语言", icon: Languages },
  { id: "export", icon: Download },
] as const;
const languageChoices = [
  ["auto", "followBrowser"],
  ["zh-CN", "chinese"],
  ["en", "english"],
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
  const { t } = useI18n();
  return <button type="button" className="model-settings-trigger" data-model-settings-trigger aria-label={t(settingsMessages, "settings")} title={t(settingsMessages, "settings")}
    onClick={(event) => openSettings(event.currentTarget)}><Settings size={16} /></button>;
}
export function ModelSetupNotice() {
  const { query, openSettings } = useModelConfiguration();
  const { t } = useI18n();
  if (query.isPending || (query.data?.effective.main.configured && !query.error)) return null;
  return <div className="model-settings-notice" role="status"><Cpu size={15} /><span>{query.error ? t(m, "setupError", { error: presentError(getLocale(), query.error) }) : t(m, "setupNotice")}</span>
    <button type="button" onClick={(event) => openSettings(event.currentTarget)}>{t(m, "configure")}</button></div>;
}

function ModelPicker({ target, settings, disabled, onChange }: {
  target: Role | "default"; settings: ModelSettings; disabled: boolean;
  onChange(target: Role | "default", value: string): void;
}) {
  const { t } = useI18n();
  const value = target === "default" ? settings.defaultModelId ?? "" : settings.roles[target] ?? "";
  const name = target === "default" ? t(m, "defaultModel") : t(m, "roleModel", { role: roles.find((role) => role.id === target)!.name });
  const legacy = settings.source === "legacy";
  const fallback = target === "default"
    ? t(m, legacy ? "legacy" : "unconfigured")
    : legacy ? settings.effective[target].model ?? t(m, "unconfigured") : t(m, "useDefault");
  const options = settings.models.map((model) => {
    const duplicate = settings.models.some((other) => other.id !== model.id && other.protocol === model.protocol && other.modelId === model.modelId);
    const provider = model.protocol === "anthropic" ? "Anthropic" : "OpenAI";
    return { id: model.id, label: `${model.modelId} · ${provider}${duplicate ? ` · ${model.baseUrl}` : ""}` };
  });
  return <Select aria-label={name} title={options.find((option) => option.id === value)?.label ?? fallback} value={value} disabled={disabled || !settings.defaultModelId} onChange={(event) => onChange(target, event.target.value)}>
    {(target !== "default" || !settings.defaultModelId) && <option value="">{fallback}</option>}
    {options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
    <option value="__add"> {t(m, "addOther")}</option>
  </Select>;
}
function ModelSettingsDialog() {
  const { t, preference, setPreference, storageAvailable } = useI18n();
  const selectLanguageWithKeyboard = (event: React.KeyboardEvent<HTMLSelectElement>) => {
    const select = event.currentTarget;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (getComputedStyle(select).appearance !== "base-select" || select.matches(":open")) return;
    // Keep the closed select's native behavior of applying the language immediately.
    const last = languageChoices.length - 1;
    const previous = Math.max(0, select.selectedIndex - 1);
    const next = Math.min(last, select.selectedIndex + 1);
    const indexByKey: Partial<Record<string, number>> = {
      Home: 0, End: last, ArrowUp: previous, ArrowLeft: previous, ArrowDown: next, ArrowRight: next,
    };
    const index = indexByKey[event.key];
    if (index === undefined) return;
    event.preventDefault();
    if (index !== select.selectedIndex) setPreference(languageChoices[index]![0]);
  };
  const { query, open, setOpen, opener } = useModelConfiguration(), client = useQueryClient();
  const [selected, setSelected] = useState<Editor | null>(null), [saving, setSaving] = useState(false),
    [assigning, setAssigning] = useState(false), [error, setError] = useState<unknown>(null);
  const library = useRef<HTMLElement>(null);
  const [active, setActive] = useState<Category>("models");
  const [modelView, setModelView] = useState<"config" | "usage">("config");
  const [vertical, setVertical] = useState(() => window.matchMedia("(min-width:701px)").matches);
  const categoryButtons = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    const capture = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const nested = document.querySelector<HTMLElement>(".ar-delete-dialog, .ar-selection-dialog, .ar-instruction-dialog");
      if (!nested) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const previewDismiss = window.matchMedia("(max-width: 700px)").matches
        ? nested.querySelector<HTMLButtonElement>(".ar-preview [data-preview-dismiss]") : null;
      (previewDismiss ?? nested.querySelector<HTMLButtonElement>("[data-dialog-dismiss]"))?.click();
    };
    document.addEventListener("keydown", capture, true);
    return () => document.removeEventListener("keydown", capture, true);
  }, []);
  useEffect(() => {
    const media = window.matchMedia("(min-width:701px)");
    const update = () => setVertical(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const settings = query.data;
  const editor = selected;
  useEffect(() => {
    if (!open) { setSelected(null); setError(""); setActive("models"); setModelView("config"); }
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
      setError(error);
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
      <DialogHeader className="model-settings-heading" title={<Dialog.Title>{t(settingsMessages, "settings")}</Dialog.Title>}>
        <Dialog.Close asChild>
          <DialogCloseButton disabled={saving} label={t(settingsMessages, "closeSettings")} title={t(settingsMessages, "close")} />
        </Dialog.Close>
      </DialogHeader>
      <Dialog.Description className="sr-only">{t(settingsMessages, "description")}</Dialog.Description>
      <div className="settings-body">
        <nav className="settings-nav" role="tablist" aria-label={t(settingsMessages, "categories")} aria-orientation={vertical ? "vertical" : "horizontal"}>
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
            }}><category.icon size={15} /><span>{category.id === "language" ? t(commonMessages, "language") : t(settingsMessages, category.id)}</span></button>)}
        </nav>
        <div className="settings-content">
          <section role="tabpanel" className="settings-panel" id="settings-panel-models" aria-labelledby="settings-tab-models" hidden={active !== "models"}>
            <div className="model-view-tabs" role="tablist" aria-label={t(settingsMessages, "models")}>
              {(["config", "usage"] as const).map((view) => <button key={view} type="button" role="tab" id={`model-tab-${view}`} aria-controls={`model-panel-${view}`} aria-selected={modelView === view} tabIndex={modelView === view ? 0 : -1} onClick={() => setModelView(view)} onKeyDown={(event) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                event.preventDefault();
                const next = event.key === "Home" ? "config" : event.key === "End" ? "usage" : view === "config" ? "usage" : "config";
                setModelView(next); document.getElementById(`model-tab-${next}`)?.focus();
              }}>{t(m, view)}</button>)}
            </div>
            <div className="model-view-scroll" role="tabpanel" id="model-panel-config" aria-labelledby="model-tab-config" hidden={modelView !== "config"}>
            <p className="model-settings-scope"> {t(m, "scope")}</p>
            {query.error && <div className="model-settings-error" role="alert">{t(m, "readFailed")}{presentError(getLocale(), query.error)} <button onClick={() => void query.refetch()}> {t(m, "retry")}</button></div>}
            {!settings ? <p className="model-settings-loading" role="status">{query.isPending ? t(m, "loading") : t(m, "retrySettings")}</p> : <div className="model-settings-columns">
              <section className="model-settings-library" ref={library} aria-label={t(m, "library")}>
                {editor ? <ModelForm key={editor.id ?? `new-${editor.target ?? "library"}`} editor={editor}
                  existing={settings.models.find((model) => model.id === editor.id)} saving={saving} onSave={save}
                  onCancel={settings.defaultModelId ? () => setSelected(null) : undefined} /> : <>
                  <div className="model-settings-section-title"><h3>{t(m, "configured")}</h3><span>{settings.models.length}</span></div>
                  <div className="model-settings-library-list">{settings.models.map((model) => <button key={model.id} type="button"
                    onClick={() => { setError(""); setSelected({ id: model.id, revision: settings.revision }); }}>
                    <Cpu size={17} /><span><strong>{model.modelId}</strong><small title={model.baseUrl}>{model.protocol === "anthropic" ? "Anthropic" : "OpenAI"} · {model.baseUrl.replace(/^https?:\/\//, "")}</small></span><ChevronRight size={14} />
                  </button>)}</div>
                  <button type="button" className="model-settings-add" onClick={() => { setError(""); setSelected({ revision: settings.revision }); }}><Plus size={14} />{t(m, "add")}</button>
                </>}
              </section>
              <section className="model-settings-assignment">
                <fieldset disabled={assigning || !!editor || !!query.error}>
                  <legend>{t(m, "assignment")}</legend>
                  <p>{settings.source === "legacy" ? t(m, "legacyInfo") : t(m, "defaultInfo")}</p>
                  <div className="model-settings-assignment-row is-default"><strong>{t(m, "defaultModel")}</strong><ModelPicker target="default" settings={settings} disabled={assigning || !!editor || !!query.error} onChange={choose} /></div>
                  {roles.map((role) => <div className={`model-settings-assignment-row${settings.roles[role.id] ? " is-overridden" : ""}`} key={role.id}>
                    <div title={t(m, role.description)}><strong>{role.name}</strong>{settings.roles[role.id] && <span className="model-settings-override"> {t(m, "override")}</span>}</div>
                    <ModelPicker target={role.id} settings={settings} disabled={assigning || !!editor || !!query.error} onChange={choose} />
                  </div>)}
                </fieldset>
                {error != null && error !== "" && <p className="model-settings-error" role="alert">{error instanceof ApiError && error.status === 409 ? t(m, "conflict", { error: presentError(getLocale(), error) }) : presentError(getLocale(), error)}</p>}
                <footer className="model-settings-complete"><small>{assigning ? t(m, "savingRoles") : editor ? t(m, "finishEdit") : t(m, "autoSave")}</small>
                  {!editor && <Button type="button" variant="primary" size="small" disabled={assigning} onClick={() => setOpen(false)}> {t(m, "done")}</Button>}
                </footer>
              </section>
            </div>}
            </div>
            {open && <ModelUsage enabled={active === "models" && modelView === "usage"} hidden={modelView !== "usage"} />}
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
          <section role="tabpanel" className="settings-panel settings-logs" id="settings-panel-logs" aria-labelledby="settings-tab-logs" hidden={active !== "logs"}>
            {open && active === "logs" && <LogsSettings />}
          </section>
          <section role="tabpanel" className="settings-panel settings-language" id="settings-panel-language" aria-labelledby="settings-tab-language" hidden={active !== "language"}>
            <div className="language-settings">
              <h3 id="language-settings-title">{t(commonMessages, "language")}</h3>
              <p>{t(settingsMessages, "languageScope")}</p>
              <Select aria-labelledby="language-settings-title" value={preference} onKeyDown={selectLanguageWithKeyboard}
                onChange={(event) => setPreference(event.target.value as LanguagePreference)}>
                {languageChoices.map(([value, label]) =>
                  <option key={value} value={value}>{t(commonMessages, label)}</option>)}
              </Select>
              {!storageAvailable && <p role="status" className="language-storage">{t(commonMessages, "storageUnavailable")}</p>}
            </div>
          </section>
          <section role="tabpanel" className="settings-panel settings-export" id="settings-panel-export" aria-labelledby="settings-tab-export" hidden={active !== "export"}>
            {active === "export" && <ExportSettings />}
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
  const { t } = useI18n();
  const [draft, setDraft] = useState<ModelTest>(() => existing ? {
    id: existing.id, protocol: existing.protocol, baseUrl: existing.baseUrl, modelId: existing.modelId,
  } : { protocol: "anthropic", baseUrl: "", modelId: "" });
  const [key, setKey] = useState("");
  const revision = useRef(editor.revision), generation = useRef(0), controller = useRef<AbortController | null>(null);
  const [error, setError] = useState<unknown>(null), [test, setTest] = useState<{ state: "idle" | "testing" | "success" | "error"; message: string; cause?: unknown }>({ state: "idle", message: "" });
  useEffect(() => () => { generation.current++; controller.current?.abort(); }, []);
  const resetTest = () => { generation.current++; controller.current?.abort(); setTest({ state: "idle", message: "" }); setError(""); };
  const change = (patch: Partial<ModelTest>) => { resetTest(); setDraft((current) => ({ ...current, ...patch })); };
  const payload = (): ModelTest => ({ ...draft, baseUrl: draft.baseUrl.trim(), modelId: draft.modelId.trim(), ...(key.trim() ? { apiKey: key.trim() } : {}) });
  const connectionTest = async (form: HTMLFormElement) => {
    if (!form.reportValidity()) return;
    resetTest(); const current = ++generation.current;
    const abort = new AbortController(); controller.current = abort;
    setTest({ state: "testing", message: "" });
    try {
      const result = await api<{ success: boolean; message: string }>("/api/models/test", payload(), { signal: abort.signal });
      if (current === generation.current) setTest({ state: result.success ? "success" : "error", message: result.message });
    } catch (error) {
      if (current === generation.current && !abort.signal.aborted) setTest({ state: "error", message: "", cause: error });
    }
  };
  return <form className="model-settings-form" onSubmit={async (event) => {
    event.preventDefault(); if (saving || test.state === "testing") return;
    setError("");
    try { await onSave({ ...payload(), expectedRevision: revision.current, assignTo: editor.target }); }
    catch (error) { setError(error); }
  }}>
    <h3>{existing ? t(m, "edit") : onCancel ? t(m, "add") : t(m, "first")}</h3>
    <fieldset className="model-settings-fields" disabled={saving}>
      <label>{t(m, "protocol")}<Select autoFocus aria-label={t(m, "protocol")} value={draft.protocol} onChange={(event) => change({ protocol: event.target.value as ModelTest["protocol"] })}><option value="anthropic">Anthropic</option><option value="openai">OpenAI</option></Select></label>
      <label>{t(m, "address")}<input aria-label={t(m, "address")} type="url" autoComplete="off" value={draft.baseUrl} onChange={(event) => change({ baseUrl: event.target.value })} placeholder={draft.protocol === "anthropic" ? "https://your-service.example" : "https://your-service.example/v1"} required /><small>{t(m, "addressHelp")}</small></label>
      <label>API Key<input aria-label="API Key" type="password" autoComplete="off" value={key} onChange={(event) => { resetTest(); setKey(event.target.value); }} placeholder={existing?.hasApiKey ? t(m, "savedKey") : t(m, "enterKey")} required={!existing?.hasApiKey} /></label>
      <label>{t(m, "modelId")}<input aria-label={t(m, "modelId")} autoComplete="off" value={draft.modelId} onChange={(event) => change({ modelId: event.target.value })} placeholder={t(m, "modelIdHelp")} required /></label>
    </fieldset>
    {error != null && error !== "" && <p className="model-settings-error" role="alert">{error instanceof ApiError && error.status === 409 ? t(m, "conflict", { error: presentError(getLocale(), error) }) : presentError(getLocale(), error)}</p>}
    {test.state !== "idle" && <p className={`model-settings-test-result ${test.state}`} role={test.state === "error" ? "alert" : "status"}>{test.state === "testing" ? t(m, "testingConnection") : test.cause != null ? presentError(getLocale(), test.cause) : test.message}</p>}
    <div className="model-settings-form-actions"><Button variant="outline" size="small" type="button" disabled={saving || test.state === "testing"} onClick={(event) => { if (event.currentTarget.form) void connectionTest(event.currentTarget.form); }}>{test.state === "testing" ? t(m, "testing") : t(m, "test")}</Button>
      <Button variant="primary" size="small" type="submit" disabled={saving || test.state === "testing"}>{saving ? t(m, "saving") : onCancel ? t(m, "save") : t(m, "saveDefault")}</Button>
      {onCancel && <Button type="button" variant="ghost" size="small" disabled={saving} onClick={onCancel}>{t(m, "cancel")}</Button>}
    </div>
  </form>;
}
