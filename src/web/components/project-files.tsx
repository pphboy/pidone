import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap } from "@codemirror/commands";
import { ArrowLeft, ChevronDown, ChevronRight, FileText, Folder, Search, X } from "lucide-react";
import { api, ApiError } from "../api";
import { defineMessages, useI18n } from "../i18n";
import { Button } from "./ui";
import "./project-files.css";

const messages = defineMessages({
  title: "项目文件", root: "项目目录", preview: "文件预览", select: "选择一个文件", selectHint: "从目录打开文件，在这里查看原文。",
  back: "返回目录", backResults: "返回搜索结果", readonly: "只读", loading: "正在加载…", empty: "目录为空", retry: "重试", ignoredDirectory: "Git 忽略目录",
  search: "搜索文件名或路径", searchPlaceholder: "文件名或路径", clear: "清空搜索", results: "搜索结果", noResults: "没有匹配的文件。试试更短的文件名或路径。", limited: "搜索受限，可能未扫描全部文件，无法保证找到所有匹配项。", rootPath: "项目根目录", searchFailed: "搜索失败。", matches: "匹配文件", highlighted: "当前选中",
  invalid: "路径无效。", missing: "文件或目录不存在。", forbidden: "没有权限访问此位置。", tooLarge: "文件超过预览大小限制。",
  directoryTooLarge: "目录条目过多，无法显示。", unsupported: "此文件格式不支持文本预览。", unavailable: "无法读取项目文件。",
}, {
  title: "Project files", root: "Project directory", preview: "File preview", select: "Select a file", selectHint: "Open a file from the directory to read its contents here.",
  back: "Back to directory", backResults: "Back to search results", readonly: "Read only", loading: "Loading…", empty: "This directory is empty", retry: "Retry", ignoredDirectory: "Git-ignored directory",
  search: "Search file names or paths", searchPlaceholder: "File name or path", clear: "Clear search", results: "Search results", noResults: "No matching files. Try a shorter name or path.", limited: "Search was limited; not all files may have been scanned, so matches may be missing.", rootPath: "Project root", searchFailed: "Search failed.", matches: "matching files", highlighted: "Highlighted",
  invalid: "Invalid path.", missing: "File or directory not found.", forbidden: "Access to this location is denied.", tooLarge: "The file exceeds the preview size limit.",
  directoryTooLarge: "This directory has too many entries to display.", unsupported: "This file format cannot be previewed as text.", unavailable: "Unable to read project files.",
});

