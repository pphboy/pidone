import { useCallback, useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ModelSettings } from "../../shared/model-settings";
import { useI18n } from "../i18n";
import { globalSkillLoadingMessages as m } from "../i18n/global-skill-loading.messages";
import { Button, DialogCloseButton, DialogHeader } from "./ui";
import { GlobalSkillLoading } from "./global-skill-loading";
import { ModelConfiguration, type ModelWrite } from "./model-configuration";
import { dismissModelListOnBackdrop, dismissModelListOnEscape, keepModelListBackdropFocus } from "./model-list";
import { useToastHost } from "./toast";

export function FirstRunSetup({ open, onClose, onCompleted, query }: { open: boolean; onClose(): void; onCompleted(): void; query: UseQueryResult<ModelSettings, Error> }) {
  const { t } = useI18n(); const [panel, setPanel] = useState<"skills" | "model" | "done">("skills");
  const [count, setCount] = useState(0), [pending, setPending] = useState<ModelWrite>(null);
  const doneButton = useRef<HTMLButtonElement>(null), skillsTab = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const setToastHost = useToastHost();
  const setDialog = useCallback((node: HTMLDivElement | null) => { dialog.current = node; setToastHost(node); }, [setToastHost]);
  useEffect(() => { if (panel === "done") doneButton.current?.focus(); }, [panel]);
  return <Dialog.Root open={open} onOpenChange={value => { if (!value && !pending) onClose(); }}><Dialog.Portal><Dialog.Overlay className="model-settings-overlay" onMouseDown={e => keepModelListBackdropFocus(e, dialog.current)}/><Dialog.Content ref={setDialog} className="model-settings-dialog first-run-dialog" onPointerDownOutside={e => dismissModelListOnBackdrop(e, dialog.current)} onInteractOutside={e => { if (pending) e.preventDefault(); }} onEscapeKeyDown={e => { if (panel === "model" && dismissModelListOnEscape(e, dialog.current)) return; if (pending) e.preventDefault(); }} onCloseAutoFocus={e => { e.preventDefault(); document.querySelector<HTMLButtonElement>("[data-model-settings-trigger]")?.focus(); }}>
    <DialogHeader className="model-settings-heading" title={<Dialog.Title>{t(m, "welcome")}</Dialog.Title>}><Dialog.Close asChild><DialogCloseButton disabled={!!pending} label={t(m, "close")} /></Dialog.Close></DialogHeader><Dialog.Description className="sr-only">{t(m, "intro")}</Dialog.Description>
    {panel !== "done" && <div className="first-run-tabs"><button ref={skillsTab} type="button" aria-pressed={panel === "skills"} disabled={!!pending} onClick={() => setPanel("skills")}>{t(m, "skills")}</button><button type="button" aria-pressed={panel === "model"} disabled={!!pending} onClick={() => setPanel("model")}>{t(m, "model")}</button></div>}
    <div className="first-run-body"><div className="first-run-panel" hidden={panel !== "skills"}><GlobalSkillLoading mode="firstRun" onCancel={onClose} onSaved={result => { setCount(result.addedCount); onCompleted(); setPanel("done"); }}/></div><div className="first-run-panel first-run-model" hidden={panel !== "model"}><ModelConfiguration scope="global" visible={open && panel === "model"} query={query} pending={pending} setPending={setPending} onClose={() => { setPanel("skills"); requestAnimationFrame(() => skillsTab.current?.focus()); }} onFirstSaved={() => { setPanel("skills"); requestAnimationFrame(() => skillsTab.current?.focus()); }} homeSetup /></div>{panel === "done" && <div className="first-run-done" role="status"><h2>{t(m, "done", { count })}</h2><p>{t(m, "doneInfo")}</p><Button ref={doneButton} type="button" variant="primary" onClick={onClose}>{t(m, "finish")}</Button></div>}</div>
  </Dialog.Content></Dialog.Portal></Dialog.Root>;
}
