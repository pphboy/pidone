import { projectApiPath, projectPage } from "../project-context";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PrototypeReference, PrototypeInfo } from "../../shared/prototype";
import { api, ApiError } from "../api";
import { defineMessages, useI18n } from "../i18n";
import { PreviewFrame } from "./preview-frame";
import { Eye, FileCode2, RefreshCw, Download } from "lucide-react";

const messages = defineMessages(
  {
    attachments: "附件",
    mode: "预览模式",
    preview: "渲染效果",
    source: "只读源码",
    refresh: "刷新",
    download: "导出 ZIP",
    unavailable: "原型文件不可用，请核对路径后刷新。",
    reviewChanged: "此原型与提案发布时的版本不一致，请让 Main 重新发布提案。",
    loading: "正在读取原型…",
    task: "查看关联 Task",
    file: "源文件",
    updated: "更新于 {date}",
    downloadError: "导出失败，请刷新后重试。",
  },
  {
    attachments: "Attachments",
    mode: "View mode",
    preview: "Preview",
    source: "Read-only source",
    refresh: "Refresh",
    download: "Export ZIP",
    unavailable: "Prototype unavailable. Check its path and refresh.",
    reviewChanged: "This prototype no longer matches the reviewed version. Ask Main to republish the proposal.",
    loading: "Loading prototype…",
    task: "View linked Task",
    file: "Source file",
    updated: "Updated {date}",
    downloadError: "Export failed. Refresh and try again.",
  },
);

// History contains lightweight references. Mount resource queries and frames
// only after the reference enters the chat scrollport or is opened explicitly.
export function ChatPrototype({title, children}: {title: string; children: ReactNode}) {
  const { t } = useI18n();
  const placeholder = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const node = placeholder.current;
    if (open || !node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting && entry.intersectionRatio > 0)) setOpen(true);
    }, {root: node.closest(".messages"), threshold: [0, 0.01]});
    observer.observe(node);
    return () => observer.disconnect();
  }, [open]);
  if (open) return children;
  return <div ref={placeholder} className="prototype-attachment">
    <strong>{title}</strong>
    <div className="prototype-actions">
      <button type="button" onClick={() => setOpen(true)}>{t(messages, "preview")}</button>
    </div>
  </div>;
}

