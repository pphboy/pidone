import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ExternalLink, Layers } from "lucide-react";
import type {
  PreviewVariant,
  VisualPreview,
} from "../../shared/visual-preview";
import type { Message } from "../../shared/contracts";
import { api } from "../api";
import { useI18n } from "../i18n";
import { chatMessages as m } from "../i18n/chat.messages";
import { ChatPrototype, PrototypeAttachment } from "./prototype-attachment";
import "./visual-preview.css";

type View = Record<string, string>;
const viewMessage = "pidone-preview-view";

// Only small navigation identifiers are handed to another window, never arbitrary markup.
function readView(value: unknown): View | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const entries = Object.entries(value);
  if (
    entries.length > 8 ||
    entries.some(
      ([k, v]) =>
        !/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(k) ||
        typeof v !== "string" ||
        !/^[\p{L}\p{N}_.:-]{1,80}$/u.test(v),
    )
  )
    return undefined;
  return Object.fromEntries(entries);
}
function fragmentView(): View {
  try {
    return location.hash.length <= 10000
      ? (readView(JSON.parse(decodeURIComponent(location.hash.slice(1)))) ?? {})
      : {};
  } catch {
    return {};
  }
}

function PreviewFrame({
  variant,
  initial,
  onView,
  onEscape,
  source,
}: {
  variant: PreviewVariant;
  initial: View;
  onView(value: View): void;
  onEscape?(): void;
  source?: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  // Freeze the bootstrap document for the lifetime of this variant. Reporting a tab
  // change must not reload the frame which just reported it.
  const [initialView] = useState(initial);
  const [doc] = useState(() => {
    const policy =
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
    const bridge = `window.piPreview = {view:${JSON.stringify(initial)},setView(value){this.view=value;parent.postMessage({type:"${viewMessage}",view:value},"*")}};
      addEventListener("keydown",e=>{if(e.isTrusted && e.key==="Escape")parent.postMessage({type:"pidone-preview-escape"},"*")});`;
    return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><script>${bridge}</script>${variant.content}`;
  });
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (
        !frame.current ||
        event.source !== frame.current.contentWindow ||
        event.origin !== "null"
      )
        return;
      if (event.data?.type === "pidone-preview-escape") onEscape?.();
      if (event.data?.type !== viewMessage) return;
      const view = readView(event.data.view);
      if (view) onView(view);
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [onView, onEscape]);
  return (
    <iframe
      ref={frame}
      title={variant.label}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={source ? undefined : doc}
      src={source ? source + "#" + encodeURIComponent(JSON.stringify(initialView)) : undefined}
    />
  );
}

function PreviewDisplay({
  document: preview,
  sessionId,
  messageId,
  detached = false,
}: {
  document: VisualPreview;
  sessionId: string;
  messageId: string;
  detached?: boolean;
}) {
  const { t } = useI18n();
  const params = new URLSearchParams(location.search);
  const sameRevision =
    detached && params.get("revision") === String(preview.revision);
  const [id, select] = useState(
    () => (sameRevision && params.get("variant")) || preview.defaultVariantId,
  );
  const variant =
    preview.variants.find((v) => v.id === id) ?? preview.variants[0]!;
  const [view, setView] = useState<View>(() =>
    sameRevision ? fragmentView() : {},
  );
  const [expanded, setExpanded] = useState(true);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  function fold() {
    setExpanded(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!detached || !expanded) return;
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") fold();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [detached, expanded]);
  const url = new URL("/preview", location.origin);
  url.search = new URLSearchParams({
    session: sessionId,
    message: messageId,
    variant: variant.id,
    revision: String(preview.revision),
  }).toString();
  if (Object.keys(view).length)
    url.hash = encodeURIComponent(JSON.stringify(view));
  const choices = preview.variants.length > 1 && (
    <div className="vp-choices" role="group" aria-label={t(m, "previewChoices")}>
      {preview.variants.map((v) => (
        <button
          type="button"
          key={v.id}
          aria-pressed={variant.id === v.id}
          onClick={() => {
            if (v.id !== id) {
              select(v.id);
              setView({});
            }
          }}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
  const content =
    variant.prototype ? (
      <PrototypeAttachment key={variant.prototype.path} item={variant.prototype} inline linkTask
        frame={src => <PreviewFrame key={src} source={src} variant={variant} initial={view} onView={setView}
          onEscape={detached && expanded ? fold : undefined} />} />
    ) : variant.format === "html" ? (
      <PreviewFrame
        key={variant.id}
        variant={variant}
        initial={view}
        onView={setView}
        onEscape={detached && expanded ? fold : undefined}
      />
    ) : (
      <img
        alt={variant.description || variant.label}
        src={
          variant.format === "svg"
            ? "data:image/svg+xml;charset=utf-8," +
              encodeURIComponent(variant.content)
            : "data:image/" + variant.format + ";base64," + variant.content
        }
      />
    );
  if (detached)
    return (
      <main className="vp-window" aria-label={preview.title}>
        <div className="vp-surface">{content}</div>
        <aside className="vp-tools" aria-label={t(m, "previewToolsLabel")}>
          <button
            ref={trigger}
            className="vp-trigger"
            aria-controls={panelId}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <Layers size={16} />
            {t(m, "previewTools")}
            <ChevronDown size={14} />
          </button>
          <div id={panelId} hidden={!expanded} className="vp-panel">
            <strong>{preview.title}</strong>
            {choices}
            <p>{variant.description || variant.label}</p>
            <a href={`/?chat=${encodeURIComponent(sessionId)}`}>
              {t(m, "originalChat")}
            </a>
          </div>
        </aside>
      </main>
    );
  return (
    <section className="vp-card" aria-label={preview.title}>
      <header>
        <strong>{preview.title}</strong>
        <a href={url.href} target="_blank" rel="noopener noreferrer">
          {t(m, "newWindow")} <ExternalLink size={13} />
        </a>
      </header>
      <div className="vp-inline">
        <div className="vp-surface">{content}</div>
        {choices}
      </div>
      {variant.description && <p>{variant.description}</p>}
    </section>
  );
}

function PreviewResource({
  sessionId,
  messageId,
  revision,
  detached,
}: {
  sessionId: string;
  messageId: string;
  revision?: number;
  detached?: boolean;
}) {
  const { t } = useI18n();
  const valid =
    /^S-[a-zA-Z0-9-]+$/.test(sessionId) && /^msg-[a-f0-9]+$/.test(messageId);
  const query = useQuery({
    queryKey: ["visual-preview", sessionId, messageId, revision],
    queryFn: ({ signal }) =>
      api<VisualPreview>(
        `/api/sessions/${sessionId}/previews/${messageId}`,
        undefined,
        { signal },
      ),
    enabled: valid,
    staleTime: Infinity,
    retry: false,
  });
  if (!valid || query.isError)
    return (
      <p role="status" className="vp-status">
        {t(m, "previewUnavailable")}
      </p>
    );
  if (!query.data)
    return (
      <p role="status" className="vp-status">
        {t(m, "previewLoading")}
      </p>
    );
  return (
    <PreviewDisplay
      key={query.data.revision}
      document={query.data}
      sessionId={sessionId}
      messageId={messageId}
      detached={detached}
    />
  );
}
export function MessagePreview({ message }: { message: Message }) {
  const resource = (
    <PreviewResource
      sessionId={message.sessionId}
      messageId={message.id}
      revision={message.preview?.revision}
    />
  );
  if (!message.preview?.variants.some(variant => variant.format === "html")) return resource;
  return <ChatPrototype title={message.preview.title}>{resource}</ChatPrototype>;
}
export function PreviewWindow() {
  const params = new URLSearchParams(location.search);
  return (
    <PreviewResource
      detached
      sessionId={params.get("session") ?? ""}
      messageId={params.get("message") ?? ""}
    />
  );
}
