import { projectPage } from "../project-context";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ExternalLink, Layers, Maximize2, X } from "lucide-react";
import type { PreviewVariant, VisualPreview } from "../../shared/visual-preview";
import type { Message, TaskView } from "../../shared/contracts";
import { api } from "../api";
import { useI18n } from "../i18n";
import { chatMessages as m } from "../i18n/chat.messages";
import { useUI } from "../state";
import { ChatPrototype, PrototypeCanvas, usePrototypeResource } from "./prototype-attachment";
import { PreviewFrame, type PreviewView } from "./preview-frame";
import { previewWindowUrl, readPreviewWindowSource, readPreviewWindowView } from "./preview-window";
import "./visual-preview.css";

function PreviewChoices({ preview, active, select }: {
  preview: VisualPreview;
  active: string;
  select(id: string): void;
}) {
  const { t } = useI18n();
  if (preview.variants.length < 2) return null;
  return <div className="vp-choices" role="group" aria-label={t(m, "previewChoices")}>
    {preview.variants.map(v => <button key={v.id} type="button" title={v.label} aria-pressed={v.id === active} onClick={() => select(v.id)}>{v.label}</button>)}
  </div>;
}

function PreviewPicture({ variant }: { variant: PreviewVariant }) {
  const src = variant.format === "svg"
    ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(variant.content)
    : "data:image/" + variant.format + ";base64," + variant.content;
  return <img alt={variant.description || variant.label} src={src} />;
}

function PictureWindow({ preview, initial, sessionId, messageId }: { preview: VisualPreview; initial: PreviewVariant; sessionId: string; messageId: string }) {
  const { t } = useI18n();
  const [variant, setVariant] = useState(initial);
  const [expanded, setExpanded] = useState(true);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!expanded) return;
    function key(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setExpanded(false);
      trigger.current?.focus({ preventScroll: true });
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [expanded]);
  function select(id: string) {
    const next = preview.variants.find(v => v.id === id)!;
    if (next.format !== "html") setVariant(next);
    // Enter a clean window document, not the picture tools with an iframe attached.
    else location.assign(previewWindowUrl({ session: sessionId, message: messageId, revision: String(preview.revision), variant: id }));
  }
  return <main className="vp-window" aria-label={preview.title}>
    <div className="vp-surface"><PreviewPicture variant={variant} /></div>
    <aside className="vp-tools" aria-label={t(m, "previewToolsLabel")}>
      <button type="button" ref={trigger} className="vp-trigger" aria-controls={panelId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <Layers size={16} aria-hidden="true" />{t(m, "previewTools")}<ChevronDown size={14} aria-hidden="true" />
      </button>
      <div id={panelId} hidden={!expanded} className="vp-panel">
        <strong>{preview.title}</strong>
        <PreviewChoices preview={preview} active={variant.id} select={select} />
        <p>{variant.description || variant.label}</p>
        <a href={projectPage() + `?chat=${encodeURIComponent(sessionId)}`}>{t(m, "originalChat")}</a>
      </div>
    </aside>
  </main>;
}

function PreviewDisplay({ preview, sessionId, messageId }: { preview: VisualPreview; sessionId: string; messageId: string }) {
  const { t } = useI18n();
  const [id, setId] = useState(preview.defaultVariantId);
  const variant = preview.variants.find(v => v.id === id) ?? preview.variants[0]!;
  const [view, setView] = useState<PreviewView>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const resource = usePrototypeResource(variant.prototype);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const restore = node.open && !dialogOpen;
    if (node.open) node.close();
    // Opening the non-modal presentation must not steal focus from Chat.
    if (dialogOpen) node.showModal(); else node.open = true;
    if (dialogOpen || restore) trigger.current?.focus({ preventScroll: true });
  }, [dialogOpen]);
  const openLabel = t(m, "openPreviewWindow");
  const dialogLabel = t(m, dialogOpen ? "closePreview" : "expandPreview");
  const url = previewWindowUrl({ session: sessionId, message: messageId, revision: String(preview.revision), variant: variant.id }, view);
  const choices = <PreviewChoices preview={preview} active={variant.id} select={next => {
    if (next === variant.id) return;
    setId(next);
    setView(undefined);
  }} />;
  const picture = <PreviewPicture variant={variant} />;

  if (!preview.variants.some(v => v.format === "html")) return <section className="vp-card" aria-label={preview.title}>
    <header>
      <strong>{preview.title}</strong>
      <a href={url} target="_blank" rel="noopener noreferrer">{t(m, "newWindow")} <ExternalLink size={13} aria-hidden="true" /></a>
    </header>
    <div className="vp-inline"><div className="vp-surface">{picture}</div>{choices}</div>
    {variant.description && <p>{variant.description}</p>}
  </section>;

  const onEscape = dialogOpen ? () => setDialogOpen(false) : undefined;
  const closeLabel = dialogOpen ? <X size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />;
  const taskId = resource.metadata?.taskId;
  return <section className="vp-card vp-html-card" aria-label={preview.title}>
    <div className={`vp-dialog-placeholder${preview.variants.length > 1 ? " vp-with-choices" : ""}`}>
      <dialog ref={dialog} className={dialogOpen ? "vp-dialog vp-expanded" : "vp-dialog vp-embedded"} aria-label={preview.title} role={dialogOpen ? "dialog" : "group"} aria-modal={dialogOpen || undefined}
        onCancel={event => { event.preventDefault(); setDialogOpen(false); }}>
        <header className="vp-preview-bar">
          <strong title={preview.title}>{preview.title}</strong>
          {choices}
          <div className="vp-dialog-actions">
            <a className="vp-icon" data-hover-tip href={url} target="_blank" rel="noopener noreferrer" aria-label={openLabel}>
              <ExternalLink size={16} aria-hidden="true" /><span className="vp-tooltip" aria-hidden="true">{openLabel}</span>
            </a>
            <button ref={trigger} type="button" className="vp-icon" data-hover-tip aria-label={dialogLabel} aria-haspopup={dialogOpen ? undefined : "dialog"} onClick={() => setDialogOpen(!dialogOpen)}>
              {closeLabel}<span className="vp-tooltip" aria-hidden="true">{dialogLabel}</span>
            </button>
          </div>
        </header>
        <div className="vp-surface vp-dialog-surface">
          {variant.prototype ? <PrototypeCanvas key={variant.id} resource={resource} title={variant.label} initial={view} onView={setView} onEscape={onEscape} />
            : variant.format === "html" ? <PreviewFrame key={variant.id} content={variant.content} title={variant.label} onView={setView} onEscape={onEscape} />
            : picture}
        </div>
      </dialog>
    </div>
    {taskId && <div className="vp-linked-task">
      <a href={projectPage() + `?task=${encodeURIComponent(taskId)}`} onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        useUI.getState().set({ selectedTask: taskId });
      }}>{t(m, "linkedPrototypeTask")}</a>
    </div>}
  </section>;
}

