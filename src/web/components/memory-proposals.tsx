import { useLayoutEffect, useRef } from "react";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, CircleAlert, Clock, LoaderCircle } from "lucide-react";
import type { MemoryCreate, MemoryProposal } from "../../shared/memory";
import { api, ApiError } from "../api";
import { defineMessages, useI18n } from "../i18n";
import { presentError } from "../presentation";
import { Button, restoreDialogFocus } from "./ui";
import "./memory-proposals.css";

const messages = defineMessages({
  create: "新增记忆", update: "修改记忆", delete: "删除记忆",
  confirmCreate: "确认新增", confirmUpdate: "确认修改", confirmDelete: "确认删除", reject: "拒绝",
  main: "Main", taskLead: "TaskLead", worker: "Worker",
  project: "当前项目", global: "全局（所有项目）",
  fact: "事实", preference: "偏好", decision: "决定", procedure: "操作方法",
  before: "修改前", after: "修改后", empty: "正文为空", expires: "有效期至 {date}", pending: "待确认",
  error: "操作未完成", submitting: "正在处理决定…", unconfirmed: "无法确认决定是否已生效，正在核对提案状态。",
}, {
  create: "Add memory", update: "Update memory", delete: "Delete memory",
  confirmCreate: "Add memory", confirmUpdate: "Confirm change", confirmDelete: "Delete memory", reject: "Reject",
  main: "Main", taskLead: "TaskLead", worker: "Worker",
  project: "Current project", global: "Global (all projects)",
  fact: "Fact", preference: "Preference", decision: "Decision", procedure: "Procedure",
  before: "Before", after: "After", empty: "No content", expires: "Expires {date}", pending: "Pending",
  error: "Operation failed", submitting: "Submitting decision…", unconfirmed: "Could not confirm the decision. Checking the proposal status.",
});
const confirmLabels = { create: "confirmCreate", update: "confirmUpdate", delete: "confirmDelete" } as const;

function ProposalText({ content }: { content: string }) {
  const { t } = useI18n();
  return <p className="memory-proposal-text" data-empty={content === "" || undefined}>{content === "" ? t(messages, "empty") : content}</p>;
}

function ProposalVersion({ entry, version, showTitle, showType }: {
  entry: MemoryCreate; version: "before" | "after"; showTitle: boolean; showType: boolean;
}) {
  const { t } = useI18n();
  return <div className="memory-proposal-version" data-memory-version={version}>
    <div className="memory-proposal-version-label">
      <strong>{t(messages, version)}</strong>{showType && <span>{t(messages, entry.type)}</span>}
    </div>
    {showTitle && <h3>{entry.title}</h3>}
    <ProposalText content={entry.content} />
  </div>;
}

const proposalKey = (sessionId: string) => ["memory-proposals", sessionId];
const proposalUrl = (sessionId: string) => `/api/sessions/${sessionId}/memory-proposals`;

