import { useId, useState } from "react";
import { useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import type { MainSkillAction, MainSkillActionCard, MainSkillActionStep, MainSkillSource, SkillActionDecision } from "../../shared/main-skill-actions";
import { ApiError, mainSkillActionsKey, submitMainSkillDecision } from "../api";
import { useI18n } from "../i18n";
import { errorMessages } from "../i18n/errors.messages";
import { mainSkillActionMessages as m } from "../i18n/main-skill-actions.messages";
import { Button } from "./ui";

const sources = { pidone: "PiDone", claude: "Claude", codex: "Codex", shared: "Shared (.agents)", universal: "Universal" } as const;
const stepLabel = { use_once: "useStep", load_global: "loadStep", enable_main: "enableStep" } as const;
function reason(code?: string) {
  if (code === "RESOURCE_VERSION_CONFLICT" || code === "SKILL_NAME_CONFLICT") return "conflict";
  if (code === "SKILL_ACTION_UNAVAILABLE" || code === "SKILL_NOT_FOUND" || code === "UNSAFE_PATH") return "unavailable";
}

function Source({ source }: { source: MainSkillSource }) {
  const { t } = useI18n();
  return <div className="skill-action-source">
    <div>{[t(m, source.scope), t(m, source.ownership), ...source.sources.filter(item => item !== "pidone").map(item => sources[item])].join(" · ")}</div>
    <code>{source.directory}</code>
    {source.sourceDirectory && <div>{t(m, "imported", { name: source.sourceDirectory })}</div>}
    <code>{source.id}</code>
  </div>;
}

function Step({ step }: { step: MainSkillActionStep }) {
  const { t } = useI18n();
  const detail = reason(step.code);
  return <li data-step={step.step} data-status={step.status}>
    {t(m, stepLabel[step.step])}: <strong>{t(m, step.status)}</strong>
    {step.unchanged && <span> · {t(m, "unchanged")}</span>}
    {detail && <span> · {t(m, detail)}</span>}
  </li>;
}

export function MainSkillAction({ card, readError, recheck }: {
  card: MainSkillActionCard;
  readError: boolean;
  recheck(): void;
}) {
  const { t } = useI18n();
  const title = useId();
  const [choice, setChoice] = useState<MainSkillAction>();
  const client = useQueryClient();
  // Keep the attempt lock when the user switches conversations or views. The
  // server remains the source of truth for status and individual outcomes.
  const mutationKey = ["main-skill-decision", card.sessionId, card.id];
  const filters = { mutationKey, exact: true };
  const [attempt] = useMutationState({ filters, select: value => value.state });
  const decision = useMutation({
    mutationKey,
    gcTime: Infinity,
    networkMode: "always", // Do not hold a user decision for later transmission on reconnect.
    retry: false,
    mutationFn: (input: SkillActionDecision) => submitMainSkillDecision(card.sessionId, card.id, input),
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: mainSkillActionsKey(card.sessionId) }),
        client.invalidateQueries({ queryKey: ["agent-resources"] }),
        client.invalidateQueries({ queryKey: ["global-skills"] }),
      ]);
    },
  });
  const submit = (input: SkillActionDecision) => {
    if (readError || card.status !== "pending" || client.getMutationCache().find(filters)) return;
    decision.mutate(input);
  };
  const variables = attempt?.variables as SkillActionDecision | undefined;
  const sentAction = variables && "action" in variables ? variables.action : undefined;
  const option = card.options.find(item => item.action === (card.action ?? sentAction ?? choice)) ?? (card.options.length === 1 ? card.options[0] : undefined);
  const pending = card.status === "pending";
  const interactive = pending && !attempt && !readError;
  const status = attempt?.status === "pending" && pending ? "applying" : card.status;
  const canPreview = pending || card.status === "applying" || !!card.action;
  const result = card.result?.steps ?? [];
  const partial = result.some(step => step.status === "succeeded") && result.some(step => step.status !== "succeeded");
  const failedRead = readError && !attempt;
  const uncertain = pending && attempt && attempt.status !== "pending";
  const attemptReason = attempt?.error instanceof ApiError ? reason(attempt.error.code) : undefined;
  const continuation = card.continuation;
  const continuationCode = continuation?.status === "failed" ? continuation.code : undefined;
  const credentialHint = continuationCode === "API_KEY_ENV_UNAVAILABLE" || continuationCode === "API_KEY_INVALID_SYNTAX"
    ? t(errorMessages, continuationCode) : undefined;
  const continuationLabel = continuation?.status !== "failed" ? continuation?.status
    : continuation.code === "SKILL_CONTINUATION_UNKNOWN" ? "resumeUnknown"
    : continuation.code === "SKILL_CONTINUATION_STOPPED" || continuation.code === "SKILL_CONTINUATION_INTERRUPTED" ? "interrupted" : "resumeFailed";
  return <section aria-labelledby={title} className="skill-action-card" data-skill-action-id={card.id} data-status={card.status}>
    <header className="skill-action-head">
      <h3 id={title}>{t(m, "heading", { name: card.target.name })}</h3>
      {(status === "resolved" || status === "applying" || (status === "pending" && !uncertain && !failedRead)) && <p role="status">{t(m, status)}</p>}
    </header>
    <div><strong>{t(m, "source")}</strong><Source source={card.target} /></div>
    {canPreview && <>
      {card.options.length > 1 && pending && !attempt && <fieldset className="skill-action-options" disabled={!interactive}>
        <legend>{t(m, "choose")}</legend>
        {card.options.map(item => <label key={item.action}>
          <input type="radio" name={title} checked={choice === item.action} onChange={() => setChoice(item.action)} />
          <span>{t(m, item.action)}</span>
        </label>)}
      </fieldset>}
      {!!option && <div className="skill-action-impact">
        <h4>{t(m, option.action)}</h4>
        {option.action === "use_once" && <p>{t(m, "onceImpact")}</p>}
        {(option.action === "load_global" || option.action === "load_and_enable_main") && <p>{t(m, "loadImpact")}</p>}
        {(option.action === "enable_main" || option.action === "load_and_enable_main") && <p>{t(m, "enableImpact")}</p>}
        {option.replacement && <div><strong>{t(m, "replaces")}</strong><Source source={option.replacement} /></div>}
        {option.action !== "use_once" && <p>{t(m, "takesEffect")}</p>}
        <p>{t(m, option.resume ? "resumes" : "noResume")}</p>
      </div>}
    </>}
    {interactive && <div className="skill-action-controls">
      <Button type="button" variant="primary" aria-label={t(m, "confirm")} aria-disabled={!option} onClick={() => option && submit({ action: option.action })}>
        <Check size={18} aria-hidden="true" />
      </Button>
      <Button type="button" variant="outline" aria-label={t(m, "reject")} onClick={() => submit({ reject: true })}>
        <X size={18} aria-hidden="true" />
      </Button>
      <span className="skill-action-hint confirm" aria-hidden="true">{t(m, "confirm")}</span>
      <span className="skill-action-hint reject" aria-hidden="true">{t(m, "reject")}</span>
    </div>}
    {(status === "expired" || status === "rejected") && <p role="status">{t(m, status)}</p>}
    {failedRead && pending && <p role="status">{t(m, "readBlocked")}</p>}
    {uncertain && <p role="status">{t(m, readError ? "readUncertain" : "readOnly")} {attemptReason && t(m, attemptReason)}</p>}
    {(failedRead || uncertain || (readError && card.status === "applying")) && <Button type="button" variant="outline" size="default" onClick={recheck}>{t(m, "recheck")}</Button>}
    {result.length > 0 && <div aria-live="polite">
      {partial && <strong>{t(m, "partial")}</strong>}
      <ul className="skill-action-result">{result.map(step => <Step key={step.step} step={step} />)}</ul>
    </div>}
    {continuationLabel && <p className="skill-action-continuation" role="status"><strong>{t(m, "continuation")}: </strong>
      {t(m, continuationLabel)} {credentialHint && <>{credentialHint}{" "}</>}
      {continuation?.status === "failed" && t(m, card.action === "use_once" ? "noConfigChange" : "savedUnaffected")}
    </p>}
  </section>;
}