export function PrototypeAttachment({
  item,
  inline = false,
  linkTask = false,
  frame,
  compact = false,
  detail = false,
  reviewBase,
}: {
  item: PrototypeReference;
  inline?: boolean;
  linkTask?: boolean;
  frame?: (url: string, retry: () => void) => ReactNode;
  compact?: boolean;
  detail?: boolean;
  reviewBase?: string;
}) {
  const { t, locale } = useI18n();
  const [mode, setMode] = useState<"preview" | "source" | null>(
    inline || detail ? "preview" : null,
  );
  const [file, setFile] = useState("index.html");
  const [epoch, refresh] = useState(0);
  const [downloadError, setDownloadError] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [owner, id, , name] = item.path.split("/");
  const base = reviewBase ?? `/api/prototypes/${owner}/${id}/${name}`;
  const readStatus = (error: unknown) => t(messages,
    error instanceof ApiError && error.code === "PROPOSAL_CHANGED" ? "reviewChanged" : error ? "unavailable" : "loading");
  const info = useQuery({
    queryKey: ["prototype", base, epoch],
    refetchOnMount: reviewBase ? "always" : undefined,
    retry: false,
    queryFn: ({ signal }) =>
      api<PrototypeInfo>(base + "/info", undefined, { signal }),
  });
  const available = info.isSuccess && (!reviewBase || info.isFetchedAfterMount);
  const textFiles =
    info.data?.files.filter((path) => /\.(html|css|js|svg)$/.test(path)) ?? [];
  const selected = textFiles.includes(file) ? file : "index.html";
  const source = useQuery({
    queryKey: ["prototype-source", base, selected, epoch],
    enabled: mode === "source" && available,
    retry: false,
    queryFn: ({ signal }) =>
      api<{ text: string }>(
        base +
          "/source/" +
          selected.split("/").map(encodeURIComponent).join("/"),
        undefined,
        { signal },
      ),
  });
  async function download() {
    setExporting(true);
    try {
      const res = await fetch(projectApiPath(base + "/archive"));
      if (!res.ok) throw new Error();
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = name + ".zip";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setDownloadError(true);
      void info.refetch();
    } finally {
      setExporting(false);
    }
  }
  const url = projectApiPath(base + "/files/index.html?reload=" + epoch);
  const version = /-v(\d+)\/$/.exec(item.path)?.[1];
  const retry = () => refresh((n) => n + 1);
  // The two reader hosts own the visible title and return path. This compact
  // variant only adds version/time/path metadata, mode switch and actions above
  // a canvas that fills the remaining bounded height.
  if (detail) return (
    <section
      className="prototype-attachment prototype-attachment-detail"
      aria-label={item.title}
    >
      <div className="prototype-detail-bar">
        <div className="prototype-detail-meta">
          {version && (
            <code className="prototype-path prototype-version">{`v${version}`}</code>
          )}
          {available && (
            <time dateTime={info.data.updatedAt}>
              {t(messages, "updated", {
                date: new Date(info.data.updatedAt).toLocaleString(locale),
              })}
            </time>
          )}
          <code className="prototype-detail-path" title={item.path}>
            {item.path}
          </code>
        </div>
        <div className="prototype-actions prototype-detail-tools">
          <div
            className="prototype-mode-toggle"
            role="group"
            aria-label={t(messages, "mode")}
          >
            {(["preview", "source"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                title={t(messages, tab)}
                disabled={!available}
                aria-pressed={mode === tab}
                onClick={async () => {
                  if ((await info.refetch()).isSuccess) setMode(tab);
                }}
              >
                {tab === "preview" ? (
                  <Eye size={15} aria-hidden="true" />
                ) : (
                  <FileCode2 size={15} aria-hidden="true" />
                )}
                <span>{t(messages, tab)}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="prototype-icon-button"
            aria-label={t(messages, "refresh")}
            title={t(messages, "refresh")}
            onClick={() => {
              setDownloadError(false);
              retry();
            }}
          >
            <RefreshCw size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="prototype-icon-button"
            aria-label={t(messages, "download")}
            title={t(messages, "download")}
            disabled={!available || exporting}
            onClick={() => void download()}
          >
            <Download size={16} aria-hidden="true" />
          </button>
          {linkTask && info.data?.taskId && (
            <a href={projectPage() + "?task=" + id}>{t(messages, "task")}</a>
          )}
        </div>
      </div>
      <div className="prototype-detail-body">
        {!available && (
          <div className="prototype-render-status" role="status">
            <p>{readStatus(info.error)}</p>
          </div>
        )}
        {available && downloadError && (
          <p className="prototype-detail-status" role="status">
            {t(messages, "downloadError")}
          </p>
        )}
        {available &&
          mode === "preview" &&
          (frame ? (
            frame(url, retry)
          ) : (
            <PreviewFrame key={url} source={url} title={item.title} />
          ))}
        {available && mode === "source" && (
          <>
            <div
              role="group"
              aria-label={t(messages, "file")}
              className="prototype-file-list"
            >
              {textFiles.map((path) => (
                <button
                  type="button"
                  key={path}
                  aria-pressed={selected === path}
                  onClick={() => setFile(path)}
                >
                  {path}
                </button>
              ))}
            </div>
            {source.isSuccess ? (
              <pre tabIndex={0}>{source.data.text}</pre>
            ) : (
              <p className="prototype-detail-status" role="status">
                {readStatus(source.error)}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
  if (compact) return (
    <section className="prototype-compact" aria-label={item.title}>
      {!available ? <div className="prototype-compact-status" role="status">
        {readStatus(info.error)}
        {info.isError && <button type="button" onClick={() => refresh(n => n + 1)}>{t(messages, "refresh")}</button>}
      </div> : frame ? frame(url, () => refresh(n => n + 1)) : <PreviewFrame key={url} source={url} title={item.title} onRetry={() => refresh(n => n + 1)} />}
    </section>
  );
  return (
    <section className="prototype-attachment" aria-label={item.title}>
      <strong>{item.title}</strong>
      <code className="prototype-path">{item.path}</code>
      {available && (
        <time dateTime={info.data.updatedAt}>
          {t(messages, "updated", {
            date: new Date(info.data.updatedAt).toLocaleString(locale),
          })}
        </time>
      )}
      <div className="prototype-actions">
        {(["preview", "source"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            disabled={!available}
            aria-pressed={mode === tab}
            onClick={async () => {
              if ((await info.refetch()).isSuccess) setMode(tab);
            }}
          >
            {t(messages, tab)}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            setDownloadError(false);
            retry();
          }}
        >
          {t(messages, "refresh")}
        </button>
        <button
          type="button"
          disabled={!available || exporting}
          onClick={() => void download()}
        >
          {t(messages, "download")}
        </button>
        {linkTask && info.data?.taskId && (
          <a href={projectPage() + "?task=" + id}>{t(messages, "task")}</a>
        )}
      </div>
      {!available && (
        <p role="status">
          {readStatus(info.error)}
        </p>
      )}
      {downloadError && available && (
        <p role="status">{t(messages, "downloadError")}</p>
      )}
      {available &&
        mode === "preview" &&
        (frame ? frame(url, retry) : <PreviewFrame key={url} source={url} title={item.title} />)}
      {available && mode === "source" && (
        <>
          <div
            role="group"
            aria-label={t(messages, "file")}
            className="prototype-file-list"
          >
            {textFiles.map((path) => (
              <button
                type="button"
                key={path}
                aria-pressed={selected === path}
                onClick={() => setFile(path)}
              >
                {path}
              </button>
            ))}
          </div>
          {source.isSuccess ? (
            <pre tabIndex={0}>{source.data.text}</pre>
          ) : (
            <p role="status">
              {readStatus(source.error)}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function PrototypeAttachments({
  items,
  inChat = false,
  detail = false,
}: {
  items?: PrototypeReference[];
  inChat?: boolean;
  detail?: boolean;
}) {
  const { t } = useI18n();
  if (!items?.length) return null;
  return (
    <section className="prototype-list">
      <h3>{t(messages, "attachments")}</h3>
      {items.map(item => inChat ? (
        <ChatPrototype key={item.path} title={item.title}>
          <PrototypeAttachment item={item} />
        </ChatPrototype>
      ) : <PrototypeAttachment key={item.path} item={item} detail={detail} />)}
    </section>
  );
}