function ProposalCard({ proposal }: { proposal: MemoryProposal }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const card = useRef<HTMLElement>(null);
  const { sessionId, id } = proposal;
  const key = proposalKey(sessionId), mutationKey = [...key, id];
  const filters = { mutationKey, exact: true };
  const attempt = useMutationState({ filters, select: mutation => mutation.state }).at(-1);
  const decision = useMutation({
    mutationKey,
    networkMode: "always", retry: false,
    mutationFn: (accept: boolean) => api(`${proposalUrl(sessionId)}/${id}/decision`, { accept }),
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData<MemoryProposal[]>(key, current => current?.filter(row => row.id !== id));
    },
    onSettled: async () => {
      void client.invalidateQueries({ queryKey: ["memory"] });
      await client.invalidateQueries({ queryKey: key });
    },
  });
  useLayoutEffect(() => {
    const element = card.current;
    return () => {
      if (!element?.contains(document.activeElement)) return;
      const deck = element.closest(".command-deck");
      const cards = Array.from(deck?.querySelectorAll<HTMLElement>("[data-memory-proposal]") ?? []);
      const index = cards.indexOf(element);
      const adjacent = [cards[index + 1], cards[index - 1]];
      const fallback = deck?.querySelector<HTMLElement>("#chat-draft");
      requestAnimationFrame(() => {
        // The composer is keyed by session. A detached composer means this is no longer the original chat.
        if (element.isConnected || !deck?.isConnected || !fallback?.isConnected) return;
        const remaining = adjacent.filter((row): row is HTMLElement => !!row && row.dataset.proposalSession === sessionId);
        [...remaining.map(row => row.querySelector<HTMLElement>("button[data-memory-confirm]:not([aria-disabled=true])")), fallback].some(restoreDialogFocus);
      });
    };
  }, [sessionId]);
  const busy = attempt?.status === "pending" || attempt?.status === "success";
  const uncertain = attempt?.error && !(attempt.error instanceof ApiError && attempt.error.status < 500 && attempt.error.status !== 408);
  const submit = (accept: boolean) => {
    if (busy || client.isMutating(filters)) return;
    decision.mutate(accept);
  };
  const pendingIcon = <LoaderCircle size={14} className="motion-safe:animate-spin" aria-hidden="true" />;
  const { operation, before, after, expiresAt } = proposal;
  const entry = operation === "delete" ? before : after;
  if (!entry) return null;
  // Only an update shows both snapshots. Role and scope are fixed by the proposal contract.
  const comparison = operation === "update" && before && after;
  const commonTitle = !comparison || before.title === after.title;
  const commonType = !comparison || before.type === after.type;
  const confirm = t(messages, confirmLabels[operation]);
  const reject = t(messages, "reject");
  return <section ref={card} className="memory-proposal" data-memory-proposal={id} data-proposal-session={sessionId} data-operation={operation} aria-label={t(messages, operation)}>
    <header className="memory-proposal-header">
      <span className="memory-proposal-operation"><BookOpen size={16} aria-hidden="true" />{t(messages, operation)}</span>
      <div className="memory-proposal-meta">
        <span>{t(messages, entry.role)}</span><span>{t(messages, entry.scope)}</span>
        {commonType && <span>{t(messages, entry.type)}</span>}
      </div>
      <span className="memory-proposal-pending">{t(messages, "pending")}</span>
    </header>
    <div className="memory-proposal-reading">
      {commonTitle && <h2>{entry.title}</h2>}
      {comparison ? <div className="memory-proposal-comparison">
        <ProposalVersion entry={before} version="before" showTitle={!commonTitle} showType={!commonType} />
        <ProposalVersion entry={after} version="after" showTitle={!commonTitle} showType={!commonType} />
      </div> : <ProposalText content={entry.content} />}
    </div>
    {attempt?.error && <p className="memory-proposal-notice" data-uncertain={!!uncertain || undefined} role="alert">
      <CircleAlert size={14} aria-hidden="true" /><span>{uncertain ? t(messages, "unconfirmed") : `${t(messages, "error")} · ${presentError(locale, attempt.error)}`}</span>
    </p>}
    <footer className="memory-proposal-footer">
      <span className="memory-proposal-expiry"><Clock size={14} aria-hidden="true" />
        <time dateTime={expiresAt}>{t(messages, "expires", { date: new Date(expiresAt).toLocaleString(locale) })}</time>
      </span>
      <div className="memory-proposal-actions">
        <Button size="small" type="button" variant="outline" aria-label={reject} aria-disabled={busy} aria-busy={busy && attempt?.variables === false} onClick={() => submit(false)}>
          <span aria-hidden="true">{reject}</span>{busy && attempt?.variables === false && pendingIcon}
        </Button>
        <Button size="small" type="button" variant="primary" data-memory-confirm="" data-danger={proposal.operation === "delete" || undefined} aria-label={confirm} aria-disabled={busy} aria-busy={busy && attempt?.variables === true} onClick={() => submit(true)}>
          <span aria-hidden="true">{confirm}</span>{busy && attempt?.variables === true && pendingIcon}
        </Button>
      </div>
      <span className="sr-only" role="status">{busy ? t(messages, "submitting") : ""}</span>
    </footer>
  </section>;
}

export function MemoryProposals({ sessionId }: { sessionId: string }) {
  const { t, locale } = useI18n();
  const query = useQuery({
    queryKey: proposalKey(sessionId),
    queryFn: ({ signal }) => api<MemoryProposal[]>(proposalUrl(sessionId), undefined, { signal }),
    refetchInterval: 2000, retry: false,
  });
  return <>{query.data?.map(proposal => <ProposalCard key={proposal.id} proposal={proposal} />)}
    {query.error && <p role="alert">{t(messages, "error")} · {presentError(locale, query.error)}</p>}
  </>;
}
