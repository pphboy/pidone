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
  RotateCw,
} from "lucide-react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { changeReaderMessages as m } from "../i18n/change-reader.messages";
import { presentError } from "../presentation";
import type { ChangeDirectory, ChangeFile } from "../../shared/change-reader";
import { ProposalMarkdown } from "./chat-markdown";
import "./change-reader.css";

export type { ChangeDirectory, ChangeFile } from "../../shared/change-reader";

export type ChangeReaderSource = ChangeDirectory["source"];


export type ChangeReaderHandle = {
  /** Close the on-demand directory on narrow layouts and restore focus to its toggle. */
  closeDirectory(): boolean;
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
  back?: () => void;
  onBackLabel?: string;
  /** Extra entries such as reviewed prototypes, shown inside the source directory. */
  directoryExtra?: ReactNode;
  /** Non-file selection such as the inline prototype preview. */
  extraSelection?: { key: string; title: string; content: ReactNode };
  onSelectFile?: () => void;
  notice?: ReactNode;
  /** True only when the current file or extra selection has readable content. */
  onFileAvailabilityChange?: (available: boolean) => void;
};

const SPLIT_MIN_WIDTH = 620;
const MAX_REMEMBERED_SELECTIONS = 80;
const MAX_REMEMBERED_SCROLLS = 240;
const selectionBySource = new Map<string, string>();
const scrollByFile = new Map<string, number>();
const scrollByDirectory = new Map<string, number>();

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
      back,
      onBackLabel,
      directoryExtra,
      extraSelection,
      onSelectFile,
      notice,
      onFileAvailabilityChange,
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
    const [wide, setWide] = useState(true);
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

    useImperativeHandle(ref, () => ({ closeDirectory }), [closeDirectory]);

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
      if (!active || !contentReady || !currentScrollKey) return;
      // The body keeps its DOM while the narrow directory is open, but its
      // scroll box is hidden. Restore the saved anchor once it is visible again.
      if (!wide && directoryOpen) return;
      const node = body.current;
      if (!node) return;
      node.scrollTop = scrollByFile.get(currentScrollKey) ?? 0;
    }, [active, contentReady, currentScrollKey, directoryOpen, wide]);

    const saveScroll = () => {
      if (!currentScrollKey) return;
      // A hidden body no longer has a meaningful scroll position to save.
      if (!wide && directoryOpen) return;
      remember(
        scrollByFile,
        currentScrollKey,
        body.current?.scrollTop ?? 0,
        MAX_REMEMBERED_SCROLLS,
      );
    };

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
          if (event.key === "Escape" && closeDirectory()) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <header className="change-reader-head">
          <div className="change-reader-context">
            {back && (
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
                {currentTitle}
              </h2>
              <p className="change-reader-meta">
                {sourceName && <span>{sourceName}</span>}
                {sourceName && <span aria-hidden="true"> · </span>}
                <span>{t(m, "readonly")}</span>
              </p>
            </div>
          </div>
          {!wide && (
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
        </header>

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
              {extraSelection.content}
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
            >
              <ProposalMarkdown>{file.data.content}</ProposalMarkdown>
            </article>
          ) : file.data?.kind === "text" ? (
            <article
              className="change-reader-document"
              data-change-file-kind="text"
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
