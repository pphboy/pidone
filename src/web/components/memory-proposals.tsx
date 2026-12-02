import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MemoryProposal } from "../../shared/memory";
import { api } from "../api";
import { defineMessages, useI18n } from "../i18n";
import { presentError } from "../presentation";
import { Button } from "./ui";

const messages = defineMessages({ title: "记忆修改提案", create: "新建", update: "修改", delete: "删除", before: "修改前", after: "修改后", confirm: "确认修改", reject: "拒绝", expires: "有效期至", error: "操作未完成" }, { title: "Memory change proposal", create: "Create", update: "Update", delete: "Delete", before: "Before", after: "After", confirm: "Confirm change", reject: "Reject", expires: "Expires", error: "Operation failed" });
export function MemoryProposals({ sessionId }: { sessionId: string }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const url = `/api/sessions/${sessionId}/memory-proposals`;
  const query = useQuery({ queryKey: ["memory-proposals", sessionId], queryFn: () => api<MemoryProposal[]>(url), refetchInterval: 2000 });
  const decision = useMutation({ mutationFn: ({ id, accept }: { id: string; accept: boolean }) => api(`${url}/${id}/decision`, { accept }), onSettled: () => { void client.invalidateQueries({ queryKey: ["memory-proposals", sessionId] }); void client.invalidateQueries({ queryKey: ["memory"] }); } });
  return <>{query.data?.map(proposal => <section className="message assistant" key={proposal.id} aria-label={t(messages, "title")}>
    <strong>{t(messages, "title")} · {t(messages, proposal.operation)}</strong>
    <p>{(proposal.after ?? proposal.before)?.role} · {(proposal.after ?? proposal.before)?.scope} · {(proposal.after ?? proposal.before)?.title}</p>
    {proposal.before && <div><b>{t(messages, "before")}</b><p>{proposal.before.type} · {proposal.before.title}</p><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{proposal.before.content}</pre></div>}
    {proposal.after && <div><b>{t(messages, "after")}</b><p>{proposal.after.type} · {proposal.after.title}</p><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{proposal.after.content}</pre></div>}
    <p>{t(messages, "expires")} {new Date(proposal.expiresAt).toLocaleString(locale)}</p>
    <Button size="small" type="button" disabled={decision.isPending} onClick={() => decision.mutate({ id: proposal.id, accept: true })}>{t(messages, "confirm")}</Button>{" "}
    <Button size="small" type="button" variant="outline" disabled={decision.isPending} onClick={() => decision.mutate({ id: proposal.id, accept: false })}>{t(messages, "reject")}</Button>
  </section>)}{decision.error && <p role="alert">{t(messages, "error")} · {presentError(locale, decision.error)}</p>}{query.error && <p role="alert">{t(messages, "error")} · {presentError(locale, query.error)}</p>}</>;
}
