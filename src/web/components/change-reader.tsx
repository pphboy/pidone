import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronRight,
  FileText,
  Folder,
  Info,
  List,
  RotateCw,
} from "lucide-react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { changeReaderMessages as m } from "../i18n/change-reader.messages";
import { presentError } from "../presentation";
import type { ChangeDirectory, ChangeFile } from "../../shared/change-reader";
import { ProposalMarkdown } from "./chat-markdown";
import { ReaderIcon, ReaderPopover, ReaderZoom, useReaderMenu, useReaderZoom } from "./reader-tools";
import "./change-reader.css";

export type { ChangeDirectory, ChangeFile } from "../../shared/change-reader";

export type ChangeReaderSource = ChangeDirectory["source"];


export type ChangeReaderHandle = {
  /** Close the on-demand directory on narrow layouts and restore focus to its toggle. */
  closeDirectory(): boolean;
  closeTransient(): boolean;
  /** Capture the current paragraph before the task reader changes geometry. */
  rememberLayout(): void;
};

export type ChangeReaderProps = {
  /** Directory endpoint. Worktree/archive file requests also carry its version. */
  directoryUrl: string;
  /** File endpoint. Requests add `path`, plus `version` except for proposal snapshots. */
  fileUrl: string;
  /**
   * Stable Task/archive/proposal identity used for isolated selection, cache and
   * scroll state, for example `task:T-123:worktree:<version>`.
   */
  identity: string;
  /** When false, no new directory or file request is made; current state stays mounted. */
  active?: boolean;
  expanded?: boolean;
  /** The task owns its OpenSpec zoom across material switches. Proposals keep their existing local state. */
  taskZoom?: { zoom: number; setZoom: (value: number) => void };
  toolbarStart?: ReactNode;
  toolbarEnd?: ReactNode;
  back?: () => void;
  onBackLabel?: string;
  /** Extra entries such as reviewed prototypes, shown inside the source directory. */
  directoryExtra?: ReactNode;
  /** Non-file selection such as the inline prototype preview. */
  extraSelection?: { key: string; title: string; content: ReactNode | ((controls: ReactNode) => ReactNode) };
  onDirectoryAvailabilityChange?: (available: boolean) => void;
  onSelectFile?: () => void;
  notice?: ReactNode;
  /** True only when the current file or extra selection has readable content. */
  onFileAvailabilityChange?: (available: boolean) => void;
};

const SPLIT_MIN_WIDTH = 620;
const MAX_REMEMBERED_SELECTIONS = 80;
const MAX_REMEMBERED_SCROLLS = 240;
const selectionBySource = new Map<string, string>();
type ReadingPosition = { top: number; index: number; offset: number };
const scrollByFile = new Map<string, ReadingPosition>();
const scrollByDirectory = new Map<string, number>();
// Individual list items remain useful anchors even in lists spanning many screens.
const SCROLL_ANCHORS = ".proposal-markdown > :not(ul):not(ol), .proposal-markdown > :is(ul, ol) > li";

