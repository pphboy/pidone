import React, { useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, ChevronRight, CircleHelp, ClipboardList, FileText, History, Inbox, Info, PackageCheck, X } from "lucide-react";
import type { MessageCenterItem, MessageCenterPage } from "../../shared/contracts";
import { api, filterDeletedMessageCenterPage } from "../api";
import { useI18n, defineMessages } from "../i18n";
import { alertSummary, reviewAlertEvidence, reviewAlertVersion } from "../alerts";
import { openMessageTarget } from "../message-navigation";
import { acknowledgePending, readAcknowledged } from "../message-read";

const m = defineMessages({ title: "消息", pendingTitle: "待处理", recent: "最近消息", empty: "暂无消息", emptyNote: "需要关注的消息和交付结果会出现在这里。", noPending: "暂无待处理事项", loading: "正在读取消息…", error: "消息暂时无法加载", retry: "重新加载消息", more: "查看更早消息", close: "关闭消息", unavailable: "找不到这条原消息。你可以继续查看其他消息。", pending: "待处理", unread: "未读", read: "已读", handled: "已处理", attention: "需关注", completion: "已完成", hasPending: "消息，有未读待处理项", markRead: "全部标为已读", noUnread: "没有未读消息", saveFailed: "无法保存已读状态，本次仅在当前页面生效。" }, { title: "Messages", pendingTitle: "Pending", recent: "Recent messages", empty: "No messages", emptyNote: "Important messages and deliveries will appear here.", noPending: "Nothing pending", loading: "Loading messages…", error: "Could not load messages", retry: "Reload messages", more: "Load earlier messages", close: "Close messages", unavailable: "The original message could not be found. You can continue browsing other messages.", pending: "Pending", unread: "Unread", read: "Read", handled: "Handled", attention: "Attention", completion: "Completed", hasPending: "Messages, unread pending items", markRead: "Mark all as read", noUnread: "No unread messages", saveFailed: "Could not save read status; it only applies on this page." });

