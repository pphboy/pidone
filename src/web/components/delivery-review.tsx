import * as Dialog from "@radix-ui/react-dialog";
import { useQuery, useQueryClient, queryOptions } from "@tanstack/react-query";
import { ArrowUpRight, Download, Eye, FileText, Maximize2, Play } from "lucide-react";
import {
  useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState,
  type FormEvent, type ReactNode, type Ref,
} from "react";
import ReactMarkdown from "react-markdown";
import type { Task } from "../../shared/contracts";
import type {
  DeliveryCheckResult, DeliveryDecisionInput, DeliveryDetail, DeliveryEvidence, DeliveryList,
  DeliveryMaterial, DeliveryOperationAccepted, DeliveryRequestInput, DeliveryVersion,
} from "../../shared/delivery";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { deliveryReviewMessages as m } from "../i18n/delivery-review.messages";
import { presentError } from "../presentation";
import { projectApiPath } from "../project-context";
import { Button, DialogCloseButton, DialogHeader, DisclosureIcon, Select, useNativeSelectEscape } from "./ui";
import "./delivery-review.css";

export type DeliveryReviewHandle = {
  /** If true, the Sheet should consume Escape instead of dismissing itself. */
  closeFeedback(): boolean;
};

export type DeliveryReviewProps = {
  task: Pick<Task, "id" | "status" | "goalRevision" | "deletedAt" | "deliveryPolicy" | "deliverySummary" | "result">;
  /** Optional entry version from a card/notification. Omit to open the latest submission. */
  revision?: number;
  /** True only once the project's live connection has recovered. */
  connected: boolean;
  /** Hide without unmounting while the original Chat (or a sibling tab) takes the space. */
  visible?: boolean;
  /** Keep independent reading positions for compact evidence and side-by-side evidence. */
  besideChat?: boolean;
  /** Context stays live when hidden for narrow Chat. Ignore it outside the Review tab; memoize the callback. */
  onReviewContextChange?: (context: { revision: number | null; canRequest: boolean }) => void;
  scrollRef?: Ref<HTMLDivElement>;
  ref?: Ref<DeliveryReviewHandle>;
};

/** Invalidate this prefix on relevant Task delivery, preview and review-turn updates. */
export const deliveryReviewQueryKey = (taskId: string) => ["task-deliveries", taskId] as const;
const deliveryPath = (taskId: string) => `/api/tasks/${encodeURIComponent(taskId)}/deliveries`;
const versionPath = (taskId: string, version: number) => `${deliveryPath(taskId)}/${version}`;
const materialPath = (taskId: string, version: number, evidenceId: string) =>
  projectApiPath(`${versionPath(taskId, version)}/evidence/${encodeURIComponent(evidenceId)}`);
const listOptions = (taskId: string) => queryOptions({
  queryKey: deliveryReviewQueryKey(taskId),
  queryFn: ({ signal }) => api<DeliveryList>(deliveryPath(taskId), undefined, { signal }),
  retry: false,
});
const detailOptions = (taskId: string, version: number | null) => queryOptions({
  queryKey: [...deliveryReviewQueryKey(taskId), version],
  queryFn: ({ signal }) => api<DeliveryDetail>(versionPath(taskId, version!), undefined, { signal }),
  enabled: version !== null,
  retry: false,
  // The response can hold a short-lived decision token. Never retain it in inactive cache.
  gcTime: 0,
});

function managedRunUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) &&
      !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

const images = new Set(["image/png", "image/jpeg", "image/webp"]);
const videos = new Set(["video/mp4", "video/webm"]);
const mediaType = (value: string) => value.toLowerCase().split(";", 1)[0]?.trim() ?? "";
const documents = new Set(["text/plain", "text/markdown", "text/csv", "text/tab-separated-values", "application/json"]);
const inlineType = (material: DeliveryMaterial) => {
  const mime = mediaType(material.mimeType);
  if (material.view === "image" && images.has(mime)) return "image";
  if (material.view === "video" && videos.has(mime)) return "video";
  if (material.view === "document" && documents.has(mime)) return "document";
  return "download";
};

interface ReaderItem {
  material: DeliveryMaterial;
  url: string;
  title: string;
  description?: string;
}
type OpenReader = (item: ReaderItem, opener: HTMLElement) => void;

