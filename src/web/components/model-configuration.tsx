import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, Cable, Check, CircleCheck, Cpu, KeyRound, LockKeyhole, Pencil, Plus, Trash2, TriangleAlert, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useToast } from "./toast";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { ApiError, globalModelSettingsKey, serviceApi } from "../api";
import { useI18n } from "../i18n";
import { modelUiMessages as m } from "../i18n/model-ui.messages";
import { errorMessages } from "../i18n/errors.messages";
import { contextMessages as c } from "../i18n/context.messages";
import { ContextField, ContextForm, ThresholdPreview } from "./context-settings";
import { formatToken } from "../tokens";
import { presentError } from "../presentation";
import { modelListSchema, type ModelAssignments, type ModelConnection, type ModelSave, type ModelSettings, type ModelTest } from "../../shared/model-settings";
import type { Role } from "../../shared/contracts";
import { Avatar, Button, Select } from "./ui";
import { ModelIdField, useProviderModelList, type ModelListKeyFailure } from "./model-list";

const roles = [
  { id: "main", name: "Main", description: "mainDesc" },
  { id: "taskLead", name: "TaskLead", description: "leadDesc" },
  { id: "worker", name: "Worker", description: "workerDesc" },
] as const;
type Editor = { existing?: ModelConnection; target?: Role | "default"; revision: number; first?: boolean };
export type ModelWrite = "save" | "assign" | "context" | "delete" | null;
const conflict = (error: unknown) => error instanceof ApiError && error.code === "MODEL_SETTINGS_CONFLICT";

function RoleAvatar({ name }: { name: string }) {
  return <span aria-hidden="true"><Avatar seed={name} small /></span>;
}

function ModelPicker({ target, settings, onChange }: {
  target: Role | "default"; settings: ModelSettings;
  onChange(target: Role | "default", value: string, anchor: HTMLSelectElement): void;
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
    return { id: model.id, short: model.modelId, label: `${model.modelId} · ${provider}${duplicate ? ` · ${model.baseUrl}` : ""}` };
  });
  return <Select aria-label={name} title={options.find((option) => option.id === value)?.label ?? fallback} value={value} disabled={!settings.defaultModelId} onChange={(event) => onChange(target, event.target.value, event.currentTarget)}>
    {(target !== "default" || !settings.defaultModelId) && <option value="">{fallback}</option>}
    {options.map(({ id, short, label }) => <option key={id} value={id}><span className="model-option-text">{short}<span className="model-option-detail">{label.slice(short.length)}</span></span></option>)}
    <option value="__add"> {t(m, "addOther")}</option>
  </Select>;
}