export function MessageCenter({ pendingIds }: { pendingIds: string[] }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false), [unavailable, setUnavailable] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(readAcknowledged);
  const [saveFailed, setSaveFailed] = useState(false);
  const unreadIds = new Set(pendingIds.filter(id => !acknowledged.has(id)));
  const hasPending = unreadIds.size > 0;
  const markRead = () => {
    if (!hasPending) return;
    const result = acknowledgePending(acknowledged, pendingIds);
    setAcknowledged(result.ids);
    setSaveFailed(!result.saved);
  };
  const trigger = useRef<HTMLButtonElement>(null), heading = useRef<HTMLHeadingElement>(null), root = useRef<HTMLDivElement>(null);
  const query = useQueryClient();
  const list = useInfiniteQuery({ queryKey: ["message-center"], enabled: open, initialPageParam: null as string | null, queryFn: async ({ pageParam, signal }) => filterDeletedMessageCenterPage(query, await api<MessageCenterPage>(`/api/message-center${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`, undefined, { signal })), getNextPageParam: page => page.nextCursor ?? undefined });
  useEffect(() => { if (open) heading.current?.focus(); }, [open]);
  useEffect(() => {
    const failed = (event: Event) => { const id = (event as CustomEvent<string>).detail; setUnavailable(id); };
    window.addEventListener("message-source-unavailable", failed);
    return () => window.removeEventListener("message-source-unavailable", failed);
  }, []);
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); setOpen(false); trigger.current?.focus(); } };
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("keydown", key); document.addEventListener("pointerdown", outside);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", outside); };
  }, [open]);
  const pending = list.data?.pages[0]?.pending ?? [];
  const seen = new Set(pending.map(item => item.id));
  const history = (list.data?.pages.flatMap(page => page.history) ?? []).filter(item => { if (seen.has(item.id)) return false; seen.add(item.id); return true; });
  const jump = async (item: MessageCenterItem) => {
    setUnavailable(null);
    try { if (await openMessageTarget(item)) setOpen(false); else setUnavailable(item.id); }
    catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) setUnavailable(item.id); }
  };
  const rows = (items: MessageCenterItem[], pendingGroup = false) => <ul>{items.map(item => {
    const isPending = pendingGroup && item.pending;
    const unread = isPending && unreadIds.has(item.id);
    const review = item.reviewAttention;
    const Icon = review ? ClipboardList : item.kind === "question" || item.kind === "scope" ? CircleHelp : item.kind === "proposal" || item.kind === "goal" ? FileText : item.kind === "completion" ? PackageCheck : Info;
    const status = item.pending ? t(m, "pending") : item.kind === "completion" ? t(m, "completion") : item.kind === "attention" ? t(m, "attention") : t(m, "handled");
    const evidence = review ? reviewAlertEvidence(review) : "";
    return <li key={item.id}><button className="message-entry" data-unread={unread || undefined} type="button" onClick={() => void jump(item)}>
      <span className="message-entry-icon" data-pending={item.pending} data-kind={item.kind}><Icon size={18} aria-hidden="true" /></span>
      <span className="message-entry-title">{review ? `${review.taskTitle} · ${reviewAlertVersion(review.revision, locale)}` : item.summary}</span>
      <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
      <ChevronRight size={14} className="message-chevron" aria-hidden="true"/>
      <span className="message-entry-meta">{item.sessionName} · {status}{isPending && <span className="sr-only"> · {t(m, unread ? "unread" : "read")}</span>}
        {review && <><br />{alertSummary(review.summary, 240)}{evidence && <><br />{alertSummary(evidence, 160)}</>}</>}
      </span>
    </button>{unavailable === item.id && <p className="message-error" role="status">{t(m, "unavailable")}</p>}</li>;
  })}</ul>;
  return <div className="message-center" ref={root}>
    <button className="btn btn-ghost btn-icon message-trigger" ref={trigger} type="button" aria-label={t(m, hasPending ? "hasPending" : "title")} title={t(m, hasPending ? "hasPending" : "title")} aria-expanded={open} aria-controls="message-center-panel" onClick={() => setOpen(value => !value)}><Bell size={17} aria-hidden="true"/>{hasPending && <span className="message-dot" aria-hidden="true"/>}</button>
    {!open && unavailable && <div className="message-source-notice" role="status">{t(m, "unavailable")} <button type="button" aria-label={t(m, "close")} onClick={() => setUnavailable(null)}><X size={14} aria-hidden="true" /></button></div>}
    {open && <section id="message-center-panel" className="message-panel" aria-labelledby="message-center-title"><header><h2 id="message-center-title" ref={heading} tabIndex={-1}><Inbox size={19} aria-hidden="true"/>{t(m, "title")}</h2><div className="message-header-actions"><div className="message-read-tool"><button className="btn btn-ghost btn-icon message-read-button" type="button" aria-label={t(m, "markRead")} aria-disabled={!hasPending} onClick={markRead}><CheckCheck size={16} aria-hidden="true" /></button><span className="message-read-hint" aria-hidden="true">{t(m, hasPending ? "markRead" : "noUnread")}</span></div><button className="btn btn-ghost btn-icon" type="button" aria-label={t(m, "close")} title={t(m, "close")} onClick={() => { setOpen(false); trigger.current?.focus(); }}><X size={16}/></button></div></header><div className="message-scroll">
      {saveFailed && <p className="message-state" role="status">{t(m, "saveFailed")}</p>}
      {list.isPending ? <p className="message-state" role="status">{t(m, "loading")}</p> : list.isError && !list.data ? <div className="message-state"><p>{t(m, "error")}</p><button type="button" onClick={() => void list.refetch()}>{t(m, "retry")}</button></div> : !pending.length && !history.length ? <div className="message-state"><strong>{t(m, "empty")}</strong><p>{t(m, "emptyNote")}</p></div> : <><section className="message-group"><h3><ClipboardList size={14}/>{t(m, "pendingTitle")}</h3>{pending.length ? rows(pending, true) : <p className="message-state">{t(m, "noPending")}</p>}</section>{!!history.length && <section className="message-group"><h3><History size={14}/>{t(m, "recent")}</h3>{rows(history)}</section>}{list.hasNextPage && <button className="message-more" type="button" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? t(m, "loading") : list.isFetchNextPageError ? t(m, "retry") : t(m, "more")}</button>}</>}
      {list.isRefetchError && !list.isFetchNextPageError && list.data && <div className="message-state" role="status"><p>{t(m, "error")}</p><button type="button" onClick={() => void list.refetch()}>{t(m, "retry")}</button></div>}
      {unavailable && ![...pending, ...history].some(item => item.id === unavailable) && <p className="message-error" role="status">{t(m, "unavailable")}</p>}
    </div></section>}
  </div>;
}
