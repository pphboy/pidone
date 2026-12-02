import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap } from "@codemirror/commands";
import { ArrowLeft, ChevronDown, ChevronRight, FileText, Folder } from "lucide-react";
import { api, ApiError } from "../api";
import { defineMessages, useI18n } from "../i18n";
import { Button } from "./ui";
import "./project-files.css";

const messages = defineMessages({
  title: "项目文件", root: "项目目录", preview: "文件预览", select: "选择一个文件", selectHint: "从目录打开文件，在这里查看原文。",
  back: "返回目录", readonly: "只读", loading: "正在加载…", empty: "目录为空", retry: "重试",
  invalid: "路径无效。", missing: "文件或目录不存在。", forbidden: "没有权限访问此位置。", tooLarge: "文件超过预览大小限制。",
  directoryTooLarge: "目录条目过多，无法显示。", unsupported: "此文件格式不支持文本预览。", unavailable: "无法读取项目文件。",
}, {
  title: "Project files", root: "Project directory", preview: "File preview", select: "Select a file", selectHint: "Open a file from the directory to read its contents here.",
  back: "Back to directory", readonly: "Read only", loading: "Loading…", empty: "This directory is empty", retry: "Retry",
  invalid: "Invalid path.", missing: "File or directory not found.", forbidden: "Access to this location is denied.", tooLarge: "The file exceeds the preview size limit.",
  directoryTooLarge: "This directory has too many entries to display.", unsupported: "This file format cannot be previewed as text.", unavailable: "Unable to read project files.",
});

type Entry = { name: string; path: string; kind: "directory" | "file" };
type ErrorKey = "invalid" | "missing" | "forbidden" | "tooLarge" | "directoryTooLarge" | "unsupported" | "unavailable";
function errorKey(error: unknown): ErrorKey {
  const codes: Record<string, ErrorKey> = {
    PROJECT_FILE_INVALID_PATH: "invalid", PROJECT_FILE_NOT_FOUND: "missing", PROJECT_FILE_FORBIDDEN: "forbidden",
    PROJECT_FILE_TOO_LARGE: "tooLarge", PROJECT_DIRECTORY_TOO_LARGE: "directoryTooLarge", PROJECT_FILE_UNSUPPORTED: "unsupported",
  };
  return error instanceof ApiError && error.code ? codes[error.code] ?? "unavailable" : "unavailable";
}
function Failure({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useI18n();
  return <div className="project-files-status" role="alert">{t(messages, errorKey(error))} <button type="button" onClick={retry}>{t(messages, "retry")}</button></div>;
}

function Directory({ path, selected, onSelect }: { path: string; selected: string | null; onSelect: (path: string) => void }) {
  const { t } = useI18n();
  const query = useQuery({ queryKey: ["project-files", path], queryFn: ({ signal }) => api<{ entries: Entry[] }>(`/api/project/files?path=${encodeURIComponent(path)}`, undefined, { signal }), retry: false, refetchOnWindowFocus: false });
  if (query.isPending) return <div className="project-files-status" role="status">{t(messages, "loading")}</div>;
  if (query.isError) return <Failure error={query.error} retry={() => void query.refetch()} />;
  if (!query.data.entries.length) return <div className="project-files-status">{t(messages, "empty")}</div>;
  return <ul className="project-files-list">{query.data.entries.map(entry => <DirectoryEntry key={entry.path} entry={entry} selected={selected} onSelect={onSelect} />)}</ul>;
}
function DirectoryEntry({ entry, selected, onSelect }: { entry: Entry; selected: string | null; onSelect: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  const directory = entry.kind === "directory";
  return <li><button type="button" className="project-files-row" aria-expanded={directory ? open : undefined} aria-pressed={!directory ? selected === entry.path : undefined} title={entry.name} onClick={() => directory ? setOpen(!open) : onSelect(entry.path)}>
    {directory ? open ? <ChevronDown /> : <ChevronRight /> : <span className="project-files-indent" />}{directory ? <Folder /> : <FileText />}<span className="project-files-name">{entry.name}</span>
  </button>{directory && open && <Directory path={entry.path} selected={selected} onSelect={onSelect} />}</li>;
}

function Reader({ path, active, reading }: { path: string; active: boolean; reading: boolean }) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const query = useQuery({ queryKey: ["project-file", path], queryFn: ({ signal }) => api<{ text: string }>(`/api/project/file?path=${encodeURIComponent(path)}`, undefined, { signal }), retry: false, refetchOnWindowFocus: false, gcTime: 0 });
  useEffect(() => {
    if (!host.current || !query.data) return;
    const view = new EditorView({ parent: host.current, state: EditorState.create({ doc: query.data.text, extensions: [EditorState.readOnly.of(true), EditorView.editable.of(false), lineNumbers(), keymap.of(defaultKeymap), EditorView.contentAttributes.of({ "aria-label": t(messages, "preview"), tabindex: "0" })] }) });
    editor.current = view;
    return () => { editor.current = null; view.destroy(); };
  }, [query.data, t]);
  useEffect(() => { if (active) editor.current?.requestMeasure(); }, [active, reading, query.data]);
  if (query.isPending) return <div className="project-files-status" role="status">{t(messages, "loading")}</div>;
  if (query.isError) return <Failure error={query.error} retry={() => void query.refetch()} />;
  return <div className="project-files-editor" ref={host} />;
}

export function ProjectFiles({ active }: { active: boolean }) {
  const { t } = useI18n();
  const [started, setStarted] = useState(active);
  const [selected, setSelected] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const root = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (active) setStarted(true); }, [active]);
  if (!started && !active) return null;
  return <section ref={root} className="project-files" data-mode={reading ? "reader" : "tree"} aria-label={t(messages, "title")}>
    <div className="project-files-body">
      <nav className="project-files-tree" aria-label={t(messages, "root")}><header className="project-files-head"><h1>{t(messages, "title")}</h1><span><Folder size={14} aria-hidden="true" /> {t(messages, "root")}</span></header>
        <Directory path="" selected={selected} onSelect={path => { setSelected(path); setReading(true); requestAnimationFrame(() => { if (root.current?.querySelector<HTMLElement>(".project-files-back")?.offsetParent) heading.current?.focus(); }); }} />
      </nav>
      <section className="project-files-reader" aria-label={t(messages, "preview")}><header className="project-files-head project-files-reader-head"><span className="project-files-back"><Button type="button" aria-label={t(messages, "back")} onClick={() => { setReading(false); requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('.project-files-row[aria-pressed="true"]')?.focus()); }}><ArrowLeft size={16} aria-hidden="true" /></Button><span className="project-files-back-tip">{t(messages, "back")}</span></span><h2 ref={heading} tabIndex={-1} title={selected ?? undefined}>{selected ?? t(messages, "preview")}</h2>{selected && <span>{t(messages, "readonly")}</span>}</header>
        {selected ? <Reader key={selected} path={selected} active={active} reading={reading} /> : <div className="project-files-placeholder"><strong>{t(messages, "select")}</strong><p>{t(messages, "selectHint")}</p></div>}
      </section>
    </div>
  </section>;
}