function MaterialMedia({ item, image, zoom }: { item: ReaderItem; image: boolean; zoom?: OpenReader }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="dr-muted" role="status">{t(m, "mediaFailed")}</p>;
  if (!image) return <video className="dr-recording" src={item.url} aria-label={item.title} controls playsInline
    preload="metadata" onError={() => setFailed(true)} />;
  const img = <img className="dr-image" src={item.url} alt={item.title} loading={zoom ? "lazy" : "eager"} draggable={false}
    onError={() => setFailed(true)} />;
  const label = t(m, "zoom", { title: item.title });
  return zoom ? <button type="button" className="dr-image-button" onClick={(event) => zoom(item, event.currentTarget)}
    aria-label={label} title="">
    {img}<span className="dr-zoom-icon" aria-hidden="true"><Maximize2 size={16} /></span>
    <span className="dr-tooltip" aria-hidden="true">{label}</span>
  </button> : img;
}

function DownloadLink({ item, label }: { item: ReaderItem; label: string }) {
  return <Button asChild variant="ghost" className="dr-icon">
    <a href={item.url} download={item.material.name} aria-label={label}>
      <Download size={16} aria-hidden="true" /><span className="dr-tooltip" aria-hidden="true">{label}</span>
    </a>
  </Button>;
}

function MaterialRow({ item, open }: { item: ReaderItem; open: OpenReader }) {
  const { t } = useI18n();
  const { material, title, description } = item;
  const mode = inlineType(material);
  const label = t(m, mode === "image" ? "zoom" : "read", { title });
  const reader = mode === "image" || mode === "document";
  return <div className="dr-material">
    {material.available && mode === "image" && <MaterialMedia key={item.url} item={item} image zoom={open} />}
    {material.available && mode === "video" && <MaterialMedia key={item.url} item={item} image={false} />}
    <div className="dr-material-label">
      {mode !== "image" && <FileText size={18} aria-hidden="true" />}
      <div className="dr-material-copy">
        {material.available && mode === "document" ? <button type="button" className="dr-file-title"
          onClick={(event) => open(item, event.currentTarget)}>{title}</button> : <strong>{title}</strong>}
        {material.name !== title && <p className="dr-muted">{material.name}</p>}
        {description && <p className="dr-original dr-muted">{description}</p>}
        {!material.available && <p className="dr-muted">{t(m, "materialUnavailable")}</p>}
      </div>
      {material.available && reader && mode !== "image" && <Button type="button" className="dr-icon" aria-label={label} title=""
        onClick={(event) => open(item, event.currentTarget)}>
        <Eye size={16} aria-hidden="true" /><span className="dr-tooltip" aria-hidden="true">{label}</span>
      </Button>}
      {material.available && <DownloadLink item={item} label={t(m, "download", { title })} />}
    </div>
  </div>;
}

