import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Eye } from "lucide-react";
import type { Proposal } from "../../shared/contracts";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { chatMessages as m } from "../i18n/chat.messages";
import { chatUiMessages } from "../i18n/chat-ui.messages";
import { presentError } from "../presentation";
import { ChangeReader, type ChangeReaderHandle } from "./change-reader";
import { PrototypeAttachment } from "./prototype-attachment";
import { PreviewFrame } from "./preview-frame";
import { isModelConfigurationError, useModelConfiguration } from "./model-settings";
import { Button, Sheet } from "./ui";
import "./proposal-review.css";

export function ProposalReviewCard({ sessionId, proposal, pending, children }: {
  sessionId: string; proposal: Proposal; pending: boolean; children?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const models = useModelConfiguration();
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<number>();
  const [chatWidth, setChatWidth] = useState<number>();
  const card = useRef<HTMLDivElement>(null);
  const reader = useRef<ChangeReaderHandle>(null);
  const prototypeOrigin = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const chat = card.current?.closest(".workspace-chat");
    if (!open || !chat) return;
    const update = () => setChatWidth(chat.clientWidth || undefined);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(chat);
    return () => observer.disconnect();
  }, [open]);
  const refresh = () => Promise.all([
    client.invalidateQueries({ queryKey: ["snapshot"] }),
    client.invalidateQueries({ queryKey: ["messages", sessionId] }),
  ]);
  const create = useMutation({
    mutationFn: () => api(`/api/sessions/${sessionId}/confirm`, { proposalId: proposal.id, action: "confirm" }),
    onSuccess: async () => { await refresh(); setOpen(false); },
    onError: refresh,
  });
  const prototypes = proposal.prototypes ?? [];
  const prototype = selection === undefined ? undefined : prototypes[selection];
  const base = `/api/sessions/${sessionId}/proposals/${proposal.id}`;
  const returnFromPrototype = () => {
    setSelection(undefined);
    requestAnimationFrame(() => {
      const origin = prototypeOrigin.current;
      const target = origin?.getClientRects().length ? origin : card.current?.ownerDocument.querySelector<HTMLElement>(".proposal-review-dialog [data-change-directory-toggle]");
      target?.focus({ preventScroll: true });
    });
  };
  const createError = create.isError && <div role="alert" className="proposal-error">
    <p>{presentError(locale, create.error)}</p>
    {create.error instanceof ApiError && isModelConfigurationError(create.error.code) &&
      <Button type="button" size="small" variant="outline" onClick={event => models.openSettings(event.currentTarget)}>
        {t(chatUiMessages, "uiConfigureModel")}
      </Button>}
  </div>;

  return <div ref={card} className="question-card goal-question" data-proposal-id={proposal.id}>
    <div className="question-body">
      <p className="question-hint">{t(m, "planReview")}</p>
      <h3 className="question-title">{proposal.title}</h3>
      {children}
    </div>
    <div className="question-footer action-footer">
      <span className="selection-hint">{!pending && t(m, "proposalHistory")}</span>
      <Button type="button" size="default" variant={pending ? "primary" : "outline"}
        className="question-action" onClick={() => {
          create.reset();
          setSelection(undefined);
          setOpen(true);
        }}>{t(m, "viewProposal")}</Button>
    </div>
    <Sheet open={open} onOpenChange={setOpen} title={proposal.title} wide className="proposal-review-dialog"
      onEscapeKeyDown={event => {
        if (reader.current?.closeDirectory()) event.preventDefault();
        else if (prototype) { event.preventDefault(); returnFromPrototype(); }
      }}>
      <div className="proposal-workspace" style={chatWidth ? { "--proposal-chat-width": `${chatWidth}px` } as CSSProperties : undefined}>
        <ChangeReader ref={reader} identity={`proposal:${sessionId}:${proposal.id}`}
          directoryUrl={`${base}/change`} fileUrl={`${base}/file`}
          onSelectFile={() => setSelection(undefined)}
          back={prototype ? returnFromPrototype : undefined}
          notice={!pending && <><div className="proposal-history">{t(m, "proposalPastReadOnly")}</div>{createError}</>}
          directoryExtra={prototypes.length > 0 && <div className="proposal-prototypes">
            <h3>{t(m, "proposalPrototype")}</h3>
            {prototypes.map((item, index) => {
              const version = /-v(\d+)\/$/.exec(item.path)?.[1];
              const label = version ? `${item.title} · ${t(m, "version", { version })}` : item.title;
              return <div className="proposal-prototype-row" key={item.path}>
                <button type="button" className="proposal-prototype-button" aria-label={label} title={label}
                  aria-current={selection === index || undefined} onClick={event => {
                    prototypeOrigin.current = event.currentTarget;
                    // The row is also the only reading entry while the narrow
                    // directory is open. Re-selecting the current prototype
                    // returns to the canvas instead of leaving the directory up.
                    if (selection === index) reader.current?.closeDirectory();
                    else setSelection(index);
                  }}>
                  <span>{item.title}{version && <small>{` · ${t(m, "version", { version })}`}</small>}</span>
                  <Eye size={16} aria-hidden="true" />
                </button>
              </div>;
            })}
          </div>}
          extraSelection={prototype && {
            key: prototype.path, title: prototype.title,
            content: <PrototypeAttachment key={prototype.path} item={prototype} inline detail
              reviewBase={`/api/prototypes/reviews/${sessionId}/${proposal.id}-${selection}`}
              frame={(source, onRetry) =>
                <PreviewFrame key={source} source={source} title={prototype.title}
                  onRetry={onRetry} onEscape={returnFromPrototype} />} />,
          }} />
      </div>
      {pending && <footer className="proposal-footer">
        {createError}
        <div className="proposal-actions">
          <p>{t(m, "proposalExecute")}</p>
          <div>
            <Button type="button" size="default" onClick={() => setOpen(false)}>{t(m, "proposalBack")}</Button>
            <Button type="button" size="default" variant="primary"
              disabled={create.isPending}
              onClick={() => create.mutate()}>{t(m, create.isPending ? "proposalCreating" : "proposalCreate")}</Button>
          </div>
        </div>
      </footer>}
    </Sheet>
  </div>;
}