function useMessagePreview(sessionId: string, messageId: string, revision: number | string | undefined) {
  return useQuery({
    queryKey: ["visual-preview", sessionId, messageId, revision],
    queryFn: ({ signal }) => api<VisualPreview>(`/api/sessions/${sessionId}/previews/${messageId}`, undefined, { signal }),
    staleTime: Infinity,
    retry: false,
  });
}

function PreviewStatus({ state, retry }: { state: "loading" | "message" | "window"; retry?: () => void }) {
  const { t } = useI18n();
  return <div role="status" className="vp-status">
    {t(m, state === "loading" ? "previewLoading" : state === "window" ? "previewWindowUnavailable" : "previewUnavailable")}
    {retry && <> <button type="button" onClick={retry}>{t(m, "previewRefresh")}</button></>}
  </div>;
}

function PreviewResource({ message }: { message: Message }) {
  const query = useMessagePreview(message.sessionId, message.id, message.preview?.revision);
  if (query.isError) return <PreviewStatus state="message" retry={() => void query.refetch()} />;
  if (!query.data) return <PreviewStatus state="loading" />;
  return <PreviewDisplay key={query.data.revision} preview={query.data} sessionId={message.sessionId} messageId={message.id} />;
}

export function MessagePreview({ message }: { message: Message }) {
  const resource = <PreviewResource message={message} />;
  if (!message.preview?.variants.some(variant => variant.format === "html")) return resource;
  return <ChatPrototype title={message.preview.title}>{resource}</ChatPrototype>;
}

function CanvasWindow({ title, variant }: { title: string; variant: Pick<PreviewVariant, "label" | "prototype" | "content"> }) {
  const [initial] = useState(() => readPreviewWindowView(location.hash));
  const resource = usePrototypeResource(variant.prototype);
  return <main className="vp-window" aria-label={title}>
    <div className="vp-surface">{variant.prototype
      ? <PrototypeCanvas resource={resource} title={variant.label} initial={initial} />
      : <PreviewFrame title={variant.label} content={variant.content} initial={initial} />}</div>
  </main>;
}

function MessageWindow({ session, message, revision, variant: id }: { session: string; message: string; revision: string; variant: string }) {
  const query = useMessagePreview(session, message, revision);
  if (query.isError) return <PreviewStatus state="window" retry={() => void query.refetch()} />;
  if (!query.data) return <PreviewStatus state="loading" />;
  const preview = query.data;
  const variant = preview.variants.find(v => v.id === id);
  if (String(preview.revision) !== revision || !variant) return <PreviewStatus state="window" />;
  return variant.format === "html" ? <CanvasWindow title={preview.title} variant={variant} />
    : <PictureWindow preview={preview} initial={variant} sessionId={session} messageId={message} />;
}

function TaskWindow({ task, prototype }: { task: string; prototype: string }) {
  const query = useQuery({
    queryKey: ["preview-task", task, prototype],
    queryFn: ({ signal }) => api<TaskView>(`/api/tasks/${task}`, undefined, { signal }),
    staleTime: Infinity,
    retry: false,
  });
  if (query.isError) return <PreviewStatus state="window" retry={() => void query.refetch()} />;
  if (!query.data) return <PreviewStatus state="loading" />;
  const reference = query.data.id === task && !query.data.deletedAt && query.data.prototypes?.find(ref => ref.path === prototype);
  if (!reference) return <PreviewStatus state="window" />;
  return <CanvasWindow title={reference.title} variant={{ label: reference.title, prototype: reference, content: "" }} />;
}

export function PreviewWindow() {
  const source = readPreviewWindowSource(location.search);
  if (!source) return <PreviewStatus state="window" />;
  return source.kind === "message" ? <MessageWindow {...source} /> : <TaskWindow {...source} />;
}