export function ModelConfiguration({ query, pending, setPending, onClose, onFirstSaved, visible, homeSetup = false }: {
  scope: "global"; query: UseQueryResult<ModelSettings, Error>; visible: boolean;
  pending: ModelWrite; setPending(value: ModelWrite): void;
  onClose(): void; onFirstSaved?: () => void; homeSetup?: boolean;
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const toast = useToast();
  const settings = query.data;
  const [deleting, setDeleting] = useState<{ model: ModelConnection; revision: number; anchor: HTMLButtonElement } | null>(null);
  const [deleteError, setDeleteError] = useState<unknown>(null);
  const deleteBusy = useRef(false);
  const deletePanel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const cancelDelete = (focus = true) => { const anchor = deleting?.anchor; setDeleting(null); setDeleteError(null); if (focus) requestAnimationFrame(() => anchor?.isConnected && anchor.focus()); };
  useEffect(() => {
    if (!deleting) return;
    const panelFocus = () => deletePanel.current?.focus({ preventScroll: true });
    const update = () => {
      const dialog = deleting.anchor.closest<HTMLElement>('.model-settings-dialog'), panel = deletePanel.current;
      if (!dialog || !panel) return;
      const a = deleting.anchor.getBoundingClientRect(), d = dialog.getBoundingClientRect();
      const left = Math.max(8, Math.min(d.width - panel.offsetWidth - 8, a.right - d.left - panel.offsetWidth + 12));
      const below = a.bottom - d.top + 8;
      setPosition({ left, top: below + panel.offsetHeight > d.height - 8 ? Math.max(8, a.top - d.top - panel.offsetHeight - 8) : below });
    };
    update(); panelFocus(); window.addEventListener('resize', update); window.addEventListener('scroll', update, true);
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [deleting, deleteError]);
  useLayoutEffect(() => {
    if (!deleting) return;
    const outside = (target: EventTarget | null) => target instanceof Node && !deletePanel.current?.contains(target) && !deleting.anchor.contains(target);
    // Keep focus and native controls unchanged until this gesture's click is consumed.
    const pointer = (event: PointerEvent) => { if (outside(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); } };
    const click = (event: MouseEvent) => {
      if (!outside(event.target)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (!deleteBusy.current) cancelDelete();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const dialog = deleting.anchor.closest('[role="dialog"]');
      if (Array.from(document.querySelectorAll('[role="dialog"]')).at(-1) !== dialog) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (!deleteBusy.current) cancelDelete();
    };
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', keydown, true);
    return () => { document.removeEventListener('pointerdown', pointer, true); document.removeEventListener('click', click, true); document.removeEventListener('keydown', keydown, true); };
  }, [deleting]);
  useEffect(() => { if (!visible) { setDeleting(null); setDeleteError(null); } }, [visible]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [policyDraft, setPolicyDraft] = useState<ModelSettings | null>(null);
  const policyOpener = useRef<HTMLButtonElement>(null);
  const [assignmentError, setAssignmentError] = useState<unknown>(null);
  const [draftVersion, setDraftVersion] = useState(0);
  const library = useRef<HTMLElement>(null);
  const editorOpener = useRef<HTMLElement | null>(null);
  const editorOpenerModel = useRef<string | null>(null);
  // Do not start a first-model draft from a cached empty result while reopening.
  const needsFirstModel = settings && settings.source === "unconfigured";
  const firstRevision = needsFirstModel && !query.error && !query.isFetching ? settings.revision : undefined;
  useEffect(() => {
    if (firstRevision !== undefined)
      setEditor((current) => current ?? { target: "default", revision: firstRevision, first: true });
  }, [firstRevision]);

  const focusLibrary = (selector: string) => {
    requestAnimationFrame(() => {
      const target = editorOpener.current;
      editorOpener.current = null;
      const modelId = editorOpenerModel.current;
      editorOpenerModel.current = null;
      if (target?.isConnected && target.getClientRects().length) target.focus();
      else if (modelId) library.current?.querySelector<HTMLElement>(`[data-model-edit="${CSS.escape(modelId)}"]`)?.focus();
      else library.current?.querySelector<HTMLElement>(selector)?.focus();
    });
  };

  const accept = async (value: ModelSettings) => {
    // Do not let an overlapping read roll a committed write out of the cache.
    await client.cancelQueries({ queryKey: globalModelSettingsKey, exact: true });
    client.setQueryData<ModelSettings>(globalModelSettingsKey, (current) => current && current.revision > value.revision ? current : value);
  };
  const begin = (anchor: HTMLElement, target?: Editor["target"], existing?: ModelConnection) => {
    if (!settings || pending || policyDraft || conflict(assignmentError)) return;
    editorOpener.current = anchor;
    editorOpenerModel.current = existing?.id ?? null;
    setAssignmentError(null);
    setEditor({ target, existing, revision: settings.revision });
  };
  const choose = async (target: Role | "default", id: string, anchor: HTMLSelectElement) => {
    if (!settings || editor || policyDraft || pending) return;
    if (id === "__add") { begin(anchor, target); return; }
    setAssignmentError(null);
    setPending("assign");
    const patch: ModelAssignments = target === "default" ? { expectedRevision: settings.revision, defaultModelId: id }
      : { expectedRevision: settings.revision, roles: { [target]: id || null } };
    try { await accept(await serviceApi<ModelSettings>("/api/model-settings", patch)); toast(t(m, "assigned")); }
    catch (error) { setAssignmentError(error); }
    finally { setPending(null); }
  };
  const save = async (input: ModelSave) => {
    setPending("save");
    try {
      await accept(await serviceApi<ModelSettings>("/api/models", input));
      toast(t(m, "saved"));
      if (editor?.first && onFirstSaved) { setEditor(null); onFirstSaved(); }
      else {
        setEditor(null);
        focusLibrary(".model-settings-add");
      }
    } finally { setPending(null); }
  };
  const closePolicy = () => {
    setPolicyDraft(null);
    setAssignmentError(null);
    requestAnimationFrame(() => policyOpener.current?.focus());
  };
  const savePolicy = async (context: ModelSettings["context"]) => {
    if (!policyDraft || pending) return;
    setPending("context");
    setAssignmentError(null);
    try {
      await accept(await serviceApi<ModelSettings>("/api/model-settings", { expectedRevision: policyDraft.revision, context }));
      closePolicy();
    } catch (error) { setAssignmentError(error); }
    finally { setPending(null); }
  };
  const reload = async () => {
    const latest = await query.refetch();
    if (!latest.isSuccess) return;
    if (policyDraft) { closePolicy(); return; }
    setAssignmentError(null);
    const value = latest.data;
    const first = value.source === "unconfigured";
    setEditor(first ? { target: "default", revision: value.revision, first: true } : null);
    setDraftVersion((version) => version + 1);
    if (!first) focusLibrary(".model-settings-add");
  };
  const assigned = deleting && settings ? [ ...(settings.defaultModelId === deleting.model.id ? [{ id: 'default', name: t(m, 'defaultModel') }] : []), ...roles.filter(role => settings.roles[role.id] === deleting.model.id).map(role => ({ id: role.id, name: role.name })) ] : [];
  const last = settings?.models.length === 1;
  const confirmDelete = async () => {
    if (!deleting || deleteBusy.current || assigned.length || last || deleteError) return;
    deleteBusy.current = true; setPending('delete');
    try {
      const index = settings!.models.findIndex(model => model.id === deleting.model.id);
      const result = await serviceApi<ModelSettings>('/api/models/delete', { id: deleting.model.id, expectedRevision: deleting.revision });
      await accept(result); setDeleting(null); toast(t(m, 'deleted'));
      requestAnimationFrame(() => { const next = result.models[Math.min(index, result.models.length - 1)]; if (next) library.current?.querySelector<HTMLElement>(`[data-model-edit="${CSS.escape(next.id)}"]`)?.focus(); else library.current?.querySelector<HTMLElement>('.model-settings-add')?.focus(); });
    } catch (error) { setDeleteError(error); } finally { deleteBusy.current = false; setPending(null); }
  };
  const assignmentConflict = conflict(assignmentError);
  const setup = !!editor?.first;
  const form = editor && settings && <ModelForm context={settings.context} key={`${draftVersion}:${editor.existing?.id ?? editor.target ?? "library"}`} editor={editor}
    setup={setup} visible={visible} request={serviceApi} saving={pending === "save"} unavailable={!!query.error} onSave={save} onReload={reload}
    onCancel={setup && homeSetup ? onClose : !editor.first ? () => {
      setEditor(null);
      focusLibrary(".model-settings-add");
    } : undefined} />;
  return <>
    {!setup && <p className="model-settings-scope">{t(m, "globalScope")}</p>}
    {query.error && <div className="model-settings-error model-settings-read-error" role="alert">{t(m, "readFailed")}{presentError(locale, query.error)} <button type="button" disabled={query.isFetching || !!pending} onClick={() => void query.refetch()}>{t(m, "retry")}</button></div>}
    {!settings || (needsFirstModel && !editor && !query.error) ? !query.error && <p className="model-settings-loading" role="status">{t(m, "loading")}</p>
      : setup ? <section className="global-model-setup">{form}</section> : <div className="model-settings-columns">
        <section className="model-settings-library" ref={library} aria-label={t(m, "library")}>
          {editor ? form : <>
            <div className="model-settings-section-title"><h3>{t(m, "library")}</h3><button type="button" className="model-settings-add model-icon-action" aria-label={t(m, "add")} title={t(m, "add")} data-tooltip={t(m, "add")} disabled={!!pending || !!policyDraft || !!query.error || assignmentConflict} onClick={(event) => begin(event.currentTarget)}><Plus size={16} aria-hidden="true" /></button></div>
            <div className="model-settings-library-list">{settings.models.map((model) => <div className="model-library-row" key={model.id}>
              <Cpu size={17} aria-hidden="true" /><span><strong>{model.modelId} {model.id === settings.defaultModelId && <em>{t(m, "defaultBadge")}</em>}</strong><small title={model.baseUrl}>{model.protocol === "anthropic" ? "Anthropic" : "OpenAI"} · {model.baseUrl.replace(/^https?:\/\//, "")}</small>
              <small title={t(c, "exact", { amount: model.effectiveWindow.toLocaleString(locale) })}>{formatToken(model.effectiveWindow, locale)} · {t(c, model.windowSource)}</small></span><button type="button" className="model-icon-action" aria-label={t(m, "editNamed", { model: model.modelId, address: model.baseUrl })} title={t(m, "edit")} data-tooltip={t(m, "edit")} data-model-edit={model.id} disabled={!!pending || !!policyDraft || !!query.error || assignmentConflict} onClick={(event) => begin(event.currentTarget, undefined, model)}><Pencil size={15} aria-hidden="true" /></button>
              <button type="button" className="model-icon-action model-delete-trigger" aria-label={t(m, "deleteNamed", { model: model.modelId, address: model.baseUrl })} title={t(m, "delete")} data-tooltip={t(m, "delete")} aria-expanded={deleting?.model.id === model.id} disabled={!!pending || !!policyDraft || !!query.error || assignmentConflict} onClick={event => { if (deleting?.model.id === model.id) { cancelDelete(); return; } setDeleteError(null); setDeleting({ model, revision: settings.revision, anchor: event.currentTarget }); }}><Trash2 size={15} aria-hidden="true" /></button>
            </div>)}</div>
          </>}
        </section>
        <section className="model-settings-assignment">
          <fieldset disabled={!!pending || !!policyDraft || !!editor || !!query.error || assignmentConflict}>
            <legend>{t(m, "assignment")}</legend>
            <p>{settings.source === "legacy" ? t(m, "legacyInfo") : t(m, "defaultInfo")}</p>
            <div className="model-settings-assignment-row is-default">
              <span className="model-settings-assignment-label"><Cpu size={16} aria-hidden="true" /><strong>{t(m, "defaultModel")}</strong></span>
              <ModelPicker target="default" settings={settings} onChange={choose} />
            </div>
            {roles.map((role) => <div className={`model-settings-assignment-row${settings.roles[role.id] ? " is-overridden" : ""}`} key={role.id}>
              <div title={t(m, role.description)}><span className="model-settings-assignment-label"><RoleAvatar name={role.name} /><strong>{role.name}</strong></span>{settings.roles[role.id] && <span className="model-settings-override"> {t(m, "override")}</span>}</div>
              <ModelPicker target={role.id} settings={settings} onChange={choose} />
            </div>)}
          </fieldset>
          {!policyDraft && assignmentError != null && <div className="model-settings-error" role="alert">{presentError(locale, assignmentError)}{assignmentConflict && <> <button type="button" disabled={query.isFetching} onClick={() => void reload()}>{t(m, "retry")}</button></>}</div>}
          {!policyDraft && <footer className="model-settings-complete"><small role="status">{pending === "assign" ? t(m, "savingRoles") : editor ? t(m, "finishEdit") : t(m, "autoSave")}</small>
          </footer>}
        </section>
      </div>}
    {deleting && deleting.anchor.closest('.model-settings-dialog') && createPortal(<div ref={deletePanel} tabIndex={-1} className="model-delete-popover" style={{ left: position.left, top: position.top }} role="group" aria-label={t(m, assigned.length || last ? 'deleteBlocked' : 'deleteTitle', { model: deleting.model.modelId })}>
      <div className="model-delete-heading"><strong>{t(m, assigned.length || last ? 'deleteBlocked' : 'deleteTitle', { model: deleting.model.modelId })}</strong><button type="button" className="model-icon-action" data-delete-cancel aria-label={t(m, 'deleteCancel')} data-tooltip={t(m, 'deleteCancel')} disabled={!!pending} onClick={() => cancelDelete()}><X size={16}/></button>{assigned.length || last ? <button type="button" className="model-icon-action model-delete-jump" aria-label={t(m, last ? 'deleteAdd' : 'deleteJump')} data-tooltip={t(m, last ? 'deleteAdd' : 'deleteJump')} onClick={() => { const target = last ? library.current?.querySelector<HTMLElement>('.model-settings-add') : document.querySelector<HTMLElement>(`[aria-label="${CSS.escape(assigned[0]!.id === 'default' ? t(m, 'defaultModel') : t(m, 'roleModel', { role: assigned[0]!.name }))}"]`); cancelDelete(false); if (last && target) begin(target); else requestAnimationFrame(() => target?.focus()); }}><ArrowRight size={16}/></button> : <button type="button" className="model-icon-action model-delete-confirm" aria-label={t(m, 'deleteConfirm')} data-tooltip={t(m, 'deleteConfirm')} disabled={!!pending || !!deleteError} onClick={() => void confirmDelete()}><Check size={16}/></button>}</div>
      <p className="model-delete-address">{deleting.model.baseUrl}</p><p className="model-delete-impact">{last ? <>{t(m, 'deleteLast')}{assigned.length > 0 && <> {t(m, 'deleteAssigned', { roles: assigned.map(role => role.name).join('、') })}</>}</> : assigned.length ? t(m, 'deleteAssigned', { roles: assigned.map(role => role.name).join('、') }) : t(m, 'deleteImpact')}</p>
      {deleteError != null && <div className="model-settings-error" role="alert">{presentError(locale, deleteError)} <button type="button" disabled={query.isFetching} onClick={async () => { const result = await query.refetch(); if (result.isSuccess) { const index = settings?.models.findIndex(model => model.id === deleting.model.id) ?? 0; const next = result.data.models[Math.min(Math.max(index, 0), result.data.models.length - 1)]; cancelDelete(false); requestAnimationFrame(() => { const target = next && library.current?.querySelector<HTMLElement>(`[data-model-edit="${CSS.escape(next.id)}"]`); (target || library.current?.querySelector<HTMLElement>('.model-settings-add'))?.focus(); }); } else setDeleteError(result.error); }}>{t(m, 'deleteReload')}</button></div>}
    </div>, deleting.anchor.closest('.model-settings-dialog')!)}
    {settings && !editor && <section className="context-settings" aria-label={t(c, "title")}>
      <div className="context-heading"><h3>{t(c, "title")}</h3>
        {!policyDraft && <Button variant="ghost" size="small" ref={policyOpener} disabled={!!pending || !!query.error || assignmentConflict}
          onClick={() => { setAssignmentError(null); setPolicyDraft(settings); }}>{t(c, "edit")}</Button>}
      </div>
      {policyDraft ? <>
        <p>{t(c, "policy")}</p>
        <ContextForm initial={policyDraft.context} saving={pending === "context"} unavailable={!!query.error || assignmentConflict} onSave={savePolicy} onCancel={closePolicy} />
        {assignmentError != null && <div className="model-settings-error" role="alert">{presentError(locale, assignmentError)}
          {assignmentConflict && <button type="button" onClick={() => void reload()}>{t(m, "reloadDiscard")}</button>}</div>}
      </> : <p>{t(c, "defaultWindow")} {formatToken(settings.context.defaultWindow, locale)} · {settings.context.autoCompact
        ? t(c, "enabled", { percent: settings.context.thresholdPercent }) : t(c, "disabled")}</p>}
    </section>}
  </>;
}

function ModelForm({ editor, context, request, saving, unavailable, setup, visible, onSave, onCancel, onReload }: {
  editor: Editor; context: ModelSettings["context"]; request: typeof serviceApi; saving: boolean; unavailable: boolean; setup: boolean; visible: boolean;
  onSave(input: ModelSave): Promise<void>; onCancel?: () => void; onReload(): Promise<void>;
}) {
  const { t, locale } = useI18n();
  const { existing } = editor;
  // First-model drafts arrive asynchronously; leave focus with the dialog or the user.
  const focusOnMount = !editor.first;
  const [draft, setDraft] = useState<ModelTest>(() => existing ? {
    id: existing.id, protocol: existing.protocol, baseUrl: existing.baseUrl, modelId: existing.modelId, contextWindow: existing.contextWindow ?? null,
  } : { protocol: "anthropic", baseUrl: "", modelId: "" });
  const sameModel = existing && draft.modelId.trim() === existing.modelId && draft.protocol === existing.protocol && draft.baseUrl.trim() === existing.baseUrl;
  const previewWindow = draft.contextWindow ?? (sameModel ? existing.catalogWindow ?? context.defaultWindow : null);
  const [key, setKey] = useState("");
  const providerList = useProviderModelList(visible);
  const listErrorId = useId();
  const keyHintId = useId();
  const protocolField = useRef<HTMLSelectElement>(null), addressField = useRef<HTMLInputElement>(null), keyField = useRef<HTMLInputElement>(null);
  const [listIssue, setListIssue] = useState<
    { field: "protocol" | "baseUrl" } | { field: "apiKey"; code: ModelListKeyFailure } | null
  >(null);
  useEffect(() => { if (!visible) setListIssue(null); }, [visible]);
  const listIssueAttrs = (field: "protocol" | "baseUrl" | "apiKey") => {
    const invalid = listIssue?.field === field;
    const describedBy = [field === "apiKey" ? keyHintId : null, invalid ? listErrorId : null].filter(Boolean).join(" ");
    return { "aria-describedby": describedBy || undefined, "aria-invalid": invalid || undefined };
  };
  const listIssueText = (field: "protocol" | "baseUrl" | "apiKey") => listIssue?.field === field &&
    <span className="model-list-field-error" role="alert" id={listErrorId}>{listIssue.field === "apiKey" ? t(errorMessages, listIssue.code) : t(m, listIssue.field === "protocol" ? "listSelectProtocol" : "listValidAddress")}</span>;
  const resetList = () => { providerList.dismiss(); setListIssue(null); };
  const fetchList = () => {
    const { protocol, baseUrl, id } = draft;
    const apiKey = key.trim();
    const parsed = modelListSchema.safeParse({ protocol, baseUrl, ...(id ? { id } : {}), ...(apiKey ? { apiKey } : {}) });
    const showKeyIssue = (code: ModelListKeyFailure) => {
      setListIssue({ field: "apiKey", code }); keyField.current?.focus();
    };
    if (!parsed.success) {
      const field = parsed.error.issues.some(issue => issue.path[0] === "protocol") ? "protocol" : "baseUrl";
      setListIssue({ field });
      (field === "protocol" ? protocolField : addressField).current?.focus();
      return false;
    }
    if (!apiKey && !existing?.hasApiKey) { showKeyIssue("API_KEY_REQUIRED"); return false; }
    // A changed stored destination is authoritatively rejected by the Server before contacting the provider.
    setListIssue(null);
    void providerList.fetchList(parsed.data, showKeyIssue);
    return true;
  };
  const generation = useRef(0), controller = useRef<AbortController | null>(null);
  const [error, setError] = useState<unknown>(null), [test, setTest] = useState<{ state: "idle" | "testing" | "success" | "error"; message?: string; cause?: unknown }>({ state: "idle" });
  const [reloading, setReloading] = useState(false);
  const stale = conflict(error);
  const busy = saving || test.state === "testing" || reloading;
  useEffect(() => () => { generation.current++; controller.current?.abort(); }, []);
  const resetTest = () => {
    generation.current++;
    controller.current?.abort();
    controller.current = null;
    setTest({ state: "idle" });
    setError((current: unknown) => conflict(current) ? current : null);
  };
  const change = (patch: Partial<ModelTest>) => {
    if (patch.protocol !== undefined || patch.baseUrl !== undefined) resetList();
    resetTest(); setDraft((current) => ({ ...current, ...patch }));
  };
  const payload = (): ModelTest => ({ ...draft, baseUrl: draft.baseUrl.trim(), modelId: draft.modelId.trim(), ...(key.trim() ? { apiKey: key.trim() } : {}) });
  const connectionTest = async (form: HTMLFormElement) => {
    if (!form.reportValidity()) return;
    setListIssue(null);
    resetTest();
    const current = generation.current;
    const abort = new AbortController(); controller.current = abort;
    setTest({ state: "testing" });
    try {
      const result = await request<{ success: boolean; message: string }>("/api/models/test", payload(), { signal: abort.signal });
      if (current === generation.current) setTest({ state: result.success ? "success" : "error", message: result.message });
    } catch (error) {
      if (current === generation.current && !abort.signal.aborted) setTest({ state: "error", cause: error });
    } finally {
      if (controller.current === abort) controller.current = null;
    }
  };
  return <form className="model-settings-form" onSubmit={async (event) => {
    event.preventDefault(); if (providerList.result || busy || unavailable || stale) return;
    setListIssue(null);
    resetTest();
    try { await onSave({ ...payload(), expectedRevision: editor.revision, assignTo: editor.target }); setKey(""); }
    catch (error) { setError(error); }
  }}>
    <h3>{t(m, setup ? "setupFirst" : existing ? "edit" : editor.first ? "first" : "add")}</h3>
    {setup && <>
      <p className="global-model-intro">{t(m, "setupIntro")}</p>
      <div className="global-model-team">{roles.map((role) => <span key={role.id}><RoleAvatar name={role.name} />{role.name}</span>)}<small>{t(m, "setupShared")}</small></div>
    </>}
    <fieldset className="model-settings-fields" disabled={saving}>
      <label>{t(m, "protocol")}<Select ref={protocolField} {...listIssueAttrs("protocol")} autoFocus={focusOnMount} aria-label={t(m, "protocol")} value={draft.protocol} onChange={(event) => change({ protocol: event.target.value as ModelTest["protocol"] })}><option value="anthropic">Anthropic</option><option value="openai">OpenAI</option></Select>{listIssueText("protocol")}</label>
      <label>{t(m, "address")}<input ref={addressField} {...listIssueAttrs("baseUrl")} aria-label={t(m, "address")} type="url" autoComplete="off" spellCheck={false} value={draft.baseUrl} onChange={(event) => change({ baseUrl: event.target.value })} placeholder={draft.protocol === "anthropic" ? "https://your-service.example" : "https://your-service.example/v1"} required />{listIssueText("baseUrl")}{!setup && <small>{t(m, "addressHelp")}</small>}</label>
      <label>{t(m, "apiKey")}<span className={setup ? "global-model-key" : undefined}>{setup && <KeyRound size={15} aria-hidden="true" />}<input ref={keyField} {...listIssueAttrs("apiKey")} aria-label={t(m, "apiKey")} type="password" autoComplete="off" value={key} onChange={(event) => { resetList(); resetTest(); setKey(event.target.value); }} placeholder={existing?.hasApiKey ? t(m, "savedKey") : t(m, "enterKey")} required={!existing?.hasApiKey} /></span><small id={keyHintId}>{t(m, "keyReferenceHint")}</small>{listIssueText("apiKey")}</label>
      <ModelIdField value={draft.modelId} onChange={modelId => change({ modelId })} result={providerList.result} onFetch={fetchList} onDismiss={providerList.dismiss} />
      <ContextField field="window" value={draft.contextWindow ?? null} onChange={contextWindow => change({ contextWindow })} />
      {previewWindow == null
        ? <small>{t(c, "automaticHint", { window: formatToken(context.defaultWindow, locale)! })}</small>
        : previewWindow > 0 && <small>{formatToken(previewWindow, locale)} · {t(c, draft.contextWindow != null ? "override" : existing?.catalogWindow ? "catalog" : "default")}</small>}
      {previewWindow != null && <ThresholdPreview window={previewWindow} context={context} />}
    </fieldset>
    {setup && <p className="global-model-key-hint"><LockKeyhole size={14} aria-hidden="true" />{t(m, "setupKeyHint")}</p>}
    {error != null && <div className="model-settings-error" role="alert">{presentError(locale, error)}{stale && <> <button type="button" disabled={reloading} onClick={async () => {
      setReloading(true);
      try { await onReload(); } finally { setReloading(false); }
    }}>{t(m, "reloadDiscard")}</button></>}</div>}
    {test.state !== "idle" && <p className={`model-settings-test-result ${test.state}`} role={test.state === "error" ? "alert" : "status"}>
      {setup && (test.state === "success" ? <CircleCheck size={15} aria-hidden="true" /> : test.state === "error" ? <TriangleAlert size={15} aria-hidden="true" /> : null)}
      {test.state === "testing" ? t(m, "testingConnection") : test.cause != null ? presentError(locale, test.cause) : test.state === "success" ? t(m, setup ? "setupTestSuccess" : "testSuccess") : test.message}
    </p>}
    <div className="model-settings-form-actions"><Button variant="outline" size="small" type="button" disabled={busy || unavailable || stale} onClick={(event) => { if (event.currentTarget.form) void connectionTest(event.currentTarget.form); }}>{setup && <Cable size={15} aria-hidden="true" />}{t(m, test.state === "testing" ? "testing" : "test")}</Button>
      {setup && onCancel && <Button type="button" variant="ghost" size="small" disabled={saving} onClick={onCancel}>{t(m, "setupLater")}</Button>}
      <Button variant="primary" size="small" type="submit" disabled={busy || unavailable || stale}>{t(m, saving ? "saving" : setup ? "setupSaveDefault" : editor.first ? "saveDefault" : "save")}</Button>
      {!setup && onCancel && <Button type="button" variant="ghost" size="small" disabled={saving} onClick={onCancel}>{t(m, "cancel")}</Button>}
    </div>
  </form>;
}
