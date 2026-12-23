import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, MessageSquareText } from "lucide-react";
import { useRef } from "react";
import type { Message, Question } from "../../shared/contracts";
import { api, ApiError, cacheAcceptedMessage } from "../api";
import { useI18n } from "../i18n";
import { chatMessages as m } from "../i18n/chat.messages";
import { useUI } from "../state";
import { Button, cn } from "./ui";
import { ScopeReview } from "./scope-review";

type AnswerValue = { optionIds: string[]; text: string };

export function UserQuestion({
  message,
  question,
  answer,
  pending,
  senderName,
  onError,
}: {
  message: Message;
  question: Question;
  answer?: Message;
  pending: boolean;
  senderName: string;
  onError(value: string, code?: string): void;
}) {
  const { t, locale } = useI18n();
  const submitted = useRef(false);
  const query = useQueryClient(),
    key = `${message.sessionId}:${message.id}`,
    draft = useUI(state => state.questionDrafts[key]) ?? { optionIds: [], text: "" },
    questionDraft = useUI(state => state.questionDraft),
    clearQuestionDraft = useUI(state => state.clearQuestionDraft),
    options = question.options ?? [],
    kind = question.kind,
    scopeReview = question.purpose === "task-scope",
    answered = !!answer,
    submit = useMutation({
      mutationFn: (value: AnswerValue) =>
        api<{ message?: Message }>(`/api/sessions/${message.sessionId}/answers`, {
          questionId: message.id,
          optionIds: value.optionIds,
          text: value.text,
        }),
      onSuccess: ({ message: accepted }) => {
        if (scopeReview && accepted?.replyToQuestionId === message.id) cacheAcceptedMessage(query, accepted);
        clearQuestionDraft(key);
        onError("");
        void query.invalidateQueries({
          queryKey: ["messages", message.sessionId],
        });
        void query.invalidateQueries({ queryKey: ["snapshot"] });
      },
      onError: (error) => {
        submitted.current = false;
        const known = error instanceof ApiError && error.status < 500;
        onError(
          known
            ? error.message
            : t(m, "ambiguous"),
          error instanceof ApiError ? error.code : undefined,
        );
        // An ambiguous result is reconciled by reading the stored history; the
        // accepted answer is never replayed automatically.
        void query.invalidateQueries({
          queryKey: ["messages", message.sessionId],
        });
        void query.invalidateQueries({ queryKey: ["snapshot"] });
      },
    });
  const active = pending && !answered,
    busy = submit.isPending || submit.isSuccess,
    hasAnswer = !!draft.text.trim() || draft.optionIds.length > 0,
    valid = kind === "text" ? !!draft.text.trim() : hasAnswer,
    choose = (id: string) => {
      if (!active || busy) return;
      if (kind === "single")
        questionDraft(key, {
          optionIds: draft.optionIds.includes(id) ? [] : [id],
        });
      else
        questionDraft(key, {
          optionIds: draft.optionIds.includes(id)
            ? draft.optionIds.filter((value) => value !== id)
            : [...draft.optionIds, id],
        });
    },
    send = (value: AnswerValue) => {
      if (!active || busy || submitted.current) return;
      // Guard the next event before React paints the disabled state. A
      // successful answer stays locked until the accepted row is displayed.
      submitted.current = true;
      onError("");
      submit.mutate(value);
    },
    sendDraft = () => {
      if (valid) send({ optionIds: draft.optionIds, text: draft.text });
    };
  if (scopeReview) {
    const option = options[0];
    return <ScopeReview id={message.id} content={message.content} description={question.description}
      active={active} answered={answered} busy={busy}
      onApprove={option ? () => send({ optionIds: [option.id], text: "" }) : undefined} />;
  }
  if (!active) {
    return (
      <div
        className={cn("question-card", answered ? "answered" : "inactive")}
        aria-label={answered ? t(m, "answered") : t(m, "updated")}
        data-question-id={message.id}
      >
        <div className="question-body">
          <span className="answered-icon" aria-hidden="true">
            {answered ? <Check size={13} /> : <MessageSquareText size={13} />}
          </span>
          <div>
            <div className="question-title">{message.content}</div>
            <div className="answered-summary">
              {answered
                ? t(m, "answeredTo", { name: senderName })
                : t(m, "updatedNoSubmit")}
            </div>
          </div>
        </div>
      </div>
    );
  }
  const answerField =
    kind === "text" ? (
      <div className="answer-field">
        <label className="sr-only" htmlFor={`question-${message.id}`}>
          {t(m, "yourAnswer")}
        </label>
        <textarea
          id={`question-${message.id}`}
          rows={3}
          value={draft.text}
          placeholder={t(m, "enterAnswer")}
          onChange={(event) =>
            questionDraft(key, { text: event.target.value })
          }
          onKeyDown={(event) => {
            if (
              (event.ctrlKey || event.metaKey) &&
              event.key === "Enter" &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              sendDraft();
            }
          }}
        />
      </div>
    ) : (
      <>
        <div className="choices">
          {options.map((option) => {
            const checked = draft.optionIds.includes(option.id);
            return (
              <label className="choice" key={option.id}>
                <input
                  type={kind === "multi" ? "checkbox" : "radio"}
                  name={`question-${message.id}`}
                  value={option.id}
                  checked={checked}
                  onChange={() => choose(option.id)}
                />
                <span className="choice-content">
                  <span className="choice-title">
                    {option.label}
                    {option.recommended && (
                      <span className="recommend">{t(m, "recommended")}</span>
                    )}
                  </span>
                  {option.description && (
                    <span className="choice-description">
                      {option.description}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
        <div className="supplement">
          <MessageSquareText size={13} aria-hidden="true" />
          <label className="sr-only" htmlFor={`question-${message.id}`}>
            {t(m, "supplement")}
          </label>
          <textarea
            id={`question-${message.id}`}
            rows={1}
            value={draft.text}
            placeholder={t(m, "supplementPlaceholder")}
            onChange={(event) =>
              questionDraft(key, { text: event.target.value })
            }
            onKeyDown={(event) => {
              if (
                (event.ctrlKey || event.metaKey) &&
                event.key === "Enter" &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                sendDraft();
              }
            }}
          />
        </div>
      </>
    );
  const directActions = kind === "confirm" || kind === "action";
  return (
    <div
      className="question-card"
      aria-label={t(m, "pendingQuestion")}
      data-question-id={message.id}
    >
      <div className="question-body">
        <fieldset>
          <legend className="question-title">{message.content}</legend>
          {question.description && (
            <p className="question-hint">{question.description}</p>
          )}
          {!directActions && answerField}
        </fieldset>
      </div>
      <div className={cn("question-footer", directActions && "action-footer")}>
        <span className="selection-hint">
          {directActions
            ? t(m, "replyTo", { name: senderName })
            : draft.optionIds.length
              ? t(m, "selectedTo", { count: draft.optionIds.length.toLocaleString(locale), name: senderName })
              : draft.text.trim()
                ? t(m, "textReady")
                : t(m, "sendTo", { name: senderName })}
        </span>
        {directActions ? (
          <div className="action-group">
            {/* Harness convention: first option confirms, second declines.
                Show the decline first so the confirming action stays rightmost. */}
            {(kind === "confirm" ? [...options].reverse() : options).map(
              (option, index, ordered) => (
                <Button
                  key={option.id}
                  type="button"
                  size="default"
                  className="question-action"
                  variant={
                    index === (kind === "confirm" ? ordered.length - 1 : 0)
                      ? "primary"
                      : "outline"
                  }
                  disabled={busy}
                  onClick={() =>
                    send({ optionIds: [option.id], text: "" })
                  }
                >
                  {option.label}
                </Button>
              ),
            )}
          </div>
        ) : (
          <Button
            type="button"
            size="default"
            className="question-action"
            variant="primary"
            disabled={!valid || busy}
            onClick={sendDraft}
          >
            {t(m, "confirmSend")}
          </Button>
        )}
      </div>
    </div>
  );
}
