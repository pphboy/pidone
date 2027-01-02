import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Activity, Bell, Blend, Bot, Cpu, FileClock, Info, Languages, PlugZap, Settings, Sparkles, Trash2 } from "lucide-react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { globalModelSettingsKey, serviceApi, useModelSettings } from "../api";
import type { ModelSettings } from "../../shared/model-settings";
import { Button, DialogCloseButton, DialogHeader, isComposingKey, restoreDialogFocus, Select } from "./ui";
import { useI18n, type LanguagePreference } from "../i18n";
import { commonMessages } from "../i18n/common.messages";
import { appearanceMessages } from "../i18n/appearance.messages";
import { mcpCategoryMessages, settingsMessages as s } from "../i18n/settings.messages";
import { modelUiMessages as m } from "../i18n/model-ui.messages";
import { presentError } from "../presentation";
import { AppearanceSettings } from "./appearance-settings";
import { NotificationSettings } from "./notification-settings";
import { LogsSettings } from "./logs-settings";
import { AboutSettings } from "./about-settings";
import { ExportSettings } from "./export-settings";
import { TrashSettings } from "./trash-settings";
import { AgentSettings, SkillsSettings } from "./agent-resources";
import { ModelUsage } from "./model-usage";
import { McpSettings } from "./mcp-settings";
import { dismissMcpDetailOnEscape } from "./mcp-split";
import { ModelConfiguration, type ModelWrite } from "./model-configuration";
import { dismissModelListOnBackdrop, dismissModelListOnEscape, keepModelListBackdropFocus } from "./model-list";
import "./model-settings.css";
import "./global-settings.css";

export const isModelConfigurationError = (code?: string) => ["MODEL_CONFIGURATION_REQUIRED", "MODEL_INTERFACE_UNSUPPORTED", "MODEL_SETTINGS_UNAVAILABLE", "INVALID_MODEL_REFERENCE"].includes(code ?? "");
const globalCategories = [{ id: "models", icon: Cpu }, { id: "skills", icon: Sparkles }, { id: "mcp", icon: PlugZap }, { id: "appearance", icon: Blend }, { id: "notifications", icon: Bell }, { id: "language", icon: Languages }, { id: "logs", icon: Activity }, { id: "about", icon: Info }] as const;
const projectCategories = [{ id: "usage", icon: Activity }, { id: "agent", icon: Bot }, { id: "trash", icon: Trash2 }, { id: "records", icon: FileClock }] as const;
type Scope = "global" | "project";
type Category = (typeof globalCategories | typeof projectCategories)[number]["id"];
const languageChoices = [["auto", "followBrowser"], ["zh-CN", "chinese"], ["en", "english"]] as const;
const Context = createContext<{
  query: ReturnType<typeof useModelSettings>; open: boolean; setOpen(open: boolean): void;
  openSettings(anchor?: HTMLElement): void; opener: React.RefObject<HTMLElement | null>; openProject(anchor?: HTMLElement): void;
} | null>(null);
export const useModelConfiguration = () => useContext(Context)!;

export function ModelSettingsProvider({ children, projectName }: { children: React.ReactNode; projectName: string }) {
  const query = useModelSettings(), globalQuery = useQuery({ queryKey: globalModelSettingsKey, queryFn: ({ signal }) => serviceApi<ModelSettings>("/api/model-settings", undefined, { signal }), enabled: false, retry: false }), client = useQueryClient();
  const [open, setOpen] = useState(false), [initialScope, setInitialScope] = useState<Scope>("project");
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => { void client.invalidateQueries({ queryKey: ["main-settings"] }); }, [query.data?.revision, client]);
  const show = (scope: Scope, anchor?: HTMLElement) => {
    opener.current = anchor ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setInitialScope(scope); setOpen(true);
  };
  const openSettings = (anchor?: HTMLElement) => show("global", anchor);
  const openProject = (anchor?: HTMLElement) => show("project", anchor);
  return <Context.Provider value={{ query, open, setOpen, openSettings, opener, openProject }}>{children}
    <SettingsDialog open={open} onClose={() => setOpen(false)} opener={opener} project projectName={projectName} initialScope={initialScope} query={globalQuery} onModelSaved={() => { void query.refetch(); }} />
  </Context.Provider>;
}
export function ModelSettingsButton() {
  const { openProject } = useModelConfiguration(); const { t } = useI18n();
  return <Button type="button" className="model-settings-trigger" data-model-settings-trigger aria-label={t(s, "settings")} data-action-hint={t(s, "settings")} aria-haspopup="dialog" onClick={e => openProject(e.currentTarget)}><Settings size={16} aria-hidden="true" /></Button>;
}
export function ModelSetupNotice() {
  const { query, openSettings } = useModelConfiguration(); const { t, locale } = useI18n();
  if (query.isPending || (query.data?.effective.main.configured && !query.error)) return null;
  return <div className="model-settings-notice" role="status"><Cpu size={15} /><span>{query.error ? t(m, "setupError", { error: presentError(locale, query.error) }) : t(m, "setupNotice")}</span><button type="button" onClick={e => openSettings(e.currentTarget)}>{t(m, "configure")}</button></div>;
}

