import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { chatMessages as m } from "../i18n/chat.messages";

export type PreviewView = Record<string, string>;
const viewMessage = "pidone-preview-view";
const previewTimeout = 8000;

// Only small navigation identifiers are handed to another window.
export function readPreviewView(value: unknown): PreviewView | undefined {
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
  ) return undefined;
  return Object.fromEntries(entries);
}

export function PreviewFrame({
  title,
  initial,
  onView,
  onEscape,
  source,
  content,
  onRetry,
}: {
  title: string;
  initial?: PreviewView;
  onView?(value: PreviewView): void;
  onEscape?(): void;
  source?: string;
  content?: string;
  onRetry?(): void;
}) {
  const { t } = useI18n();
  const frame = useRef<HTMLIFrameElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(source ? "loading" : "ready");
  // View changes reported by the iframe must not reload its bootstrap document.
  const [src] = useState(() => source && initial ? source + "#" + encodeURIComponent(JSON.stringify(initial)) : source);
  const [doc] = useState(() => {
    if (content === undefined) return undefined;
    const policy =
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
    const bridge = `window.piPreview = {view:${JSON.stringify(initial ?? {})},setView(value){this.view=value;parent.postMessage({type:"${viewMessage}",view:value},"*")}};
      addEventListener("keydown",e=>{if(e.isTrusted && e.key==="Escape")parent.postMessage({type:"pidone-preview-escape"},"*")});`;
    return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><script>${bridge}</script>${content}`;
  });

  useLayoutEffect(() => {
    function receive(event: MessageEvent) {
      if (
        !frame.current ||
        event.source !== frame.current.contentWindow ||
        event.origin !== "null"
      ) return;
      switch (event.data?.type) {
        case "pidone-preview-ready":
          if (source) setStatus((current) => current === "loading" ? "ready" : current);
          break;
        case "pidone-preview-error":
          if (source) setStatus((current) => current === "loading" ? "error" : current);
          break;
        case "pidone-preview-escape":
          onEscape?.();
          break;
        case viewMessage: {
          const view = readPreviewView(event.data.view);
          if (view) onView?.(view);
          break;
        }
      }
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [source, onView, onEscape]);

  useEffect(() => {
    if (status !== "loading") return;
    const timer = window.setTimeout(() => {
      setStatus((current) => current === "loading" ? "error" : current);
    }, previewTimeout);
    return () => window.clearTimeout(timer);
  }, [status]);

  const iframe = status !== "error" && (
    <iframe
      ref={frame}
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      src={src}
      srcDoc={doc}
      inert={status === "loading"}
    />
  );
  if (!source) return iframe;
  return (
    <div className="prototype-render" data-state={status}>
      {iframe}
      {status !== "ready" && (
        <div className="prototype-render-status" role="status">
          <span>{t(m, status === "loading" ? "prototypeRendering" : "prototypeRenderFailed")}</span>
          {status === "error" && onRetry && <button type="button" onClick={onRetry}>{t(m, "previewRefresh")}</button>}
        </div>
      )}
    </div>
  );
}