const documentLimit = 1024 * 1024;
async function readDocument(url: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(url, { signal, redirect: "error", cache: "no-store" });
  if (!response.ok || !response.body || !documents.has(mediaType(response.headers.get("Content-Type") ?? ""))) throw new Error();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0, text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      length += value.byteLength;
      if (length > documentLimit) throw new Error();
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function MaterialDocument({ item }: { item: ReaderItem }) {
  const { t } = useI18n();
  const tooLarge = item.material.size > documentLimit;
  const file = useQuery({ queryKey: ["delivery-document", item.url, item.material.digest], gcTime: 0, retry: false,
    enabled: !tooLarge, queryFn: ({ signal }) => readDocument(item.url, signal) });
  if (tooLarge) return <p role="status">{t(m, "documentTooLarge")}</p>;
  if (file.isError) return <div role="alert">{t(m, "fileReadFailed")} <Reload onClick={() => void file.refetch()} /></div>;
  if (file.data === undefined) return <p role="status">{t(m, "fileLoading")}</p>;
  const markdown = /\.(?:md|markdown)$/i.test(item.material.name) || mediaType(item.material.mimeType) === "text/markdown";
  // Evidence is not trusted Chat content: no raw HTML, links, or subresource requests.
  return markdown ? <div className="markdown dr-document"><ReactMarkdown skipHtml urlTransform={() => ""}
    allowedElements={["p", "em", "strong", "hr", "br", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "code", "pre", "ol", "ul", "li", "a"]}
    components={{ a: ({ children }) => <span>{children}</span> }}>{file.data}</ReactMarkdown></div>
    : <pre className="dr-pre" tabIndex={0} aria-label={item.title}>{file.data}</pre>;
}

function Reload({ onClick, disabled }: { onClick(): void; disabled?: boolean }) {
  const { t } = useI18n();
  return <Button variant="outline" size="small" type="button" onClick={onClick} disabled={disabled}>{t(m, "refresh")}</Button>;
}

function CheckDetails({ check }: { check: DeliveryCheckResult }) {
  const { t } = useI18n();
  return <div className="dr-check-details">
    <p className="dr-muted">{t(m, "exitCode", { code: check.exitCode })}</p>
    <p className="dr-muted">{t(m, "checkCommand")}</p>
    <pre className="dr-pre" tabIndex={0} aria-label={t(m, "checkCommand")}>{check.command}</pre>
    <p className="dr-muted">{t(m, "output")}</p>
    {check.output ? <pre className="dr-pre" tabIndex={0} aria-label={t(m, "output")}>{check.output}</pre> : <p>{t(m, "noOutput")}</p>}
    {check.truncated && <p className="dr-muted">{t(m, "truncated")}</p>}
  </div>;
}

function DisplayEvidence({ evidence, version, open, live }: {
  evidence: DeliveryEvidence; version: DeliveryVersion; open: OpenReader; live: boolean;
}) {
  const { t, locale } = useI18n();
  const url = (id: string) => materialPath(version.taskId, version.revision, id);
  if (evidence.kind === "comparison") return <div className="dr-comparison">
    <strong>{evidence.title}</strong><p className="dr-original dr-muted">{evidence.description}</p>
    <div className="dr-comparison-grid">
      {(["before", "after"] as const).map((side) => {
        const part = evidence[side];
        return <div className="dr-comparison-side" key={side}>
          <p className="dr-comparison-label"><strong>{t(m, side)}</strong><span>{part.deliveryRevision === null
            ? t(m, "baseline") : t(m, "version", { version: part.deliveryRevision })}</span></p>
          <MaterialRow open={open} item={{ material: part.material, url: url(part.evidenceId), title: part.title }} />
        </div>;
      })}
    </div>
  </div>;
  if ("material" in evidence) return <MaterialRow open={open} item={{ material: evidence.material,
    url: url(evidence.id), title: evidence.title, description: evidence.description }} />;
  const runUrl = evidence.kind === "run" && live ? managedRunUrl(evidence.url) : null;
  const passed = evidence.check.exitCode === 0;
  return <details className="dr-check">
    <summary><DisclosureIcon /><strong>{evidence.title}</strong>
      <span className="dr-check-kind">{t(m, evidence.kind === "run" ? "runResult" : evidence.kind)}</span>
      <span className="dr-check-result" data-passed={passed}>{t(m, passed ? "passed" : "failed")}</span></summary>
    <p className="dr-original dr-muted">{evidence.description}</p>
    <p className="dr-muted">{t(m, evidence.phase)}</p>
    {evidence.kind === "run" && <div className="dr-run-detail">
      <p className="dr-muted">{t(m, "runVerified", { date: new Date(evidence.verifiedAt).toLocaleString(locale) })}</p>
      {runUrl ? <RunLink url={runUrl} label={t(m, evidence.phase === "integrated" ? "openOfficial" : "openRun")} />
        : <p className="dr-muted">{t(m, "runUnavailable")}</p>}
    </div>}
    <CheckDetails check={evidence.check} />
  </details>;
}

function RunLink({ url, label }: { url: string; label: string }) {
  return <Button asChild variant="outline" className="dr-icon">
    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={label}>
      <ArrowUpRight size={16} aria-hidden="true" /><span className="dr-tooltip" aria-hidden="true">{label}</span>
    </a>
  </Button>;
}

function statusMessage(version: DeliveryVersion, paused: boolean): keyof typeof m.en {
  if (version.phase === "completed") return "completed";
  if (version.application?.status === "unknown") return version.phase === "applying" && !paused ? "applying" : "applicationUnknown";
  if (version.application?.status === "applied") {
    if (!version.synchronization) return version.phase === "syncing" && !paused ? "syncing" : "blockedSync";
    return version.phase === "verifying" && !paused ? "verifying" : "blockedVerification";
  }
  switch (version.phase) {
    case "pending_review": return paused ? "paused" : "awaiting";
    case "changes_requested": return "changesRequested";
    case "invalidated": return "invalidated";
    case "authorized": return paused ? "blockedBeforeMerge" : "authorized";
    case "applying": return paused ? "applicationUnknown" : "applying";
    default: return "blockedBeforeMerge";
  }
}

function DeliveryHistory({ version, status }: { version: DeliveryVersion; status: keyof typeof m.en }) {
  const { t, locale } = useI18n();
  const { decision, invalidation, application, completedAt, blockedReason } = version;
  const date = (stamp: string) => new Date(stamp).toLocaleString(locale);
  const notes = [...new Set([invalidation?.reason, application?.status === "unknown" ? application.reason : null, blockedReason].filter(Boolean))];
  return <div className="dr-record" data-phase={version.phase}>
    <p><strong>{t(m, status)}</strong></p>
    {decision && <p>{t(m, decision.kind === "changes_requested" ? "userChanges"
      : decision.source === "workbench" ? "userApproved" : "policyApproved", { date: date(decision.decidedAt) })}</p>}
    {decision?.kind === "changes_requested" && <div className="dr-feedback-record"><strong>{t(m, "feedback")}</strong>
      <p className="dr-original">{decision.feedback}</p></div>}
    {notes.map((note) => <p key={note} className="dr-original">{note}</p>)}
    {completedAt && <p>{t(m, "completedAt", { date: date(completedAt) })}</p>}
  </div>;
}

type Action = "run" | "approve" | "request_changes";
type RequestNotice = { version: number; key: keyof typeof m.en; error?: unknown };

export function DeliveryReview(props: DeliveryReviewProps) {
  // A different task never inherits selected evidence, a decision or a draft.
  return <TaskDeliveryReview key={props.task.id} {...props} />;
}

function TaskDeliveryReview({ task, revision, connected, visible = true, besideChat = false, onReviewContextChange, scrollRef, ref }: DeliveryReviewProps) {
  const { t, locale } = useI18n();
  const query = useQueryClient();
  const list = useQuery(listOptions(task.id));
  const [selection, setSelection] = useState<{ entry: number | undefined; version: number }>();
  const versions = [...(list.data?.versions ?? [])].sort((a, b) => b.revision - a.revision);
  const latest = list.data?.currentRevision ?? versions[0]?.revision ?? null;
  const selected = (selection?.entry === revision ? selection?.version : undefined) ?? revision ?? latest;
  useLayoutEffect(() => {
    // Pin the opened revision, even when a new submission arrives in the background.
    if (selected !== null && (!selection || selection.entry !== revision)) setSelection({ entry: revision, version: selected });
  }, [revision, selected, selection]);
  const detail = useQuery(detailOptions(task.id, selected));
  const record = detail.data;
  const version = record?.version.taskId === task.id && record.version.revision === selected ? record.version : undefined;
  const body = useRef<HTMLDivElement>(null);
  const captureBody = useCallback((node: HTMLDivElement | null) => {
    body.current = node;
    if (typeof scrollRef === "function") return scrollRef(node);
    if (scrollRef) scrollRef.current = node;
  }, [scrollRef]);
  const footer = useRef<HTMLElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const feedbackToggle = useRef<HTMLButtonElement>(null);
  const lastFocus = useRef<{ version: number | null; node: HTMLElement } | null>(null);
  const actionFocus = useRef<{ version: number; node: HTMLElement } | null>(null);
  const scrolls = useRef(new Map<number, { compact?: number; wide?: number }>());
  const scrollMode = besideChat ? "wide" : "compact";
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [feedback, setFeedback] = useState<number | null>(null);
  const [reader, setReader] = useState<{ version: number; item: ReaderItem; opener: HTMLElement } | null>(null);
  const [notice, setNotice] = useState<RequestNotice | null>(null);
  const [busy, setBusy] = useState<{ version: number; action: Action } | null>(null);
  const inFlight = useRef(false);
  const [decided, setDecided] = useState<Set<number>>(() => new Set());
  const [requireRead, setRequireRead] = useState<Set<number>>(() => new Set());
  const [seenEvidence, setSeenEvidence] = useState<Record<number, readonly string[]>>({});
  const evidenceHeadingId = useId();
  const feedbackTitleId = useId();
  const decisionHintId = useId();
  const versionSelectId = useId();
  useNativeSelectEscape();

  const current = !!(version && record?.current && selected === list.data?.currentRevision &&
    (!task.deliverySummary || task.deliverySummary.revision === selected));
  const settled = !list.isFetching && !detail.isFetching && !list.isError && !detail.isError;
  const blockForRead = selected !== null && requireRead.has(selected);
  const review = connected && current && task.deletedAt === null && task.status === "pending_review" &&
    task.deliveryPolicy?.approval === "human" && version.goalRevision === task.goalRevision &&
    version.phase === "pending_review" && !version.decision && !version.invalidation
    && !decided.has(version.revision) ? record?.review : null;
  const controls = !!(review && !busy && settled && !blockForRead);
  const canApprove = !!(controls && review?.canApprove && review.decisionToken);
  const canRequestChanges = !!(controls && review?.canRequestChanges && review.decisionToken);
  const canRequest = !!(controls && review?.canRequest);
  const editing = selected !== null && feedback === selected && !!version && current && version.phase === "pending_review" &&
    !version.decision && !decided.has(selected);

  // Reads are safe to refresh on reconnect; never replay a run, approval or feedback POST.
  const wasConnected = useRef(connected);
  const hasConnection = useRef(connected);
  useLayoutEffect(() => {
    hasConnection.current = connected;
    if (connected && !wasConnected.current) void query.invalidateQueries({ queryKey: deliveryReviewQueryKey(task.id) });
    wasConnected.current = connected;
  }, [connected, query, task.id]);
  useEffect(() => {
    onReviewContextChange?.({ revision: selected, canRequest });
  }, [selected, canRequest, onReviewContextChange]);

  const evidence = version?.evidence;
  const versionNumber = version?.revision;
  useEffect(() => {
    if (versionNumber === undefined || !evidence) return;
    setSeenEvidence((previous) => previous[versionNumber] ? previous : { ...previous, [versionNumber]: evidence.map((item) => item.id) });
  }, [versionNumber, evidence]);
  const firstNew = evidence?.find(item => selected !== null && seenEvidence[selected] && !seenEvidence[selected].includes(item.id));
  const evidenceNodes = useRef(new Map<string, HTMLLIElement>());
  const versionReady = !!version;
  useLayoutEffect(() => {
    if (!visible || selected === null || !versionReady || !body.current) return;
    const saved = scrolls.current.get(selected);
    body.current.scrollTop = saved?.[scrollMode] ?? saved?.compact ?? 0;
  }, [selected, versionReady, visible, scrollMode]);

  const clearFeedback = () => {
    if (!visible || !editing || busy) return false;
    setFeedback(null);
    requestAnimationFrame(() => (feedbackToggle.current ?? footer.current)?.focus({ preventScroll: true }));
    return true;
  };
  const restoreFocus = () => {
    const last = lastFocus.current;
    const target = last?.version === selected && last.node.isConnected && last.node.getClientRects().length &&
      !last.node.matches(":disabled") ? last.node : body.current;
    target?.focus({ preventScroll: true });
  };
  useImperativeHandle(ref, () => ({ closeFeedback: clearFeedback }));

  async function refresh(target: number | null) {
    const listConfig = listOptions(task.id);
    const detailConfig = target === null ? null : detailOptions(task.id, target);
    const reads = detailConfig ? [listConfig.queryKey, detailConfig.queryKey] : [listConfig.queryKey];
    await Promise.all(reads.map(async (queryKey) => {
      await query.cancelQueries({ queryKey, exact: true });
      await query.invalidateQueries({ queryKey, exact: true, refetchType: "none" });
    }));
    if (!hasConnection.current) return;
    // Fetch the original version even if the user has since switched to another one.
    const results = await Promise.allSettled([
      query.fetchQuery(listConfig),
      ...(detailConfig ? [query.fetchQuery(detailConfig)] : []),
      query.invalidateQueries({ queryKey: ["task", task.id] }),
      query.invalidateQueries({ queryKey: ["snapshot"] }),
    ]);
    if (target !== null && results[0]?.status === "fulfilled" && results[1]?.status === "fulfilled") {
      setRequireRead((before) => {
        const next = new Set(before); next.delete(target); return next;
      });
    }
  }

  useLayoutEffect(() => {
    const focus = actionFocus.current;
    if (!visible || !focus || focus.version !== selected) return;
    if (!focus.node.isConnected && document.activeElement === document.body) footer.current?.focus({ preventScroll: true });
    if (!busy) actionFocus.current = null;
  });

  async function perform(action: Action, trigger: HTMLElement) {
    if (!visible || !connected || inFlight.current || selected === null) return;
    if (action === "approve" ? !canApprove : action === "request_changes" ? !canRequestChanges : !canRequest) return;
    const target = selected;
    const draft = (drafts[target] ?? "").trim();
    if (action === "request_changes" && (!editing || !draft)) return;
    inFlight.current = true;
    if (document.activeElement === trigger) actionFocus.current = { version: target, node: trigger };
    setBusy({ version: target, action });
    setNotice(null);
    try {
      const input: DeliveryDecisionInput | DeliveryRequestInput = action === "run" ? { kind: "run" } : action === "approve"
        ? { decision: "approve", decisionToken: review!.decisionToken! }
        : { decision: "request_changes", decisionToken: review!.decisionToken!, feedback: draft };
      const result = await api<DeliveryOperationAccepted>(
        `${versionPath(task.id, target)}/${action === "run" ? "request" : "decision"}`, input,
      );
      if (result?.accepted !== true || result.revision !== target) throw new Error();
      setNotice({ version: target, key: action === "run" ? "runAccepted" : action === "approve" ? "approveAccepted" : "changesAccepted" });
      if (action !== "run") {
        setDecided((before) => new Set([...before, target]));
        setFeedback((before) => before === target ? null : before);
      }
    } catch (error) {
      const rejected = error instanceof ApiError && error.status >= 400 && error.status < 500;
      setNotice({ version: target, key: rejected ? "requestRejected" : "requestUncertain", ...(rejected ? { error } : {}) });
      setRequireRead((before) => new Set([...before, target]));
    } finally {
      try { await refresh(target); }
      finally { inFlight.current = false; setBusy(null); }
    }
  }

  function choose(next: number, focusSelector = false) {
    setReader(null);
    setSelection({ entry: revision, version: next });
    if (focusSelector) requestAnimationFrame(() => document.getElementById(versionSelectId)?.focus({ preventScroll: true }));
  }

  const official = visible && connected && task.deletedAt === null && task.status === "completed" && task.result?.previewStatus === "running" &&
    (version ? current && version.phase === "completed" && task.result.deliveryRevision === version.revision
      : selected === null && list.isSuccess && !versions.length && task.result.deliveryRevision === undefined)
    ? managedRunUrl(task.result.url) : null;
  const live = visible && connected && settled && !busy && !blockForRead && task.deletedAt === null && current &&
    !!(task.status === "pending_review" && version?.phase === "pending_review" && !decided.has(version.revision) || official);
  const preview = live && evidence ? [...evidence].reverse().find(item => item.kind === "run" && item.check.exitCode === 0 &&
    item.phase === (version?.phase === "completed" ? "integrated" : "candidate") && managedRunUrl(item.url)) : undefined;
  const previewUrl = preview?.kind === "run" ? managedRunUrl(preview.url) : null;
  const stopped = current && ["pausing", "paused", "failed"].includes(task.status);
  const reviewPhase = current && version?.phase === "pending_review" && task.status === "pending_review";
  const status = version && (current && version.phase === "pending_review" && !stopped &&
    (!reviewPhase || decided.has(version.revision)) ? "checking" : statusMessage(version, stopped));
  const activeRequests = reviewPhase && task.deliveryPolicy?.approval === "human" && !version?.decision && !version?.invalidation &&
    selected !== null && !decided.has(selected);
  const primary = official || previewUrl;
  const currentRevision = list.data?.currentRevision;
  const noSelectedRecord = selected !== null && !version && (detail.isError || detail.isSuccess);
  const openReader: OpenReader = (item, opener) => { if (selected !== null) setReader({ version: selected, item, opener }); };
  const scrollTo = (node: HTMLElement | null | undefined) => {
    node?.focus({ preventScroll: true });
    node?.scrollIntoView({ block: "nearest" });
  };
  let content: ReactNode;
  if (!version) {
    content = <div className="dr-placeholder" role={list.isError || detail.isError ? "alert" : "status"}>
      <p>{noSelectedRecord && (detail.isSuccess || (detail.error instanceof ApiError && detail.error.status === 404))
        ? t(m, "versionMissing", { version: selected })
        : (list.isError || detail.isError) ? t(m, "loadFailed")
        : list.isPending || detail.isFetching ? t(m, "loading") : t(m, task.result?.deliveryRevision === undefined && task.result ? "legacy" : "empty")}</p>
      {(list.isError || detail.isError) && <Reload onClick={() => void refresh(selected)} disabled={!connected} />}
      {noSelectedRecord && currentRevision != null && selected !== currentRevision &&
        <Button type="button" size="small" variant="outline" onClick={() => choose(currentRevision, true)}>{t(m, "viewCurrent")}</Button>}
    </div>;
  } else {
    content = <>
      <p className="dr-summary dr-original">{version.summary}</p>
      <div className="dr-reading-info">
        <h3>{t(m, "usage")}</h3><p className="dr-original">{version.usage}</p>
        <h3>{t(m, "limits")}</h3>{version.limitations.length ? <ul>{version.limitations.map((item, idx) => <li key={idx}>{item}</li>)}</ul> : <p>{t(m, "noLimits")}</p>}
        <h3>{t(m, "unverified")}</h3>{version.unverified.length ? <ul>{version.unverified.map((item, idx) => <li key={idx}>{item}</li>)}</ul> : <p>{t(m, "noUnverified")}</p>}
      </div>
      {!reviewPhase && <DeliveryHistory version={version} status={status!} />}
      <div className="dr-evidence-head">
        <h3 id={evidenceHeadingId} tabIndex={-1}>{t(m, "evidence")} <span>{version.evidenceCount.toLocaleString(locale)}</span></h3>
        {firstNew && <Button size="small" type="button" onClick={() => {
          setSeenEvidence(before => ({ ...before, [version.revision]: version.evidence.map(item => item.id) }));
          scrollTo(evidenceNodes.current.get(firstNew.id));
        }}>{t(m, "newEvidence")}</Button>}
      </div>
      {version.evidence.length ? <ul className="dr-evidence" aria-labelledby={evidenceHeadingId}>
        {version.evidence.map((item) => <li key={item.id} tabIndex={-1}
          ref={(node) => { if (node) evidenceNodes.current.set(item.id, node); else evidenceNodes.current.delete(item.id); }}
          data-evidence-kind={item.kind} data-evidence-id={item.id}>
          <DisplayEvidence evidence={item} version={version} open={openReader} live={live} />
        </li>)}
      </ul> : <p className="dr-muted">{t(m, "emptyEvidence")}</p>}
    </>;
  }

  const canOpenMaterial = version?.verification === "non_application" && !!version.evidence.length;
  const showRun = (!primary || !canApprove) && activeRequests && version?.verification === "web";
  const currentNotice = notice?.version === selected ? notice : null;
  const sending = busy?.version === selected;
  const readBeforeAct = connected && (blockForRead || (!!version && (list.isError || detail.isError)));
  const showDecision = !!version || !connected || sending || !!currentNotice || readBeforeAct;
  const feedbackSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const active = document.activeElement;
    const trigger = active instanceof HTMLElement && event.currentTarget.contains(active) ? active : event.currentTarget;
    void perform("request_changes", trigger);
  };
  const showReader = visible && reader !== null && reader.version === version?.revision;
  useLayoutEffect(() => {
    if (!showReader) return;
    // This reader is a portal inside the Sheet; handle Escape before Radix
    // dispatches to an outer layer (including immediately after opening).
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setReader(null);
    };
    window.addEventListener("keydown", dismiss, true);
    return () => window.removeEventListener("keydown", dismiss, true);
  }, [showReader]);
  return <section className="delivery-review" data-delivery-review data-version={selected ?? undefined}
    aria-label={t(m, "review")} hidden={!visible} inert={!visible}
    onFocusCapture={(event) => { if (event.currentTarget.contains(event.target)) lastFocus.current = { version: selected, node: event.target }; }}>
    {(selected !== null || primary) && <header className="dr-toolbar">
      {selected !== null && <Select id={versionSelectId} aria-label={t(m, "pickVersion")} value={selected} onChange={(event) => choose(Number(event.currentTarget.value))}>
        {!versions.some(row => row.revision === selected) && <option value={selected}>{t(m, "version", { version: selected })}</option>}
        {versions.map((row) => <option value={row.revision} key={row.revision}>{t(m, row.revision === list.data?.currentRevision ? "currentVersion" : "historyVersion", { version: row.revision })}</option>)}
      </Select>}
      {version && <div className="dr-version-meta">
        <span>{t(m, version.legacyRecovery ? "legacyRecovery" : task.deliveryPolicy?.approval === "human" ? "human" : "auto")}</span>
        <time dateTime={version.submittedAt}>{t(m, "submitted", { date: new Date(version.submittedAt).toLocaleString(locale) })}</time>
      </div>}
      {(canOpenMaterial || primary || showRun) && <div className="dr-toolbar-actions">
        {canOpenMaterial && <Button type="button" variant="outline" className="dr-icon"
          aria-label={t(m, "openResult")} title="" onClick={() => scrollTo(document.getElementById(evidenceHeadingId))}>
          <FileText size={16} aria-hidden="true" /><span className="dr-tooltip" aria-hidden="true">{t(m, "openResult")}</span>
        </Button>}
        {primary && <RunLink url={primary} label={t(m, official ? "openOfficial" : "openRun")} />}
        {showRun &&
          <Button type="button" className="dr-icon" variant="outline" aria-label={t(m, "run")} title=""
            aria-disabled={!canRequest} onClick={(event) => void perform("run", event.currentTarget)}>
            <Play size={16} aria-hidden="true" /><span className="dr-tooltip" aria-hidden="true">{t(m, "run")}</span>
          </Button>}
      </div>}
    </header>}
    <div className="dr-scroll" data-delivery-scroll role="region" aria-label={t(m, "browseEvidence")} tabIndex={0} ref={captureBody}
      onScroll={(event) => {
        if (!visible || selected === null) return;
        scrolls.current.set(selected, { ...scrolls.current.get(selected), [scrollMode]: event.currentTarget.scrollTop });
      }}>
      {content}
    </div>
    <footer className="dr-decision" data-delivery-decision ref={footer} tabIndex={-1} data-empty={!showDecision}>
      <div className="dr-live" role="status">
        {!connected ? <p>{t(m, "disconnected")}</p> : null}
        {connected && sending && <p>{t(m, "sending", { version: selected })}</p>}
        {currentNotice && <p>{t(m, currentNotice.key, { version: currentNotice.version })}
          {currentNotice.error != null && <> {presentError(locale, currentNotice.error)}</>}
        </p>}
      </div>
      {readBeforeAct &&
        <div className="dr-decision-actions"><p>{t(m, "readBeforeAct", { version: selected! })}</p>
          <Reload onClick={() => void refresh(selected)} disabled={!!busy} />
        </div>}
      {editing && selected !== null ? <form className="dr-feedback" onSubmit={feedbackSubmit} aria-labelledby={feedbackTitleId}>
        <label htmlFor={`${feedbackTitleId}-input`} id={feedbackTitleId}>{t(m, "changesTitle", { version: selected })}</label>
        <p id={`${feedbackTitleId}-help`}>{t(m, "changesHint", { version: selected })}</p>
        <textarea id={`${feedbackTitleId}-input`} aria-describedby={`${feedbackTitleId}-help`} ref={textArea}
          rows={2} maxLength={50_000} placeholder={t(m, "changesPlaceholder")} value={drafts[selected] ?? ""}
          onChange={(event) => setDrafts({ ...drafts, [selected]: event.currentTarget.value })} />
        <div className="dr-decision-actions dr-feedback-actions">
          <Button type="button" size="default" onClick={clearFeedback} disabled={!!busy}>{t(m, "cancel")}</Button>
          <Button type="submit" size="default" variant="primary" aria-disabled={!canRequestChanges || !(drafts[selected] ?? "").trim()}>{t(m, "sendChanges")}</Button>
        </div>
      </form> : activeRequests && selected !== null ? <>
        <p className="dr-decision-hint" id={decisionHintId}>{t(m, "awaiting")} {t(m, "decisionHint", { version: selected })}</p>
        {connected && (review?.blockedReason || (!settled && !list.isError && !detail.isError) || (settled && !canApprove && !blockForRead)) &&
          <p className="dr-decision-warning dr-original">{review?.blockedReason || t(m, settled ? "cannotApprove" : "checking")}</p>}
        <div className="dr-decision-actions">
          <Button type="button" size="default" variant="outline" ref={feedbackToggle} aria-disabled={!canRequestChanges}
            onClick={() => {
              if (!canRequestChanges || inFlight.current) return;
              setFeedback(selected);
              requestAnimationFrame(() => textArea.current?.focus({ preventScroll: true }));
            }}>{t(m, "requestChanges")}</Button>
          <Button type="button" size="default" variant="primary" aria-describedby={decisionHintId} aria-disabled={!canApprove}
            onClick={(event) => void perform("approve", event.currentTarget)}>{t(m, "approve")}</Button>
        </div>
      </> : version ? <div className="dr-decision-actions dr-outcome">
        <p role="status">{t(m, !current ? "history" : status!)}</p>
        {!current && currentRevision != null && currentRevision !== selected && <Button type="button" size="small" variant="outline" onClick={() => choose(currentRevision, true)}>{t(m, "viewCurrent")}</Button>}
      </div> : null}
    </footer>
    <Dialog.Root open={showReader} onOpenChange={(open) => { if (!open) setReader(null); }}>
      {reader && <Dialog.Portal>
        <Dialog.Overlay className="dr-reader-overlay" />
        <Dialog.Content className="dr-reader" aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (reader.opener.isConnected && reader.opener.getClientRects().length) reader.opener.focus({ preventScroll: true });
            else if (visible) restoreFocus();
          }}>
          <DialogHeader title={<Dialog.Title title={reader.item.title}>{reader.item.title}</Dialog.Title>}>
            <DownloadLink item={reader.item} label={t(m, "download", { title: reader.item.title })} />
            <Dialog.Close asChild><DialogCloseButton label={t(m, "close")} /></Dialog.Close>
          </DialogHeader>
          <div className="dr-reader-body">
            {reader.item.description && <p className="dr-original dr-muted">{reader.item.description}</p>}
            {inlineType(reader.item.material) === "image" ? <MaterialMedia item={reader.item} image /> : <MaterialDocument item={reader.item} />}
          </div>
        </Dialog.Content>
      </Dialog.Portal>}
    </Dialog.Root>
  </section>;
}