/** Remember recent view state without growing the module Maps forever. */
function remember<Key, Value>(
  map: Map<Key, Value>,
  key: Key,
  value: Value,
  limit: number,
) {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

const sourceMessageKeys = {
  worktree: "sourceWorktree",
  archive: "sourceArchive",
  proposal: "sourceProposal",
} as const;

type DirectoryNode = {
  folders: Map<string, DirectoryNode>;
  files: string[];
};

const emptyDirectory = (): DirectoryNode => ({ folders: new Map(), files: [] });

function directoryFor(paths: string[]): DirectoryNode {
  const root = emptyDirectory();
  for (const path of paths) {
    const parts = path.split("/").filter(Boolean);
    const name = parts.pop();
    if (!name) continue;
    let directory = root;
    for (const folder of parts) {
      let child = directory.folders.get(folder);
      if (!child) {
        child = emptyDirectory();
        directory.folders.set(folder, child);
      }
      directory = child;
    }
    if (!directory.files.includes(path)) directory.files.push(path);
  }
  return root;
}

function normalizedFiles(files: ChangeDirectory["files"]): string[] {
  return [...new Set(files.map((file) => file.path).filter(Boolean))];
}

function scrollKey(identity: string, key: string): string {
  return `${identity}\u0000${key}`;
}

/**
 * Worktree and archive files are bound to the directory version. Proposal
 * snapshots only accept the path because their publication is the version.
 */
function fileRequestUrl(
  base: string,
  source: ChangeReaderSource,
  version: string,
  path: string,
): string {
  const url = new URL(base, window.location.href);
  url.searchParams.set("path", path);
  if (source !== "proposal" && version)
    url.searchParams.set("version", version);
  return url.pathname + url.search;
}

function DirectoryTree({
  directory,
  selected,
  tracked,
  onSelect,
}: {
  directory: DirectoryNode;
  selected: string | null;
  tracked: string | null;
  onSelect(path: string): void;
}) {
  const { t } = useI18n();
  return (
    <ul className="change-reader-tree">
      {directory.files.map((path) => {
        const isTracked = path === tracked;
        return (
          <li key={path}>
            <button
              type="button"
              className="change-reader-file"
              data-change-file-path={path}
              data-tracked={isTracked || undefined}
              aria-current={selected === path ? "true" : undefined}
              title={path}
              onClick={() => onSelect(path)}
            >
              <FileText size={14} aria-hidden="true" />
              <code>{path.split("/").at(-1) ?? path}</code>
              {isTracked && (
                <>
                  <span className="change-reader-tracked" aria-hidden="true" />
                  <span className="sr-only">{t(m, "trackedFile")}</span>
                </>
              )}
            </button>
          </li>
        );
      })}
      {[...directory.folders].map(([name, child]) => (
        <li key={name}>
          <details className="change-reader-folder" open>
            <summary>
              <ChevronRight
                className="change-reader-disclosure"
                size={12}
                aria-hidden="true"
              />
              <Folder size={14} aria-hidden="true" />
              <code>{name}</code>
            </summary>
            <DirectoryTree
              directory={child}
              selected={selected}
              tracked={tracked}
              onSelect={onSelect}
            />
          </details>
        </li>
      ))}
    </ul>
  );
}

function Failure({
  title,
  error,
  retryLabel,
  retry,
}: {
  title: string;
  error: unknown;
  retryLabel: string;
  retry(): void;
}) {
  const { t, locale } = useI18n();
  const detail =
    error instanceof ApiError && error.code === "CHANGE_SOURCE_UNAVAILABLE"
      ? t(m, "sourceUnavailable")
      : error instanceof ApiError && error.code === "CHANGE_FILE_INVALID_PATH"
        ? t(m, "invalidPath")
        : error instanceof ApiError && error.code === "CHANGE_VERSION_STALE"
          ? t(m, "staleSource")
          : presentError(locale, error);
  return (
    <div className="change-reader-failure" role="alert">
      <AlertTriangle size={16} aria-hidden="true" />
      <div className="change-reader-failure-copy">
        <strong>{title}</strong>
        <p>{detail}</p>
      </div>
      <button
        type="button"
        className="change-reader-icon-button"
        data-change-retry
        aria-label={retryLabel}
        title={retryLabel}
        onClick={retry}
      >
        <RotateCw size={15} aria-hidden="true" />
      </button>
    </div>
  );
}

function Unavailable({
  reason,
  path,
  retry,
}: {
  reason: "unsupported" | "too-large" | "unreadable";
  path: string;
  retry(): void;
}) {
  const { t } = useI18n();
  const key =
    reason === "unsupported"
      ? "unsupported"
      : reason === "too-large"
        ? "tooLarge"
        : "unreadable";
  return (
    <div
      className="change-reader-unavailable"
      data-change-file-kind="unavailable"
      data-change-unavailable-reason={reason}
    >
      <AlertTriangle size={18} aria-hidden="true" />
      <div>
        <strong>{t(m, key)}</strong>
        <p className="change-reader-file-path">
          <code>{path}</code>
        </p>
      </div>
      {reason === "unreadable" && (
        <button
          type="button"
          className="change-reader-icon-button"
          data-change-retry
          aria-label={t(m, "retryFile")}
          title={t(m, "retryFile")}
          onClick={retry}
        >
          <RotateCw size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * Shared read-only surface for Task worktree/archive and proposal snapshots.
 * Mount it in a bounded flex/grid area; directory and body scrolling stay local.
 *
 * Stable locators for the integrating shells and browser tests:
 * - `[data-change-reader]`: root, carrying identity, layout, source, version and path
 * - `[data-change-directory]`, `[data-change-directory-toggle]`
 * - `[data-change-file-path]`, `[data-change-file-kind]`
 * - `[data-change-reader-body]`, `[data-change-reader-back]`, `[data-change-retry]`
 */
export const ChangeReader = forwardRef<ChangeReaderHandle, ChangeReaderProps>(
  function ChangeReader(
    {
      directoryUrl,
      fileUrl,
      identity,
      active = true,
      expanded = false,
      taskZoom,
      toolbarStart,
      toolbarEnd,
      back,
      onBackLabel,
      directoryExtra,
      extraSelection,
      onSelectFile,
      notice,
      onFileAvailabilityChange,
      onDirectoryAvailabilityChange,
    },
    ref,
  ) {
    const { t } = useI18n();
    const root = useRef<HTMLElement>(null);
    const body = useRef<HTMLDivElement>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const directoryNode = useRef<HTMLElement>(null);
    const toggle = useRef<HTMLButtonElement>(null);
    const directoryId = useId();
    const [measuredWide, setWide] = useState(true);
    const wide = measuredWide && (!expanded || !!taskZoom);
    const menu = useReaderMenu();
    const sourceTrigger = useRef<HTMLButtonElement>(null);
    const localZoom = useReaderZoom();
    const { zoom, setZoom } = taskZoom ?? localZoom;
    const layoutScroll = useRef<{ key: string; position: ReadingPosition } | null>(null);
    const [chapters, setChapters] = useState<{ text: string; level: number }[]>([]);
    const [directoryOpen, setDirectoryOpen] = useState(false);
    const [selection, setSelection] = useState<{
      key: string;
      path: string;
    } | null>(null);
    const [hiddenExtra, setHiddenExtra] = useState<string | null>(null);
    const previousExtra = useRef<string | undefined>(extraSelection?.key);
    const availability = useRef<boolean | null>(null);
    const availabilityCallback = useRef(onFileAvailabilityChange);

    const directory = useQuery({
      queryKey: ["change-reader-directory", identity, directoryUrl],
      queryFn: ({ signal }) =>
        api<ChangeDirectory>(directoryUrl, undefined, { signal }),
      enabled: active,
      retry: false,
      refetchOnWindowFocus: false,
    });

    useEffect(() => {
      onDirectoryAvailabilityChange?.(!!directory.data);
    }, [directory.data, onDirectoryAvailabilityChange]);

    const paths = useMemo(() => {
      const listed = normalizedFiles(directory.data?.files ?? []);
      const tracked = directory.data?.trackedPath;
      listed.sort(
        (a, b) =>
          Number(b === tracked) - Number(a === tracked) ||
          a.localeCompare(b),
      );
      return listed;
    }, [directory.data]);
    // The service-resolved source and version scope all remembered state. The
    // caller identity alone is not enough when an archive opens or a worktree
    // version is reloaded inside the same mounted reader.
    const sourceKey = directory.data
      ? `${identity}\u0000${directory.data.source}\u0000${directory.data.version}`
      : null;
    const remembered = sourceKey
      ? selectionBySource.get(sourceKey)
      : undefined;
    const selectedPath =
      sourceKey && selection?.key === sourceKey
        ? selection.path
        : remembered ??
          directory.data?.trackedPath ??
          paths[0] ??
          null;
    const trackedMissing = Boolean(
      directory.data?.trackedPath &&
      !paths.includes(directory.data.trackedPath),
    );
    const showExtra =
      !!extraSelection && hiddenExtra !== extraSelection.key;
    const activeScrollKey = showExtra
      ? `extra:${extraSelection.key}`
      : selectedPath
        ? `file:${selectedPath}`
        : "";
    const currentScrollKey = activeScrollKey
      ? scrollKey(showExtra ? identity : sourceKey ?? identity, activeScrollKey)
      : "";

    const file = useQuery({
      queryKey: [
        "change-reader-file",
        identity,
        directory.data?.source ?? "",
        directory.data?.version ?? "",
        selectedPath ?? "",
        fileUrl,
      ],
      queryFn: ({ signal }) => {
        const data = directory.data;
        if (!data || !selectedPath) throw new Error("Change source unavailable");
        return api<ChangeFile>(
          fileRequestUrl(fileUrl, data.source, data.version, selectedPath),
          undefined,
          { signal },
        );
      },
      enabled: active && !showExtra && !!selectedPath && !!directory.data,
      retry: false,
      refetchOnWindowFocus: false,
    });

    const contentReady = showExtra || file.isFetched;
    const staleFile =
      file.error instanceof ApiError &&
      file.error.code === "CHANGE_VERSION_STALE";
    const readAvailable =
      showExtra ||
      (directory.isSuccess &&
        !!selectedPath &&
        file.isSuccess &&
        file.data.kind !== "unavailable");

    const focusHeading = useCallback(() => {
      requestAnimationFrame(() =>
        heading.current?.focus({ preventScroll: true }),
      );
    }, []);

    const closeDirectory = useCallback(() => {
      if (wide || !directoryOpen) return false;
      setDirectoryOpen(false);
      requestAnimationFrame(() =>
        toggle.current?.focus({ preventScroll: true }),
      );
      return true;
    }, [directoryOpen, wide]);

    const closeTransient = useCallback(() => menu.close() || closeDirectory(), [menu.close, closeDirectory]);

    useLayoutEffect(() => {
      const node = root.current;
      if (!node) return;
      const measure = (width: number) => setWide(width >= SPLIT_MIN_WIDTH);
      measure(node.getBoundingClientRect().width);
      if (typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(([entry]) => {
        if (entry) measure(entry.contentRect.width);
      });
      observer.observe(node);
      return () => observer.disconnect();
    }, []);

    useEffect(() => {
      availabilityCallback.current = onFileAvailabilityChange;
    }, [onFileAvailabilityChange]);

    useEffect(() => {
      if (availability.current === readAvailable) return;
      availability.current = readAvailable;
      availabilityCallback.current?.(readAvailable);
    }, [readAvailable]);

    const previousIdentity = useRef(identity);
    useEffect(() => {
      if (previousIdentity.current === identity) return;
      previousIdentity.current = identity;
      setHiddenExtra(null);
      setDirectoryOpen(false);
      previousExtra.current = extraSelection?.key;
    }, [extraSelection?.key, identity]);

    useEffect(() => {
      if (wide) setDirectoryOpen(false);
    }, [wide]);

    useEffect(() => {
      const key = extraSelection?.key;
      if (key === undefined) {
        setHiddenExtra(null);
        previousExtra.current = undefined;
        return;
      }
      if (previousExtra.current === key) return;
      previousExtra.current = key;
      if (!wide) setDirectoryOpen(false);
      focusHeading();
    }, [extraSelection?.key, focusHeading, wide]);

    useLayoutEffect(() => {
      const node = directoryNode.current;
      if (!node || !sourceKey || (!wide && !directoryOpen)) return;
      node.scrollTop = scrollByDirectory.get(sourceKey) ?? 0;
    }, [directoryOpen, sourceKey, wide]);

    useLayoutEffect(() => {
      const nodes = body.current?.querySelectorAll<HTMLElement>("[data-change-file-kind=markdown] .proposal-markdown h1, [data-change-file-kind=markdown] .proposal-markdown h2, [data-change-file-kind=markdown] .proposal-markdown h3, [data-change-file-kind=markdown] .proposal-markdown h4, [data-change-file-kind=markdown] .proposal-markdown h5, [data-change-file-kind=markdown] .proposal-markdown h6");
      setChapters(!showExtra && file.data?.kind === "markdown" && nodes ? Array.from(nodes, node => ({ text: node.textContent ?? "", level: Number(node.tagName[1]) })) : []);
    }, [showExtra, file.data, currentScrollKey]);

    useLayoutEffect(() => {
      if (!active || !contentReady || !currentScrollKey) return;
      // The body keeps its DOM while the narrow directory is open, but its
      // scroll box is hidden. Restore the saved anchor once it is visible again.
      if (!wide && directoryOpen) return;
      const node = body.current;
      if (!node) return;
      const restore = () => {
        const pending = layoutScroll.current;
        const saved = pending?.key === currentScrollKey ? pending.position : scrollByFile.get(currentScrollKey);
        const blocks = node.querySelectorAll<HTMLElement>(SCROLL_ANCHORS);
        const anchor = saved && blocks[saved.index];
        node.scrollTop = anchor ? anchor.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop - saved.offset : saved?.top ?? 0;
      };
      // The task's parent layout effect promotes/demotes the same native dialog.
      // Reapply the captured paragraph after that change and any directory reflow.
      if (layoutScroll.current) {
        const frame = requestAnimationFrame(() => {
          restore();
          layoutScroll.current = null;
        });
        return () => cancelAnimationFrame(frame);
      }
      restore();
    }, [active, contentReady, currentScrollKey, directoryOpen, expanded, wide, zoom]);

    const saveScroll = () => {
      if (!currentScrollKey || layoutScroll.current) return;
      // A hidden body no longer has a meaningful scroll position to save.
      if (!active || !contentReady || (!wide && directoryOpen)) return;
      const node = body.current;
      if (!node || !node.getClientRects().length) return;
      const blocks = Array.from(node.querySelectorAll<HTMLElement>(SCROLL_ANCHORS));
      const top = node.getBoundingClientRect().top;
      let index = blocks.findIndex(block => block.getBoundingClientRect().bottom > top);
      if (index < 0) index = blocks.length - 1;
      remember(
        scrollByFile,
        currentScrollKey,
        { top: node.scrollTop, index, offset: blocks[index]?.getBoundingClientRect().top !== undefined ? blocks[index]!.getBoundingClientRect().top - top : 0 },
        MAX_REMEMBERED_SCROLLS,
      );
    };

    useImperativeHandle(ref, () => ({
      closeDirectory,
      closeTransient,
      rememberLayout() {
        saveScroll();
        const position = scrollByFile.get(currentScrollKey);
        if (position) layoutScroll.current = { key: currentScrollKey, position };
      },
    }));

    const retryFile = () => {
      if (staleFile) {
        void directory.refetch();
        return;
      }
      void file.refetch();
    };

    const choosePath = (path: string) => {
      if (!sourceKey) return;
      saveScroll();
      remember(
        selectionBySource,
        sourceKey,
        path,
        MAX_REMEMBERED_SELECTIONS,
      );
      setSelection({ key: sourceKey, path });
      setHiddenExtra(extraSelection?.key ?? null);
      onSelectFile?.();
      if (!wide) setDirectoryOpen(false);
      focusHeading();
    };

    const openDirectory = () => {
      if (directoryOpen) {
        closeDirectory();
        return;
      }
      // Save the file anchor before the narrow layout hides the body.
      saveScroll();
      setDirectoryOpen(true);
      requestAnimationFrame(() => {
        // Do not override a file the user has already focused while opening.
        if (directoryNode.current?.contains(document.activeElement)) return;
        const current =
          directoryNode.current?.querySelector<HTMLElement>(
            '.change-reader-file[aria-current="true"]',
          );
        const first =
          directoryNode.current?.querySelector<HTMLElement>(
            ".change-reader-file",
          );
        (current ?? first ?? directoryNode.current)?.focus({
          preventScroll: true,
        });
      });
    };

    const sourceName = directory.data
      ? t(m, sourceMessageKeys[directory.data.source] ?? "readerTitle")
      : "";
    const currentTitle = showExtra
      ? extraSelection.title
      : selectedPath ?? t(m, "readerTitle");
    const backLabel = onBackLabel ?? t(m, "back");
    const tree = useMemo(() => directoryFor(paths), [paths]);
    const hasFiles = paths.length > 0 || tree.folders.size > 0;
    const filePath = selectedPath ?? "";

    const directoryNotes = <>
      {directory.data?.legacy && (
        <p className="change-reader-note" data-change-note="legacy" role="note">
          {t(m, "directoryLegacy")}
        </p>
      )}
      {directory.data?.limited && (
        <p className="change-reader-note" data-change-note="limited" role="note">
          {t(m, "directoryLimited")}
        </p>
      )}
      {trackedMissing && (
        <p
          className="change-reader-note"
          data-change-note="tracked-missing"
          role="note"
        >
          {t(m, "trackedMissing")}
        </p>
      )}
    </>;

    const directoryPanel = (
      <nav
        ref={directoryNode}
        id={directoryId}
        className="change-reader-directory"
        data-change-directory
        aria-label={t(m, "directoryLabel")}
        tabIndex={-1}
        hidden={!wide && !directoryOpen}
        onScroll={(event) => {
          if (!sourceKey) return;
          remember(
            scrollByDirectory,
            sourceKey,
            event.currentTarget.scrollTop,
            MAX_REMEMBERED_SCROLLS,
          );
        }}
      >
        <div className="change-reader-directory-head">
          <div>
            <h3>{t(m, "directory")}</h3>
            <p>
              {sourceName}
              {directory.data?.version && (
                <>
                  <span aria-hidden="true"> · </span>
                  {t(m, "version", { version: directory.data.version })}
                </>
              )}
            </p>
          </div>
          {directory.data && (
            <span className="change-reader-count">
              {t(m, "fileCount", { count: paths.length })}
            </span>
          )}
        </div>
        {directory.isError ? (
          <Failure
            title={t(m, "directoryError")}
            error={directory.error}
            retryLabel={t(m, "retryDirectory")}
            retry={() => void directory.refetch()}
          />
        ) : directory.isPending && active ? (
          <p className="change-reader-status" role="status">
            {t(m, "directoryLoading")}
          </p>
        ) : directory.data ? (
          <>
            {directoryNotes}
            {hasFiles ? (
              <DirectoryTree
                directory={tree}
                selected={showExtra ? null : selectedPath}
                tracked={directory.data.trackedPath}
                onSelect={choosePath}
              />
            ) : (
              <p className="change-reader-status">{t(m, "emptyDirectory")}</p>
            )}
          </>
        ) : (
          <p className="change-reader-status">{t(m, "emptyDirectory")}</p>
        )}
        {directoryExtra && (
          <div
            className="change-reader-directory-extra"
            data-change-directory-extra
          >
            {directoryExtra}
          </div>
        )}
      </nav>
    );

    return (
      <section
        ref={root}
        className="change-reader"
        data-change-reader
        data-identity={identity}
        data-change-active={active ? "true" : "false"}
        data-change-source={directory.data?.source}
        data-change-version={directory.data?.version}
        data-change-file-path={selectedPath ?? undefined}
        data-layout={wide ? "split" : "focus"}
        data-directory-open={directoryOpen ? "true" : "false"}
        aria-label={t(m, "label")}
        onKeyDownCapture={(event) => {
          if (event.key === "Escape" && closeTransient()) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        {!showExtra && <header className="change-reader-head">
          {!taskZoom && toolbarStart}
          <div className="change-reader-context">
            {back && !wide && !expanded && (
              <button
                type="button"
                className="change-reader-icon-button change-reader-back"
                data-change-reader-back
                aria-label={backLabel}
                title={backLabel}
                onClick={() => {
                  // The directory is one step above the body on narrow layouts.
                  if (!closeDirectory()) back?.();
                }}
              >
                <ArrowLeft size={17} aria-hidden="true" />
              </button>
            )}
            {taskZoom && !wide && <ReaderIcon ref={toggle} className="change-reader-directory-toggle" data-change-directory-toggle
              label={t(m, directoryOpen ? "hideDirectory" : "showDirectory")} aria-expanded={directoryOpen} aria-controls={directoryId} onClick={openDirectory}>
              <Folder size={16} aria-hidden="true" />
            </ReaderIcon>}
            <div className="change-reader-heading">
              <h2
                ref={heading}
                tabIndex={-1}
                title={currentTitle}
                className={
                  !showExtra && selectedPath
                    ? "change-reader-file-heading"
                    : undefined
                }
              >
                {taskZoom ? currentTitle.split("/").at(-1) : currentTitle}
              </h2>
              <p className="change-reader-meta">
                {sourceName && <span>{sourceName}</span>}
                {sourceName && <span aria-hidden="true"> · </span>}
                <span>{t(m, "readonly")}</span>
              </p>
            </div>
            {taskZoom && directory.data && <>
              <ReaderIcon ref={sourceTrigger} label={t(m, "sourceDetails")} aria-expanded={menu.active === "source"}
                onClick={event => menu.set(menu.active === "source" ? null : "source", event.currentTarget)}><Info size={15} aria-hidden="true" /></ReaderIcon>
              <ReaderPopover open={menu.active === "source"} triggerRef={sourceTrigger} onClose={menu.close} className="change-reader-source-details">
                <p>{sourceName} · {t(m, "readonly")}</p>
                <p>{t(m, "version", { version: directory.data.version })}</p>
                {selectedPath && <code>{selectedPath}</code>}
              </ReaderPopover>
            </>}
            {taskZoom && toolbarStart}
          </div>
          {!taskZoom && !wide && (
            <button
              ref={toggle}
              type="button"
              className="change-reader-icon-button change-reader-directory-toggle"
              data-change-directory-toggle
              aria-label={t(
                m,
                directoryOpen ? "hideDirectory" : "showDirectory",
              )}
              title={t(m, directoryOpen ? "hideDirectory" : "showDirectory")}
              aria-expanded={directoryOpen}
              aria-controls={directoryId}
              onClick={openDirectory}
            >
              <Folder size={17} aria-hidden="true" />
            </button>
          )}
          {!showExtra && file.data?.kind === "markdown" && chapters.length > 0 && <>
            <ReaderIcon ref={menu.triggerRef} label={t(m, "chapters")} aria-expanded={menu.active === "chapters"} onClick={() => menu.set(menu.active === "chapters" ? null : "chapters")}><List size={16} aria-hidden="true" /></ReaderIcon>
            <ReaderPopover open={menu.active === "chapters"} triggerRef={menu.triggerRef} onClose={menu.close} className="change-reader-chapters">
              {chapters.map((chapter, index) => <button type="button" key={index} style={{ paddingInlineStart: `${8 + (chapter.level - 1) * 12}px` }} onClick={() => {
                const nodes = body.current?.querySelectorAll<HTMLElement>("[data-change-file-kind=markdown] .proposal-markdown h1, [data-change-file-kind=markdown] .proposal-markdown h2, [data-change-file-kind=markdown] .proposal-markdown h3, [data-change-file-kind=markdown] .proposal-markdown h4, [data-change-file-kind=markdown] .proposal-markdown h5, [data-change-file-kind=markdown] .proposal-markdown h6");
                const container = body.current;
                const target = nodes?.[index];
                if (container && target) {
                  container.scrollTop += target.getBoundingClientRect().top - container.getBoundingClientRect().top;
                }
                menu.close();
              }}>{chapter.text}</button>)}
            </ReaderPopover>
          </>}
          {!showExtra && (file.data?.kind === "markdown" || file.data?.kind === "text") && <ReaderZoom zoom={zoom} menu={menu} onChange={value => { saveScroll(); setZoom(value); }} />}
          {toolbarEnd}
        </header>}

        {showExtra && !wide && directoryOpen && <header className="change-reader-head"><button ref={toggle} type="button" className="change-reader-icon-button change-reader-directory-toggle" data-change-directory-toggle aria-label={t(m, "hideDirectory")} title={t(m, "hideDirectory")} aria-expanded="true" aria-controls={directoryId} onClick={openDirectory}><Folder size={17} aria-hidden="true" /></button></header>}
        {directoryPanel}

        <div
          ref={body}
          className="change-reader-body"
          data-change-reader-body
          data-fill={showExtra ? "true" : undefined}
          hidden={!wide && directoryOpen}
          onScroll={saveScroll}
        >
          <div className="change-reader-body-notices">{directoryNotes}</div>
          {notice && (
            <div className="change-reader-notice" data-change-notice>
              {notice}
            </div>
          )}

          {showExtra ? (
            <div className="change-reader-extra" data-change-extra={extraSelection.key}>
              {typeof extraSelection.content === "function" ? extraSelection.content(!wide && <button ref={toggle} type="button" className="change-reader-icon-button change-reader-directory-toggle" data-change-directory-toggle aria-label={t(m, directoryOpen ? "hideDirectory" : "showDirectory")} title={t(m, directoryOpen ? "hideDirectory" : "showDirectory")} aria-expanded={directoryOpen} aria-controls={directoryId} onClick={openDirectory}><Folder size={17} aria-hidden="true" /></button>) : extraSelection.content}
            </div>
          ) : directory.isError ? (
            <article className="change-reader-document">
              <Failure
                title={t(m, "directoryError")}
                error={directory.error}
                retryLabel={t(m, "retryDirectory")}
                retry={() => void directory.refetch()}
              />
            </article>
          ) : directory.isPending && active ? (
            <article className="change-reader-document">
              <p className="change-reader-status" role="status">
                {t(m, "directoryLoading")}
              </p>
            </article>
          ) : !selectedPath ? (
            <article className="change-reader-document">
              <p className="change-reader-status">
                {t(m, "emptySelection")}
              </p>
            </article>
          ) : file.isPending && active ? (
            <article className="change-reader-document">
              <p className="change-reader-status" role="status">
                {t(m, "fileLoading")}
              </p>
            </article>
          ) : file.isError ? (
            <article className="change-reader-document">
              <Failure
                title={t(m, "fileError")}
                error={file.error}
                retryLabel={t(m, staleFile ? "retryDirectory" : "retryFile")}
                retry={retryFile}
              />
            </article>
          ) : file.data?.kind === "unavailable" ? (
            <article className="change-reader-document">
              <Unavailable
                reason={file.data.reason}
                path={selectedPath}
                retry={retryFile}
              />
            </article>
          ) : file.data?.kind === "image" ? (
            <article
              className="change-reader-document"
              data-change-file-kind="image"
            >
              <figure className="change-reader-image">
                <img
                  src={`data:${file.data.mimeType};base64,${file.data.base64}`}
                  alt={t(m, "imageAlt", { path: selectedPath })}
                  referrerPolicy="no-referrer"
                  draggable={false}
                />
                <figcaption>{selectedPath}</figcaption>
              </figure>
            </article>
          ) : file.data?.kind === "markdown" ? (
            <article
              className="change-reader-document"
              data-change-file-kind="markdown"
              style={{ zoom: zoom / 100 }}
            >
              <ProposalMarkdown>{file.data.content}</ProposalMarkdown>
            </article>
          ) : file.data?.kind === "text" ? (
            <article
              className="change-reader-document"
              data-change-file-kind="text"
              style={{ zoom: zoom / 100 }}
            >
              <pre
                className="change-reader-code"
                tabIndex={0}
                aria-label={t(m, "fileContent", { path: filePath })}
              >
                <code>{file.data.content}</code>
              </pre>
            </article>
          ) : (
            <article className="change-reader-document">
              <p className="change-reader-status">
                {active ? t(m, "fileLoading") : t(m, "emptySelection")}
              </p>
            </article>
          )}
        </div>
      </section>
    );
  },
);

ChangeReader.displayName = "ChangeReader";