type Entry = { name: string; path: string; kind: "directory" | "file"; gitIgnored?: true };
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
  const { t } = useI18n();
  const descriptionId = useId();
  const directory = entry.kind === "directory";
  const ignored = directory && entry.gitIgnored === true;
  return <li><button type="button" className="project-files-row" data-ignored={ignored || undefined} aria-describedby={ignored ? descriptionId : undefined} aria-expanded={directory ? open : undefined} aria-pressed={!directory ? selected === entry.path : undefined} title={entry.name} onClick={() => directory ? setOpen(!open) : onSelect(entry.path)}>
    {directory ? open ? <ChevronDown /> : <ChevronRight /> : <span className="project-files-indent" />}{directory ? <Folder className="project-files-entry-icon" /> : <FileText />}<span className="project-files-name">{entry.name}</span>
  </button>{ignored && <span id={descriptionId} className="sr-only">{t(messages, "ignoredDirectory")}</span>}{directory && open && <Directory path={entry.path} selected={selected} onSelect={onSelect} />}</li>;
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
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const [value, setValue] = useState("");
  const [committed, setCommitted] = useState("");
  const [highlight, setHighlight] = useState(-1);
  const [origin, setOrigin] = useState<"tree" | "search">("tree");
  const term = committed.trim();
  const searching = value.trim().length > 0;
  const search = useQuery({ queryKey: ["project-search", term], queryFn: ({ signal }) => api<{ entries: { name: string; path: string }[]; limited: boolean }>(`/api/project/search?q=${encodeURIComponent(term)}`, undefined, { signal }), enabled: !!term && !composing.current && value === committed, retry: false, refetchOnWindowFocus: false });
  const entries = value === committed && term && !search.isFetching && !search.isError && !composing.current ? search.data?.entries ?? [] : [];
  const select = (path: string, from: "tree" | "search") => { setSelected(path); setOrigin(from); setReading(true); requestAnimationFrame(() => { if (root.current?.querySelector<HTMLElement>(".project-files-back")?.offsetParent) heading.current?.focus(); }); };
  const clear = () => { setValue(""); setCommitted(""); setHighlight(-1); input.current?.focus(); };
  useEffect(() => { if (active) setStarted(true); }, [active]);
  if (!started && !active) return null;
  return <section ref={root} className="project-files" data-mode={reading ? "reader" : "tree"} aria-label={t(messages, "title")}>
    <div className="project-files-body">
      <nav className="project-files-tree" aria-label={t(messages, "root")}><header className="project-files-head"><h1>{t(messages, "title")}</h1>
        <div className="project-files-search"><Search size={16} aria-hidden="true" /><input ref={input} type="search" maxLength={256} aria-label={t(messages, "search")} placeholder={t(messages, "searchPlaceholder")} value={value} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={event => { composing.current = false; setCommitted(event.currentTarget.value); setHighlight(-1); }} onChange={event => { const next = event.target.value; setValue(next); setHighlight(-1); if (!composing.current) setCommitted(next); }} onKeyDown={event => {
          if (event.nativeEvent.isComposing || composing.current) return;
          if (event.key === "Escape" && value) { event.preventDefault(); clear(); }
          if ((event.key === "ArrowDown" || event.key === "ArrowUp") && entries.length) { event.preventDefault(); const next = highlight < 0 ? (event.key === "ArrowDown" ? 0 : entries.length - 1) : Math.max(0, Math.min(entries.length - 1, highlight + (event.key === "ArrowDown" ? 1 : -1))); setHighlight(next); root.current?.querySelectorAll<HTMLButtonElement>(".project-files-result")[next]?.scrollIntoView({ block: "nearest" }); }
          if (event.key === "Enter" && entries.length) { event.preventDefault(); select(entries[Math.max(0, highlight)]!.path, "search"); }
        }} />{value && <button type="button" aria-label={t(messages, "clear")} onClick={clear}><X size={15} aria-hidden="true" /></button>}</div></header>
        <div className="project-files-tree-scroll" hidden={searching}><div className="project-files-root-label"><Folder size={14} aria-hidden="true" /> {t(messages, "root")}</div><Directory path="" selected={selected} onSelect={path => select(path, "tree")} /></div>
        <div className="project-files-results" aria-label={t(messages, "results")} hidden={!searching}>
          <span className="sr-only" aria-live="polite">{highlight >= 0 && entries[highlight] ? `${t(messages, "highlighted")}: ${entries[highlight].path}` : ""}</span>
          {value !== committed || search.isFetching ? <div className="project-files-status" role="status">{t(messages, "loading")}</div> : search.isError ? <div className="project-files-status" role="alert">{t(messages, "searchFailed")} <button type="button" onClick={() => void search.refetch()}>{t(messages, "retry")}</button></div> : <><div className="project-files-status" role="status">{entries.length ? `${entries.length} ${t(messages, "matches")}` : search.data?.limited ? null : t(messages, "noResults")}{search.data?.limited && <div>{t(messages, "limited")}</div>}</div><ul className="project-files-list">{entries.map((entry, index) => <li key={entry.path}><button type="button" className="project-files-row project-files-result" data-highlight={index === highlight} aria-label={entry.path} aria-pressed={selected === entry.path} title={entry.path} onClick={() => select(entry.path, "search")}><FileText aria-hidden="true" /><span className="project-files-result-copy"><strong>{entry.name}</strong><span>{entry.path.includes("/") ? entry.path.slice(0, entry.path.lastIndexOf("/")) : t(messages, "rootPath")}</span></span></button></li>)}</ul></>}
        </div>
      </nav>
      <section className="project-files-reader" aria-label={t(messages, "preview")}><header className="project-files-head project-files-reader-head"><span className="project-files-back"><Button type="button" aria-label={t(messages, origin === "search" && searching ? "backResults" : "back")} onClick={() => { setReading(false); requestAnimationFrame(() => { const selector = origin === "search" && searching ? '.project-files-result[aria-pressed="true"]' : '.project-files-tree-scroll .project-files-row[aria-pressed="true"]'; const row = root.current?.querySelector<HTMLButtonElement>(selector); if (row?.offsetParent) row.focus({ preventScroll: true }); else input.current?.focus({ preventScroll: true }); }); }}><ArrowLeft size={16} aria-hidden="true" /></Button><span className="project-files-back-tip">{t(messages, origin === "search" && searching ? "backResults" : "back")}</span></span><h2 ref={heading} tabIndex={-1} title={selected ?? undefined}>{selected ?? t(messages, "preview")}</h2>{selected && <span>{t(messages, "readonly")}</span>}</header>
        {selected ? <Reader key={selected} path={selected} active={active} reading={reading} /> : <div className="project-files-placeholder"><strong>{t(messages, "select")}</strong><p>{t(messages, "selectHint")}</p></div>}
      </section>
    </div>
  </section>;
}
