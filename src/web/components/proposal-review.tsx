import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Folder } from "lucide-react";
import type { Proposal } from "../../shared/contracts";
import type { PrototypeReference } from "../../shared/prototype";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { chatMessages as m } from "../i18n/chat.messages";
import { chatUiMessages } from "../i18n/chat-ui.messages";
import { presentError } from "../presentation";
import { ProposalMarkdown } from "./chat-markdown";
import { PrototypeAttachment } from "./prototype-attachment";
import { PreviewFrame } from "./preview-frame";
import { isModelConfigurationError, useModelConfiguration } from "./model-settings";
import { Button, DisclosureIcon, Sheet } from "./ui";
import "./proposal-review.css";

type Selection = { path: string } | { prototype: PrototypeReference; index: number };
type Directory = { folders: Map<string, Directory>; files: string[] };

function directoryFor(paths: string[]): Directory {
  const root: Directory = { folders: new Map(), files: [] };
  for (const path of paths) {
    const folders = path.split("/").slice(0, -1);
    let directory = root;
    for (const name of folders) {
      const child = directory.folders.get(name) ?? { folders: new Map(), files: [] };
      directory.folders.set(name, child);
      directory = child;
    }
    directory.files.push(path);
  }
  return root;
}

function Artifacts({ directory, selected, select }: {
  directory: Directory; selected: string | undefined; select(path: string): void;
}) {
  return <>
    {directory.files.map(path => (
      <button key={path} type="button" className="proposal-entry" aria-current={selected === path || undefined}
        onClick={() => select(path)} title={path}>
        <FileText size={14} aria-hidden="true" /><code>{path.split("/").at(-1)}</code>
      </button>
    ))}
    {[...directory.folders].map(([name, child]) => (
      <details className="proposal-folder" key={name} open>
        <summary className="proposal-entry">
          <DisclosureIcon size={13} /><Folder size={14} aria-hidden="true" /><code>{name}</code>
        </summary>
        <div className="proposal-folder-contents"><Artifacts directory={child} selected={selected} select={select} /></div>
      </details>
    ))}
  </>;
}

export function ProposalReviewCard({ sessionId, proposal, pending, children }: {
  sessionId: string; proposal: Proposal; pending: boolean; children?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const models = useModelConfiguration();
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<Selection>();
  const files = (proposal.review?.files ?? []).filter(file => file.path !== ".openspec.yaml")
    .sort((a, b) => Number(!!b.tracked) - Number(!!a.tracked) || a.path.localeCompare(b.path));
  const path = selection && "path" in selection ? selection.path : undefined;
  const file = useQuery({
    queryKey: ["proposal-file", sessionId, proposal.id, path],
    enabled: open && !!path,
    retry: false,
    queryFn: ({ signal }) => api<{ content: string }>(
      `/api/sessions/${sessionId}/proposals/${proposal.id}/file?${new URLSearchParams({ path: path! })}`, undefined, { signal }),
  });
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
  const createError = create.isError && <div role="alert" className="proposal-error">
    <p>{presentError(locale, create.error)}</p>
    {create.error instanceof ApiError && isModelConfigurationError(create.error.code) &&
      <Button type="button" size="small" variant="outline" onClick={event => models.openSettings(event.currentTarget)}>
        {t(chatUiMessages, "uiConfigureModel")}
      </Button>}
  </div>;

  return <div className="question-card goal-question" data-proposal-id={proposal.id}>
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
          setSelection(files[0] && { path: files[0].path });
          setOpen(true);
        }}>{t(m, "viewProposal")}</Button>
    </div>
    <Sheet open={open} onOpenChange={setOpen} title={proposal.title} wide className="proposal-review-dialog">
      <div className="proposal-workspace">
        <nav className="proposal-directory" aria-label={t(m, "proposalDirectory")}>
          <h3>{t(m, "proposalDirectory")}</h3>
          <Artifacts directory={directoryFor(files.map(item => item.path))} selected={path}
            select={path => setSelection({ path })} />
          {prototypes.length > 0 && <div className="proposal-prototypes">
            <h3>{t(m, "proposalPrototype")}</h3>
            {prototypes.map((prototype, index) => {
              const version = /-v(\d+)\/$/.exec(prototype.path)?.[1];
              return <button type="button" key={prototype.path} className="proposal-entry"
                aria-current={selection && "prototype" in selection && selection.prototype.path === prototype.path || undefined}
                onClick={() => setSelection({ prototype, index })}>
                <FileText size={14} aria-hidden="true" /><span>{prototype.title}</span>
                {version && <small>{t(m, "version", { version })}</small>}
              </button>;
            })}
          </div>}
        </nav>
        <section className="proposal-preview" key={path ?? (selection && "prototype" in selection ? selection.prototype.path : "")}>
          {!pending && <><div className="proposal-history">{t(m, "proposalPastReadOnly")}</div>{createError}</>}
          {path && <>
            <code className="proposal-path">{path}</code>
            {file.isPending ? <p role="status">{t(m, "proposalFileLoading")}</p>
              : file.isError ? <div role="alert" className="proposal-error">
                <p>{presentError(locale, file.error)}</p>
                <Button type="button" size="default" variant="outline" onClick={() => void file.refetch()}>{t(m, "proposalRetry")}</Button>
              </div>
              : <ProposalMarkdown>{file.data.content}</ProposalMarkdown>}
          </>}
          {selection && "prototype" in selection &&
            <PrototypeAttachment item={selection.prototype} inline
              reviewBase={`/api/prototypes/reviews/${sessionId}/${proposal.id}-${selection.index}`}
              frame={(source, onRetry) =>
              <PreviewFrame key={source} source={source} title={selection.prototype.title}
                onRetry={onRetry} onEscape={() => setOpen(false)} />} />}
        </section>
      </div>
      {pending && <footer className="proposal-footer">
        {createError}
        <div className="proposal-actions">
          <p>{t(m, "proposalExecute")}</p>
          <div>
            <Button type="button" size="default" onClick={() => setOpen(false)}>{t(m, "proposalBack")}</Button>
            <Button type="button" size="default" variant="primary"
              disabled={create.isPending || !!path && (file.isPending || file.isError)}
              onClick={() => create.mutate()}>{t(m, create.isPending ? "proposalCreating" : "proposalCreate")}</Button>
          </div>
        </div>
      </footer>}
    </Sheet>
  </div>;
}