export function SettingsDialog({ open, onClose, opener, project = false, projectName, initialScope = "global", query, onModelSaved }: {
  open: boolean; onClose(): void; opener: React.RefObject<HTMLElement | null>; project?: boolean; projectName?: string; initialScope?: Scope;
  query: UseQueryResult<ModelSettings, Error>; onModelSaved?(): void;
}) {
  const { t, preference, setPreference, storageAvailable } = useI18n();
  const [pending, setPending] = useState<ModelWrite>(null);
  const [scope, setScope] = useState<Scope>(initialScope);
  const [last, setLast] = useState<{ global: Category; project: Category }>({ global: "models", project: "usage" });
  const [vertical, setVertical] = useState(() => matchMedia("(min-width:701px)").matches);
  const [visitedSkills, setVisitedSkills] = useState(false);
  const [visitedMcp, setVisitedMcp] = useState(false);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const skillsPanel = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const active = last[scope], categories = scope === "global" ? globalCategories : projectCategories;
  const categoryTitle = (id: Category) => {
    if (id === "language") return t(commonMessages, "language");
    if (id === "mcp") return t(mcpCategoryMessages, "mcp");
    if (id === "appearance") return t(appearanceMessages, "appearance");
    return t(s, id);
  };
  const modelsVisible = scope === "global" && active === "models";
  const mcpVisible = scope === "global" && active === "mcp";
  const select = (id: Category) => {
    setLast(value => ({ ...value, [scope]: id }));
    if (id === "skills") setVisitedSkills(true);
    if (id === "mcp") setVisitedMcp(true);
  };
  useEffect(() => { if (open) { setScope(initialScope); setLast({ global: "models", project: "usage" }); setVisitedSkills(false); setVisitedMcp(false); } }, [open, initialScope]);
  useEffect(() => { if (project && open && scope === "global" && active === "models") void query.refetch({ cancelRefetch: false }); }, [project, open, scope, active, query.refetch]);
  useEffect(() => { const media = matchMedia("(min-width:701px)"); const update = () => setVertical(media.matches); media.addEventListener("change", update); return () => media.removeEventListener("change", update); }, []);
  useEffect(() => {
    if (!open) return;
    const capture = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const nested = Array.from(document.querySelectorAll<HTMLElement>(".ar-delete-dialog, .ar-selection-dialog, .ar-instruction-dialog")).at(-1);
      if (!nested) return;
      if (isComposingKey(event)) { event.stopImmediatePropagation(); return; }
      event.preventDefault(); event.stopImmediatePropagation();
      const preview = matchMedia("(max-width: 700px)").matches ? nested.querySelector<HTMLButtonElement>(".ar-preview [data-preview-dismiss]") : null;
      (preview ?? nested.querySelector<HTMLButtonElement>("[data-dialog-dismiss]"))?.click();
    };
    document.addEventListener("keydown", capture, true); return () => document.removeEventListener("keydown", capture, true);
  }, [open]);
  const languageKey = (event: React.KeyboardEvent<HTMLSelectElement>) => {
    const el = event.currentTarget;
    if (isComposingKey(event.nativeEvent) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || getComputedStyle(el).appearance !== "base-select" || el.matches(":open")) return;
    const index = ({ Home: 0, End: 2, ArrowUp: Math.max(0, el.selectedIndex - 1), ArrowLeft: Math.max(0, el.selectedIndex - 1), ArrowDown: Math.min(2, el.selectedIndex + 1), ArrowRight: Math.min(2, el.selectedIndex + 1) } as Record<string, number>)[event.key];
    if (index !== undefined) { event.preventDefault(); setPreference(languageChoices[index]![0]); }
  };
  return <Dialog.Root open={open} onOpenChange={value => { if (!value && !pending) onClose(); }}><Dialog.Portal>
    <Dialog.Overlay className="model-settings-overlay" onMouseDown={e => keepModelListBackdropFocus(e, dialog.current)} />
    <Dialog.Content ref={dialog} className="model-settings-dialog" data-active-category={active} onPointerDownOutside={e => dismissModelListOnBackdrop(e, dialog.current)} onEscapeKeyDown={e => {
      if (isComposingKey(e)) { e.preventDefault(); return; }
      if (modelsVisible && dismissModelListOnEscape(e, dialog.current)) return;
      if (pending) { e.preventDefault(); return; }
      if (mcpVisible && dismissMcpDetailOnEscape(e, dialog.current)) return;
      if (scope !== "global" || active !== "skills") return;
      const back = skillsPanel.current?.querySelector<HTMLButtonElement>("[data-skills-back]");
      if (back) { e.preventDefault(); back.click(); }
    }} onInteractOutside={e => { if (pending) e.preventDefault(); }} onCloseAutoFocus={e => {
      e.preventDefault();
      if (!restoreDialogFocus(opener.current)) restoreDialogFocus(document.querySelector<HTMLElement>("[data-model-settings-trigger]"));
    }}>
      <DialogHeader className="model-settings-heading" title={<Dialog.Title>{t(s, project ? "settings" : "globalSettings")}</Dialog.Title>}>
        <span className="settings-current" aria-hidden="true">{categoryTitle(active)}</span>
        {project && <div className="settings-scope-control" role="group" aria-label={t(s, "scope")}>
          {(["project", "global"] as const).map(value => <button key={value} type="button" aria-pressed={scope === value} onClick={() => setScope(value)}>{t(s, value === "project" ? "projectSettings" : "globalSettings")}</button>)}
        </div>}
        <Dialog.Close asChild><DialogCloseButton disabled={!!pending} label={t(s, "closeSettings")} /></Dialog.Close>
      </DialogHeader>
      <Dialog.Description className="sr-only">{t(s, "description")}</Dialog.Description>
      <div className="settings-body"><nav className="settings-nav" role="tablist" aria-label={t(s, "categories")} aria-orientation={vertical ? "vertical" : "horizontal"}>
        {categories.map((category, index) => <button type="button" role="tab" key={category.id} id={`settings-tab-${category.id}`} aria-controls={`settings-panel-${category.id}`} aria-selected={active === category.id} tabIndex={active === category.id ? 0 : -1} ref={el => { buttons.current[index] = el; }} onClick={() => select(category.id)} onKeyDown={event => {
          const forward = vertical ? "ArrowDown" : "ArrowRight", backward = vertical ? "ArrowUp" : "ArrowLeft";
          if (isComposingKey(event.nativeEvent) || ![forward, backward, "Home", "End"].includes(event.key)) return;
          event.preventDefault(); const next = event.key === "Home" ? 0 : event.key === "End" ? categories.length - 1 : (index + (event.key === forward ? 1 : -1) + categories.length) % categories.length;
          select(categories[next]!.id);
          const target = buttons.current[next], nav = event.currentTarget.parentElement;
          if (target && nav) {
            target.focus({ preventScroll: true });
            // Selection can change the tab width; measure after React commits it.
            requestAnimationFrame(() => {
              if (document.activeElement !== target) return;
              const item = target.getBoundingClientRect(), viewport = nav.getBoundingClientRect();
              const padding = getComputedStyle(nav);
              if (vertical) {
                const top = viewport.top + parseFloat(padding.paddingTop), bottom = viewport.bottom - parseFloat(padding.paddingBottom);
                nav.scrollTop += item.top < top ? item.top - top : Math.max(0, item.bottom - bottom);
              } else {
                const left = viewport.left + parseFloat(padding.paddingLeft), right = viewport.right - parseFloat(padding.paddingRight);
                nav.scrollLeft += item.left < left ? item.left - left : Math.max(0, item.right - right);
              }
            });
          }
        }}><category.icon size={15} aria-hidden="true" /><span>{category.id === "records" ? t(s, "exportTasks") : categoryTitle(category.id)}</span></button>)}
      </nav><div className="settings-content">
        <section role="tabpanel" className="settings-panel global-settings-panel" id="settings-panel-models" aria-labelledby="settings-tab-models" hidden={!modelsVisible}><ModelConfiguration scope="global" visible={open && modelsVisible} query={query} pending={pending} setPending={setPending} onClose={onClose} homeSetup={!project} onFirstSaved={project ? undefined : onClose} />{onModelSaved && <ModelRefresh revision={query.data?.revision} onChange={onModelSaved} />}</section>
        <section role="tabpanel" className="settings-panel settings-skills" ref={skillsPanel} id="settings-panel-skills" aria-labelledby="settings-tab-skills" hidden={scope !== "global" || active !== "skills"}>{visitedSkills && <SkillsSettings projectName={projectName} enabled={scope === "global" && active === "skills"} />}</section>
        <section role="tabpanel" className="settings-panel settings-mcp" id="settings-panel-mcp" aria-labelledby="settings-tab-mcp" hidden={!mcpVisible}>{open && visitedMcp && <McpSettings project={project} visible={mcpVisible} />}</section>
        <section role="tabpanel" className="settings-panel" id="settings-panel-appearance" aria-labelledby="settings-tab-appearance" hidden={scope !== "global" || active !== "appearance"}><AppearanceSettings /></section>
        <section role="tabpanel" className="settings-panel settings-notifications" id="settings-panel-notifications" aria-labelledby="settings-tab-notifications" hidden={scope !== "global" || active !== "notifications"}><NotificationSettings /></section>
        <section role="tabpanel" className="settings-panel settings-language" id="settings-panel-language" aria-labelledby="settings-tab-language" hidden={scope !== "global" || active !== "language"}><div className="language-settings"><h3 id="language-settings-title">{t(commonMessages, "language")}</h3><p>{t(s, "languageScope")}</p><Select aria-labelledby="language-settings-title" value={preference} onKeyDown={languageKey} onChange={e => setPreference(e.target.value as LanguagePreference)}>{languageChoices.map(([value, label]) => <option key={value} value={value}>{t(commonMessages, label)}</option>)}</Select>{!storageAvailable && <p role="status" className="language-storage">{t(commonMessages, "storageUnavailable")}</p>}</div></section>
        <section role="tabpanel" className="settings-panel settings-logs" id="settings-panel-logs" aria-labelledby="settings-tab-logs" hidden={scope !== "global" || active !== "logs"}>{scope === "global" && active === "logs" && <LogsSettings />}</section>
        <section role="tabpanel" className="settings-panel" id="settings-panel-about" aria-labelledby="settings-tab-about" hidden={scope !== "global" || active !== "about"}>
          {scope === "global" && active === "about" && <AboutSettings />}
        </section>
        {project && <><section role="tabpanel" className="settings-panel settings-usage" id="settings-panel-usage" aria-labelledby="settings-tab-usage" hidden={scope !== "project" || active !== "usage"}><ModelUsage enabled={scope === "project" && active === "usage"} hidden={false} /></section>
        <section role="tabpanel" className="settings-panel settings-agent" id="settings-panel-agent" aria-labelledby="settings-tab-agent" hidden={scope !== "project" || active !== "agent"}><AgentSettings projectName={projectName ?? ""} enabled={scope === "project" && active === "agent"} /></section>
        <section role="tabpanel" className="settings-panel settings-trash" id="settings-panel-trash" aria-labelledby="settings-tab-trash" hidden={scope !== "project" || active !== "trash"}><TrashSettings enabled={scope === "project" && active === "trash"} /></section>
        <section role="tabpanel" className="settings-panel settings-export" id="settings-panel-records" aria-labelledby="settings-tab-records" hidden={scope !== "project" || active !== "records"}><ExportSettings /></section></>}
      </div></div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>;
}
function ModelRefresh({ revision, onChange }: { revision?: number; onChange(): void }) {
  const callback = useRef(onChange); callback.current = onChange;
  useEffect(() => { if (revision !== undefined) callback.current(); }, [revision]);
  return null;
}
