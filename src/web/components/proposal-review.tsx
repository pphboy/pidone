import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Eye, Info, LoaderCircle, MessagesSquare, Play } from "lucide-react";
import type { ExecutionTeam } from "../../shared/execution-presets";
import type { Proposal } from "../../shared/contracts";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { chatMessages as m } from "../i18n/chat.messages";
import { chatUiMessages } from "../i18n/chat-ui.messages";
import { mcpRoleMessages } from "../i18n/mcp-role.messages";
import { isMcpTeamConflict } from "./mcp-role-selection";
import { presentError } from "../presentation";
import { ChangeReader, type ChangeReaderHandle } from "./change-reader";
import { PrototypeAttachment } from "./prototype-attachment";
import { MaterialSwitcher, ReaderExpand, prototypeMaterialLabels } from "./material-switcher";
import { PreviewFrame } from "./preview-frame";
import { isModelConfigurationError, useModelConfiguration } from "./model-settings";
import { Button, Sheet, useNativeSelectEscape } from "./ui";
import { ExecutionHandoffError, HandoffIcon, postExecutionHandoff, useExecutionHandoff } from "./execution-presets";
import "./proposal-review.css";

export function ProposalReviewCard({ sessionId, proposal, pending, children }: {
  sessionId: string; proposal: Proposal; pending: boolean; children?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const models = useModelConfiguration();
  const [open, setOpen] = useState(false);
  const [humanReview, setHumanReview] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();
  const policyHintId = useId();
  const detailsButton = useRef<HTMLButtonElement>(null);
  const detailsPanel = useRef<HTMLDivElement>(null);
  const canSelectPolicy = pending && !proposal.taskId;
  const detailsLabel = t(chatUiMessages, "proposalPolicyDetails");
  const verification = t(chatUiMessages, proposal.verification === "non_application" ? "proposalVerifyMaterials" : "proposalVerifyWeb");

  useEffect(() => {
    if (!open || !canSelectPolicy) setDetailsOpen(false);
  }, [open, canSelectPolicy]);
  useEffect(() => {
    if (!detailsOpen || !open || !canSelectPolicy) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !detailsButton.current?.contains(target) && !detailsPanel.current?.contains(target)) {
        setDetailsOpen(false);
      }
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [detailsOpen, open, canSelectPolicy]);
  const [selection, setSelection] = useState<number>();
  const [readerExpanded, setReaderExpanded] = useState(false);
  const [hasChange, setHasChange] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const reader = useRef<ChangeReaderHandle>(null);
  const prototypeControls = useRef<{ closeTransient(): boolean }>(null);
  const prototypeOrigin = useRef<HTMLButtonElement>(null);
  const refresh = () => Promise.all([
    client.invalidateQueries({ queryKey: ["snapshot"] }),
    client.invalidateQueries({ queryKey: ["messages", sessionId] }),
  ]);
  const confirming = useRef(false);
  const create = useMutation({
    mutationFn: ({ approval, team }: { approval?: "auto" | "human"; team?: ExecutionTeam }) => {
      const path = `/api/sessions/${sessionId}/confirm`;
      const body = { proposalId: proposal.id, action: "confirm", ...(approval && { approval }), ...(team && { team }) };
      return team ? postExecutionHandoff(path, body) : api(path, body);
    },
    onSuccess: () => {
      setOpen(false);
      void refresh();
    },
    onError: (error, { team }) => {
      if (error instanceof ExecutionHandoffError && team) handoff.reject(error, team);
      void refresh();
    },
    onSettled: () => { confirming.current = false; },
  });
  const handoff = useExecutionHandoff({ proposalId: proposal.id, active: canSelectPolicy, open, creating: create.isPending,
    mcpReview: proposal.mcpReview, onConfigure: models.openSettings });
  useEffect(() => { if (handoff.menu || handoff.layer) setDetailsOpen(false); }, [handoff.menu, handoff.layer]);
  const submit = () => {
    if (confirming.current || handoff.busy || handoff.menu || handoff.layer || (canSelectPolicy && (handoff.blocked || !handoff.team))) return;
    confirming.current = true;
    create.mutate(canSelectPolicy ? { approval: humanReview ? "human" : "auto", team: handoff.team! } : {});
  };
  const blockedClose = () => handoff.busy && !create.isPending;
  const prototypes = proposal.prototypes ?? [];
  const prototype = selection === undefined ? undefined : prototypes[selection];
  const labels = prototypeMaterialLabels(prototypes);
  // Published reviews can only read their recorded files, never the live change
  // identified by changeName. An empty directory response is not a material.
  const reviewFiles = proposal.review?.preview?.files ?? proposal.review?.files;
  const hasReviewFiles = reviewFiles?.some(file => file.path && (proposal.review?.preview || file.path !== ".openspec.yaml")) ?? false;
  const options = [...((reviewFiles ? hasReviewFiles : hasChange) ? [{ value: "change", label: "OpenSpec" }] : []), ...prototypes.map((item, index) => ({ value: String(index), label: labels[index]! }))];
  const toggleExpanded = () => {
    setReaderExpanded(value => !value);
    requestAnimationFrame(() => card.current?.ownerDocument.querySelector<HTMLElement>(".proposal-review-dialog [data-reader-expand]")?.focus({ preventScroll: true }));
  };
  const base = `/api/sessions/${sessionId}/proposals/${proposal.id}`;
  const closePolicyDetails = () => {
    if (!canSelectPolicy || !detailsOpen) return false;
    setDetailsOpen(false);
    detailsButton.current?.focus({ preventScroll: true });
    return true;
  };
  const returnFromPrototype = () => {
    setSelection(undefined);
    requestAnimationFrame(() => {
      const origin = prototypeOrigin.current;
      const target = origin?.getClientRects().length ? origin : card.current?.ownerDocument.querySelector<HTMLElement>(".proposal-review-dialog [data-change-directory-toggle]");
      target?.focus({ preventScroll: true });
    });
  };
  const createError = create.isError && !(canSelectPolicy && create.error instanceof ExecutionHandoffError && create.error.issues.length > 0) && <div role="alert" className="proposal-error">
    <p>{isMcpTeamConflict(create.error) ? t(mcpRoleMessages, "teamConflict") : presentError(locale, create.error)}</p>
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
          if (!create.isPending) create.reset();
          setSelection(undefined);
          setReaderExpanded(false);
          setOpen(true);
        }}>{t(m, "viewProposal")}</Button>
    </div>
    {open && canSelectPolicy && <NativePickerEscape />}
    <Sheet open={open} onOpenChange={value => { if (value || !blockedClose()) setOpen(value); }} title={proposal.title} wide
      className={`proposal-review-dialog${canSelectPolicy ? " proposal-handoff" : ""}${handoff.layer ? ` proposal-handoff-${handoff.layer}` : ""}${readerExpanded ? " proposal-reader-fullscreen" : ""}`}
      onEscapeKeyDown={event => {
        if (event.isComposing || event.keyCode === 229 || blockedClose() || closePolicyDetails() || handoff.back() || prototypeControls.current?.closeTransient() || reader.current?.closeTransient()) event.preventDefault();
        else if (readerExpanded) { event.preventDefault(); toggleExpanded(); }
        else if (prototype) { event.preventDefault(); returnFromPrototype(); }
      }}>
      <div className="proposal-workspace">
        <div className="proposal-reader-layer" data-obscured={!!handoff.layer || handoff.editPage} inert={!!handoff.layer || handoff.menu}>
        <ChangeReader ref={reader} identity={`proposal:${sessionId}:${proposal.id}`} expanded={readerExpanded}
          toolbarStart={readerExpanded && !prototype && <MaterialSwitcher value="change" options={options} onChange={value => setSelection(value === "change" ? undefined : Number(value))} />}
          toolbarEnd={!prototype && <ReaderExpand expanded={readerExpanded} onClick={toggleExpanded} />}
          directoryUrl={`${base}/change`} fileUrl={`${base}/file`} onDirectoryAvailabilityChange={setHasChange}
          onSelectFile={() => { setSelection(undefined); if (handoff.editPage) handoff.returnToReader(); }}
          back={prototype ? returnFromPrototype : undefined}
          notice={!pending && <><div className="proposal-history">{t(m, "proposalPastReadOnly")}</div>
            <p className="proposal-history">{verification}</p>{createError}</>}
          directoryExtra={prototypes.length > 0 && <div className="proposal-prototypes">
            <h3>{t(m, "proposalPrototype")}</h3>
            {prototypes.map((item, index) => {
              const label = labels[index]!;
              return <div className="proposal-prototype-row" key={item.path}>
                <button type="button" className="proposal-prototype-button" aria-label={label} title={label}
                  aria-current={selection === index || undefined} onClick={event => {
                    if (handoff.editPage) handoff.returnToReader();
                    prototypeOrigin.current = event.currentTarget;
                    // The row is also the only reading entry while the narrow
                    // directory is open. Re-selecting the current prototype
                    // returns to the canvas instead of leaving the directory up.
                    if (selection === index) reader.current?.closeDirectory();
                    else setSelection(index);
                  }}>
                  <span>{label}</span>
                  <Eye size={16} aria-hidden="true" />
                </button>
              </div>;
            })}
          </div>}
          extraSelection={prototype && {
            key: prototype.path, title: prototype.title,
            content: controls => <PrototypeAttachment key={prototype.path} item={prototype} inline detail controlsRef={prototypeControls}
              toolbarStart={<>{controls}{readerExpanded && <MaterialSwitcher value={String(selection)} options={options} onChange={value => setSelection(value === "change" ? undefined : Number(value))} />}</>}
              toolbarEnd={<ReaderExpand expanded={readerExpanded} onClick={toggleExpanded} />}
              reviewBase={`/api/prototypes/reviews/${sessionId}/${proposal.id}-${selection}`}
              frame={(source, onRetry) =>
                <PreviewFrame key={source} source={source} title={prototype.title}
                  onRetry={onRetry} onEscape={() => { if (!closePolicyDetails() && !handoff.back() && !prototypeControls.current?.closeTransient() && !reader.current?.closeTransient()) { if (readerExpanded) toggleExpanded(); else returnFromPrototype(); } }} />} />,
          }} />
        </div>
        {!handoff.layer && handoff.dialogBody}
        {handoff.subpage}
      </div>
      {!handoff.layer && <div hidden={readerExpanded}>{handoff.teamToolbar}</div>}
      {pending && !handoff.layer && <footer inert={handoff.menu} className={canSelectPolicy ? "proposal-footer proposal-footer-inline" : "proposal-footer"}>
        {createError}
        <div className="proposal-actions">
          {canSelectPolicy ? <div className="proposal-policy-inline">
            <label className="proposal-policy-option">
              <input type="checkbox" checked={humanReview} disabled={create.isPending}
                aria-describedby={policyHintId} onChange={event => setHumanReview(event.currentTarget.checked)} />
              <span>{t(chatUiMessages, "proposalHumanReview")}</span>
            </label>
            <Button ref={detailsButton} type="button" className="proposal-policy-info" data-hover-tip
              aria-label={detailsLabel} aria-expanded={detailsOpen} aria-controls={detailsId}
              onClick={() => setDetailsOpen(value => !value)}>
              <Info size={14} aria-hidden="true" />
              <span className="proposal-policy-tooltip" aria-hidden="true">{detailsLabel}</span>
            </Button>
            <div ref={detailsPanel} id={detailsId} className="proposal-policy-details" hidden={!detailsOpen}>
              <h2>{detailsLabel}</h2>
              <p id={policyHintId}>{t(chatUiMessages, "proposalApprovalModes")}</p>
              <p>{verification}</p>
            </div>
          </div> : <div className="proposal-policy">
            <p>{t(chatUiMessages, "proposalPolicyUnchanged")}</p>
            <p>{verification}</p>
          </div>}
          <div className="proposal-action-buttons">
            {canSelectPolicy ? <>
              <HandoffIcon icon={MessagesSquare} label={t(m, "proposalBack")} onClick={() => setOpen(false)} />
              <span id={`${policyHintId}-execute`} className="sr-only">{t(m, "proposalExecute")}</span>
              <HandoffIcon icon={create.isPending ? LoaderCircle : Play} className="proposal-run" variant="primary"
                aria-describedby={`${policyHintId}-execute`} disabled={handoff.busy || handoff.blocked}
                label={t(m, create.isPending ? "proposalCreating" : "proposalCreate")} onClick={submit} />
              {create.isPending && <span role="status" className="sr-only">{t(m, "proposalCreating")}</span>}
            </> : <>
              <Button type="button" size="default" onClick={() => setOpen(false)}>{t(m, "proposalBack")}</Button>
              <Button type="button" size="default" variant="primary" disabled={create.isPending} onClick={submit}>
                {create.isPending ? t(chatUiMessages, "proposalChanging") : t(m, "confirmChange")}
              </Button>
            </>}
          </div>
        </div>
      </footer>}
    </Sheet>
  </div>;
}

function NativePickerEscape() {
  useNativeSelectEscape();
  return null;
}
